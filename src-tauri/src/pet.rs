use std::sync::Mutex;

use tauri::{LogicalSize, Manager, PhysicalPosition, PhysicalSize, WebviewWindow};

const AVATAR_SIZE: i32 = 100;

#[derive(Default)]
pub struct PetWindow(Mutex<Option<PetSession>>);

struct PetSession {
    desktop: DesktopWindow,
    layout: PetLayout,
    avatar_offset: PhysicalPosition<i32>,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum PetLayout {
    Avatar,
    Notice,
    Chat,
}

impl PetLayout {
    fn size(self) -> LogicalSize<f64> {
        match self {
            Self::Avatar => LogicalSize::new(f64::from(AVATAR_SIZE), f64::from(AVATAR_SIZE)),
            Self::Notice => LogicalSize::new(304.0, f64::from(AVATAR_SIZE + 108)),
            Self::Chat => LogicalSize::new(368.0, 440.0),
        }
    }
}

#[derive(Clone, Copy)]
struct DesktopWindow {
    #[cfg(not(windows))]
    position: PhysicalPosition<i32>,
    #[cfg(not(windows))]
    size: PhysicalSize<u32>,
    decorated: bool,
    maximized: bool,
    fullscreen: bool,
    #[cfg(windows)]
    placement: windows_sys::Win32::UI::WindowsAndMessaging::WINDOWPLACEMENT,
}

impl DesktopWindow {
    fn capture(window: &WebviewWindow) -> Result<Self, String> {
        #[cfg(windows)]
        let placement = {
            use windows_sys::Win32::UI::WindowsAndMessaging::{
                GetWindowPlacement, WINDOWPLACEMENT,
            };
            let mut placement = WINDOWPLACEMENT {
                length: std::mem::size_of::<WINDOWPLACEMENT>() as u32,
                ..Default::default()
            };
            // HWND is owned by Tauri and remains valid for the duration of the command.
            if unsafe { GetWindowPlacement(window.hwnd().map_err(message)?.0, &mut placement) } == 0
            {
                return Err(message(std::io::Error::last_os_error()));
            }
            placement
        };
        Ok(Self {
            #[cfg(not(windows))]
            position: window.outer_position().map_err(message)?,
            #[cfg(not(windows))]
            size: window.inner_size().map_err(message)?,
            decorated: window.is_decorated().map_err(message)?,
            maximized: window.is_maximized().map_err(message)?,
            fullscreen: window.is_fullscreen().map_err(message)?,
            #[cfg(windows)]
            placement,
        })
    }

    fn restore(&self, window: &WebviewWindow, minimize: bool) -> Result<(), String> {
        shape(window, None)?;
        window.set_always_on_top(false).map_err(message)?;
        window.set_resizable(true).map_err(message)?;
        window.set_decorations(self.decorated).map_err(message)?;
        #[cfg(any(windows, target_os = "macos"))]
        window.set_shadow(true).map_err(message)?;
        window
            .set_min_size(Some(LogicalSize::new(1024.0, 640.0)))
            .map_err(message)?;
        #[cfg(windows)]
        {
            use windows_sys::Win32::UI::WindowsAndMessaging::SetWindowPlacement;
            // Restore the pre-maximise bounds as well as the visible window.
            if unsafe { SetWindowPlacement(window.hwnd().map_err(message)?.0, &self.placement) }
                == 0
            {
                return Err(message(std::io::Error::last_os_error()));
            }
        }
        #[cfg(not(windows))]
        {
            window.set_position(self.position).map_err(message)?;
            window.set_size(self.size).map_err(message)?;
            if self.maximized {
                window.maximize().map_err(message)?;
            }
        }
        if self.fullscreen {
            window.set_fullscreen(true).map_err(message)?;
        }
        if minimize {
            window.minimize()
        } else {
            window.set_focus()
        }
        .map_err(message)
    }
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PetView {
    Desktop,
    Close,
    Avatar,
    Notice,
    Chat,
}

fn message(error: impl std::fmt::Display) -> String {
    error.to_string()
}

fn on_window_thread<T: Send + 'static>(
    window: &WebviewWindow,
    action: impl FnOnce(&WebviewWindow) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    let (tx, rx) = std::sync::mpsc::sync_channel(1);
    let target = window.clone();
    window
        .run_on_main_thread(move || {
            let _ = tx.send(action(&target));
        })
        .map_err(message)?;
    rx.recv().map_err(message)?
}

fn place(
    window: &WebviewWindow,
    position: PhysicalPosition<i32>,
    size: PhysicalSize<u32>,
    corner: i32,
    notice: bool,
) -> Result<(), String> {
    on_window_thread(window, move |window| {
        window.set_size(size).map_err(message)?;
        window.set_position(position).map_err(message)?;
        shape(
            window,
            Some((size.width as i32, size.height as i32, corner, notice)),
        )
    })
}

#[cfg(windows)]
fn shape(window: &WebviewWindow, dimensions: Option<(i32, i32, i32, bool)>) -> Result<(), String> {
    use windows_sys::Win32::{
        Foundation::{POINT, RECT},
        Graphics::Gdi::{
            ALTERNATE, ClientToScreen, CombineRgn, CreatePolygonRgn, CreateRoundRectRgn,
            DeleteObject, HRGN, RGN_OR, SetWindowRgn,
        },
        UI::WindowsAndMessaging::GetWindowRect,
    };
    let hwnd = window.hwnd().map_err(message)?.0;
    // On success Windows takes ownership of the region. Otherwise this command frees it.
    unsafe {
        if let Some((width, height, corner, notice)) = dimensions {
            // Windows measures regions from the outer border, including its invisible resize insets.
            let mut outer = RECT::default();
            let mut client = POINT::default();
            if GetWindowRect(hwnd, &mut outer) == 0 || ClientToScreen(hwnd, &mut client) == 0 {
                return Err(message(std::io::Error::last_os_error()));
            }
            let left = client.x - outer.left;
            let top = client.y - outer.top;
            let scale = window.scale_factor().map_err(message)?;
            let px = |logical: i32| (f64::from(logical) * scale).round() as i32;
            let avatar = px(AVATAR_SIZE);
            let bubble_bottom = if notice { top + px(96) } else { top + height };
            let region =
                CreateRoundRectRgn(left, top, left + width + 1, bubble_bottom, corner, corner);
            if region.is_null() {
                return Err(message(std::io::Error::last_os_error()));
            }
            if notice {
                // The space beside and between the shapes passes through to the desktop.
                let face = CreateRoundRectRgn(
                    left + width - avatar,
                    top + height - avatar,
                    left + width,
                    top + height,
                    avatar,
                    avatar,
                );
                let merge = |part: HRGN| {
                    if part.is_null() {
                        return false;
                    }
                    let merged = CombineRgn(region, region, part, RGN_OR) != 0;
                    DeleteObject(part);
                    merged
                };
                // Match .pet-bubble-tail so the tip stays visible without a rectangular backdrop.
                let tail = [
                    (0, 0),
                    (20, 0),
                    (19, 2),
                    (17, 5),
                    (14, 8),
                    (11, 10),
                    (12, 7),
                    (12, 5),
                    (10, 3),
                    (7, 2),
                ]
                .map(|(x, y)| POINT {
                    x: left + width - px(AVATAR_SIZE / 2 + 12 - x),
                    y: top + px(95 + y),
                });
                if !merge(face)
                    || !merge(CreatePolygonRgn(
                        tail.as_ptr(),
                        tail.len() as i32,
                        ALTERNATE,
                    ))
                {
                    DeleteObject(region);
                    return Err(message(std::io::Error::last_os_error()));
                }
            }
            if SetWindowRgn(hwnd, region, 1) == 0 {
                DeleteObject(region);
                return Err(message(std::io::Error::last_os_error()));
            }
        } else if SetWindowRgn(hwnd, std::ptr::null_mut(), 1) == 0 {
            return Err(message(std::io::Error::last_os_error()));
        }
    }
    Ok(())
}

#[cfg(not(windows))]
fn shape(_: &WebviewWindow, _: Option<(i32, i32, i32, bool)>) -> Result<(), String> {
    Ok(())
}

#[cfg(windows)]
fn morph(
    window: &WebviewWindow,
    position: PhysicalPosition<i32>,
    size: PhysicalSize<u32>,
    corner: i32,
    source: PetLayout,
    target: PetLayout,
) -> Result<(), String> {
    use std::time::Duration;

    let previous = window.outer_position().map_err(message)?;
    let initial_size = window.inner_size().map_err(message)?;
    let initial_corner = if source == PetLayout::Avatar {
        initial_size.width as i32
    } else {
        (40.0 * window.scale_factor().map_err(message)?).round() as i32
    };
    let start = std::time::Instant::now();
    let length = Duration::from_millis(220);
    loop {
        let progress = (start.elapsed().as_secs_f64() / length.as_secs_f64()).min(1.0);
        let eased = progress * progress * (3.0 - 2.0 * progress);
        let at =
            |from: i32, to: i32| (f64::from(from) + f64::from(to - from) * eased).round() as i32;
        let width = at(initial_size.width as i32, size.width as i32);
        let height = at(initial_size.height as i32, size.height as i32);
        place(
            window,
            PhysicalPosition::new(at(previous.x, position.x), at(previous.y, position.y)),
            PhysicalSize::new(width as u32, height as u32),
            at(initial_corner, corner),
            progress == 1.0 && target == PetLayout::Notice,
        )?;
        if progress == 1.0 {
            return Ok(());
        }
        std::thread::sleep(Duration::from_millis(12));
    }
}

fn resize(
    window: &WebviewWindow,
    source: PetLayout,
    target: PetLayout,
    anchor: Option<PhysicalPosition<i32>>,
    animate: bool,
) -> Result<PhysicalPosition<i32>, String> {
    let scale = window.scale_factor().map_err(message)?;
    let PhysicalSize { width, height } = target.size().to_physical::<u32>(scale);
    let avatar = PetLayout::Avatar.size().to_physical::<u32>(scale);
    let anchor = anchor.map(|anchor| {
        if target == PetLayout::Notice {
            PhysicalPosition::new(
                anchor.x - (width - avatar.width) as i32,
                anchor.y - (height - avatar.height) as i32,
            )
        } else {
            anchor
        }
    });
    let mut position = anchor.unwrap_or(window.outer_position().map_err(message)?);
    if let Some(monitor) = window.current_monitor().map_err(message)? {
        let work = monitor.work_area();
        let left = work.position.x;
        let top = work.position.y;
        let right = (left + work.size.width as i32 - width as i32).max(left);
        let bottom = (top + work.size.height as i32 - height as i32).max(top);
        let margin = (22.0 * scale).round() as i32;
        position.x = anchor.map_or((right - margin).max(left), |anchor| {
            anchor.x.clamp(left, right)
        });
        position.y = anchor.map_or((bottom - margin).max(top), |anchor| {
            anchor.y.clamp(top, bottom)
        });
    }
    let corner = if target == PetLayout::Avatar {
        width as i32
    } else {
        (40.0 * scale).round() as i32
    };
    let size = PhysicalSize::new(width, height);
    #[cfg(windows)]
    if animate && morph(window, position, size, corner, source, target).is_ok() {
        return Ok(position);
    }
    #[cfg(not(windows))]
    let _ = (animate, source);
    place(window, position, size, corner, target == PetLayout::Notice)?;
    Ok(position)
}

/// The same webview switches layouts so the agent turn and its streamed output stay in memory.
#[tauri::command]
pub async fn pet_window(
    window: WebviewWindow,
    view: PetView,
    animate: Option<bool>,
) -> Result<bool, String> {
    crate::blocking(move || change_window(window, view, animate.unwrap_or(false))).await
}

fn change_window(window: WebviewWindow, view: PetView, animate: bool) -> Result<bool, String> {
    if window.label() != "main" {
        return Err("Modo Pet disponível na janela principal.".into());
    }
    let state = window.state::<PetWindow>();
    let mut desktop = state.0.lock().map_err(message)?;
    if matches!(view, PetView::Desktop | PetView::Close) {
        if let Some(saved) = desktop.as_ref() {
            let saved = saved.desktop;
            on_window_thread(&window, move |window| {
                saved.restore(window, matches!(view, PetView::Close))
            })?;
            *desktop = None;
            return Ok(true);
        }
        return Ok(false);
    }
    let entering = desktop.is_none();
    if entering {
        let saved = on_window_thread(&window, |window| {
            if window.is_minimized().map_err(message)? {
                window.unminimize().map_err(message)?;
            }
            DesktopWindow::capture(window)
        })?;
        let result = on_window_thread(&window, move |window| {
            if saved.fullscreen {
                window.set_fullscreen(false).map_err(message)?;
            }
            if saved.maximized {
                window.unmaximize().map_err(message)?;
            }
            window.set_decorations(false).map_err(message)?;
            #[cfg(any(windows, target_os = "macos"))]
            window.set_shadow(false).map_err(message)?;
            window
                .set_min_size(None::<LogicalSize<f64>>)
                .map_err(message)?;
            window.set_always_on_top(true).map_err(message)?;
            window.set_resizable(false).map_err(message)
        })
        .and_then(|_| {
            resize(&window, PetLayout::Avatar, PetLayout::Avatar, None, false).map(|_| ())
        });
        if let Err(error) = result {
            let _ = on_window_thread(&window, move |window| saved.restore(window, false));
            return Err(error);
        }
        *desktop = Some(PetSession {
            desktop: saved,
            layout: PetLayout::Avatar,
            avatar_offset: PhysicalPosition::new(0, 0),
        });
        return Ok(true);
    }
    let session = desktop.as_mut().expect("pet already open");
    let target = match view {
        PetView::Chat => PetLayout::Chat,
        PetView::Notice => PetLayout::Notice,
        _ => PetLayout::Avatar,
    };
    if session.layout != target {
        let start = window.outer_position().map_err(message)?;
        let anchor = PhysicalPosition::new(
            start.x + session.avatar_offset.x,
            start.y + session.avatar_offset.y,
        );
        // A notice has two separate regions. Let the webview fade in the bubble once both fit.
        let animate = animate && target != PetLayout::Notice && session.layout != PetLayout::Notice;
        let panel = resize(&window, session.layout, target, Some(anchor), animate)?;
        session.avatar_offset = if target == PetLayout::Avatar {
            PhysicalPosition::new(0, 0)
        } else {
            PhysicalPosition::new(anchor.x - panel.x, anchor.y - panel.y)
        };
        session.layout = target;
    }
    Ok(true)
}
