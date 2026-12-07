use std::fs;
use std::io::{self, Read};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, mpsc};
use std::thread;
use std::time::Duration;

const OUTPUT_LIMIT: usize = 64 * 1024;
static BROWSER_SLOT: Mutex<()> = Mutex::new(());

pub fn http_url(url: &str) -> Option<&str> {
    let url = url.trim();
    let (_, authority) = url.split_once("://")?;
    let host = authority.split(['/', '?', '#']).next()?;
    let supported = url.starts_with("https://") || url.starts_with("http://");
    (supported && !host.is_empty() && !url.chars().any(char::is_whitespace)).then_some(url)
}

fn executable() -> Option<PathBuf> {
    let search = ["ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA"];
    let installs = ["Google/Chrome/Application/chrome.exe", "Microsoft/Edge/Application/msedge.exe"];
    installs.iter().flat_map(|install| {
        search.into_iter().filter_map(std::env::var_os).map(move |root| PathBuf::from(root).join(install))
    }).chain(
        std::env::var_os("PATH").into_iter().flat_map(|path| std::env::split_paths(&path).collect::<Vec<_>>())
            .flat_map(|dir| [dir.join("msedge.exe"), dir.join("chrome.exe"), dir.join("chromium")]),
    ).find(|path| path.is_file())
}

struct TemporaryProfile(PathBuf);

impl TemporaryProfile {
    fn create() -> io::Result<Self> {
        static NEXT: AtomicU64 = AtomicU64::new(0);
        let base = dunce::canonicalize(std::env::temp_dir())?;
        loop {
            let path = base.join(format!("jvos-browser-{}-{}", std::process::id(), NEXT.fetch_add(1, Ordering::Relaxed)));
            match fs::create_dir(&path) {
                Ok(()) => return Ok(Self(path)),
                Err(error) if error.kind() == io::ErrorKind::AlreadyExists => (),
                Err(error) => return Err(error),
            }
        }
    }
}

impl Drop for TemporaryProfile {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

/// Page inspection through the installed browser, with an isolated profile and a bounded result.
pub fn read_page(url: &str) -> Result<String, String> {
    let url = http_url(url).ok_or("Informe um endereço http ou https.")?;
    let executable = executable().ok_or("Navegador headless indisponível. É necessário ter Edge ou Chrome instalado.")?;
    let _slot = BROWSER_SLOT.try_lock().map_err(|_| "O navegador headless já está processando uma página.")?;
    let profile = TemporaryProfile::create().map_err(|error| error.to_string())?;
    run(&executable, &profile.0, url)
}

fn run(executable: &Path, profile: &Path, url: &str) -> Result<String, String> {
    let mut profile_arg = std::ffi::OsString::from("--user-data-dir=");
    profile_arg.push(profile);
    let mut command = Command::new(executable);
    if executable.file_name().is_some_and(|name| name.eq_ignore_ascii_case("msedge.exe")) {
        command.args(["--disable-default-apps", "--disable-features=msEdgeWelcome,msEdgeFirstRunExperience,VisualStudio360Integration"]);
    }
    command.args(["--headless", "--disable-gpu", "--no-first-run", "--no-default-browser-check", "--dump-dom"])
        .arg(profile_arg).arg(url).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(crate::launcher::CREATE_NO_WINDOW);
    }
    let mut child = command.spawn().map_err(|error| format!("Não consegui iniciar o navegador: {error}"))?;
    let Some(mut stdout) = child.stdout.take() else {
        crate::git::kill_tree(&mut child);
        let _ = child.wait();
        return Err("O navegador não abriu o canal de saída.".into());
    };
    let (send, receive) = mpsc::channel();
    thread::spawn(move || { let _ = send.send(read_dom(&mut stdout)); });
    let result = receive.recv_timeout(Duration::from_secs(18));
    // On Windows the browser can keep its process alive after writing the page.
    if !matches!(child.try_wait(), Ok(Some(_))) {
        crate::git::kill_tree(&mut child);
        let _ = child.wait();
    }
    let mut bytes = result.map_err(|_| "O navegador demorou para carregar a página.")?
        .map_err(|error| error.to_string())?;
    let truncated = bytes.len() > OUTPUT_LIMIT;
    bytes.truncate(OUTPUT_LIMIT);
    let html = String::from_utf8_lossy(&bytes);
    if html.trim().is_empty() {
        return Err("O navegador retornou uma página vazia.".into());
    }
    Ok(format!("HTML renderizado da página {url}{}\n\n{html}", if truncated { " (limitado a 64 KB)" } else { "" }))
}

fn read_dom(input: &mut impl Read) -> io::Result<Vec<u8>> {
    let mut output = Vec::new();
    let mut tail = Vec::with_capacity(64);
    let mut buffer = [0; 4096];
    loop {
        let count = input.read(&mut buffer)?;
        if count == 0 { break; }
        let chunk = &buffer[..count];
        let remaining = OUTPUT_LIMIT + 1 - output.len();
        output.extend_from_slice(&chunk[..chunk.len().min(remaining)]);
        tail.extend_from_slice(chunk);
        if tail.len() > 64 {
            tail.drain(..tail.len() - 64);
        }
        if tail.ends_with(b"\n") && tail.trim_ascii_end().ends_with(b"</html>") { break; }
    }
    Ok(output)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn browser_urls_allow_http_and_https() {
        assert_eq!(http_url(" https://example.org/caminho "), Some("https://example.org/caminho"));
        assert_eq!(http_url("http://127.0.0.1:8000"), Some("http://127.0.0.1:8000"));
        for url in ["file:///C:/file", "javascript:alert(1)", "https://", "http:///arquivo", "https://a.exemplo/a b"] {
            assert!(http_url(url).is_none(), "{url}");
        }
    }

    #[test]
    #[ignore = "requer navegador Chromium instalado"]
    fn headless_loads_html_without_user_profile() {
        let server = tiny_http::Server::http("127.0.0.1:0").unwrap();
        let address = server.server_addr().to_ip().unwrap();
        let serving = thread::spawn(move || {
            if let Some(request) = server.recv_timeout(Duration::from_secs(12)).unwrap() {
                let html = "<html><body><script>document.body.append('jvos-headless-ok')</script></body></html>";
                let response = tiny_http::Response::from_string(html)
                    .with_header(tiny_http::Header::from_bytes("Content-Type", "text/html").unwrap())
                    .with_header(tiny_http::Header::from_bytes("Connection", "close").unwrap());
                request.respond(response).unwrap();
            }
        });
        let result = read_page(&format!("http://{address}/")).unwrap();
        serving.join().unwrap();
        assert!(result.contains("</script>jvos-headless-ok"), "{result}");
    }
}
