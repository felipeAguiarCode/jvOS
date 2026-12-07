import { expect, test } from "@playwright/test";

test("the dual boot menu waits for the BIOS and accepts the keyboard", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("jarvis.boot", '{"enabled":true,"sound":false}');
    localStorage.setItem("jarvis.core", '{"mode":"2d"}');
    window.__JARVIS_CODEX__ = { status: { signedIn: true, models: [{ id: "test", label: "Codex Teste", recommended: true }] } };
  });
  await page.goto("/");
  const picker = page.getByRole("dialog", { name: /Gerenciador de inicialização/ });
  await expect(page.getByTestId("boot")).toBeVisible();
  await expect(picker).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(picker).toBeVisible();
  await expect(page.getByTestId("greeting")).toHaveCount(0);
  await expect(picker.getByRole("radio", { name: "Claude Code" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(picker.getByRole("combobox", { name: "Modelo do Codex" })).toHaveValue("test");
  await page.keyboard.press("Enter");
  await expect(picker).toHaveCount(0);
  await expect(page.getByTestId("greeting")).toBeVisible();
});

test("the boot menu remembers Codex and can continue with Claude after a failure", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("jarvis.boot", '{"enabled":false,"sound":false}');
    localStorage.setItem("jarvis.core", '{"mode":"2d"}');
    window.__JARVIS_CODEX__ = { status: { signedIn: true, models: [{ id: "test", label: "Codex Teste", recommended: true }] } };
    if (localStorage.getItem("jarvis.assistantChoice")) window.__JARVIS_CODEX__.error = "Codex indisponível";
  });
  await page.goto("/");
  const picker = page.getByRole("dialog", { name: /Gerenciador de inicialização/ });
  await picker.getByText("Codex", { exact: true }).click();
  await expect(picker.getByRole("combobox")).toHaveValue("test");
  await picker.getByRole("button", { name: "Continuar" }).click();
  await expect(picker).toHaveCount(0);
  await page.reload();
  await expect(picker.getByRole("radio", { name: "Codex", exact: true })).toBeChecked();
  await expect(picker.getByRole("alert")).toContainText("Codex indisponível");
  await expect(picker.getByRole("button", { name: "Continuar" })).toBeDisabled();
  await picker.getByText("Claude Code", { exact: true }).click();
  await picker.getByRole("button", { name: "Continuar" }).click();
  await expect(picker).toHaveCount(0);
  await expect(page.getByTestId("greeting")).toHaveCount(0);
});

test("the boot menu waits for Codex login and allows retrying after a login error", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("jarvis.boot", '{"enabled":false,"sound":false}');
    localStorage.setItem("jarvis.core", '{"mode":"2d"}');
    window.__JARVIS_CODEX__ = { status: { signedIn: false, models: [] } };
  });
  await page.goto("/");
  const picker = page.getByRole("dialog", { name: /Gerenciador de inicialização/ });
  await picker.getByText("Codex", { exact: true }).click();
  await picker.getByRole("button", { name: "Entrar com ChatGPT" }).click();
  await expect(picker.getByRole("status")).toContainText("Conclua o login");
  await page.evaluate(() => { window.__JARVIS_CODEX__!.status.loginError = "Login expirado"; });
  await expect(picker.getByRole("alert")).toContainText("Login expirado");
  await expect(picker.getByRole("button", { name: "Continuar" })).toBeDisabled();
  await picker.getByRole("button", { name: "Entrar com ChatGPT" }).click();
  await page.evaluate(() => {
    window.__JARVIS_CODEX__!.status = { signedIn: true, models: [{ id: "test", label: "Codex Teste", recommended: true }] };
  });
  await expect(picker.getByRole("combobox")).toHaveValue("test");
  await expect(picker.getByRole("button", { name: "Continuar" })).toBeEnabled();
});
import { greetingLines, GREETINGS } from "../src/lib/greetings";
import { SCREENS, voiceStatus, waitForFrames } from "./helpers";

// The config turns the boot screen off for every other test; here it plays, as on a fresh install.
test.use({ storageState: { cookies: [], origins: [] } });

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
});

test("the BIOS runs its POST over two screens, comes to life with the emblem and a welcome, and reveals the hologram", async ({ page }) => {
  // Watched from the very start: when the startup screen appears, whether the old JARVIS / ONLINE
  // flash ever does, and how far the CRT screen shrinks (switching a tube off collapses it).
  await page.addInitScript(() => {
    const win = window as unknown as { __bootStartup?: number; __bootFlash?: boolean; __minScale?: number };
    win.__minScale = 1;
    new MutationObserver(() => {
      if (!win.__bootStartup && document.querySelector('[data-testid="boot-startup"]')) win.__bootStartup = performance.now();
      if (document.querySelector('[data-testid="boot-flash"]')) win.__bootFlash = true;
    }).observe(document, { childList: true, subtree: true });
    const sample = () => {
      const screen = document.querySelector<HTMLElement>(".crt-screen");
      if (screen && win.__bootStartup) {
        const matrix = new DOMMatrix(getComputedStyle(screen).transform);
        win.__minScale = Math.min(win.__minScale ?? 1, Math.abs(matrix.d), Math.abs(matrix.a));
      }
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
  await page.goto("/");
  const boot = page.getByTestId("boot");
  await expect(boot).toBeVisible();
  await expect(boot).toContainText(/BIOS Modular v\d+\.\d+\.\d+/);
  await expect(boot).toContainText("Teste de memória");
  // The devices answer one by one, with the DEL hint and the BIOS ID string at the bottom.
  await expect(boot).toContainText("Motor de voz", { timeout: 6000 });
  await expect(boot).toContainText("modo navegador");
  await expect(boot).toContainText("Pressione DEL para entrar no SETUP");
  await expect(boot).toContainText(/JV-HOLO-\d+-[0-9A-F]{8}-00/);
  // A plain BIOS: no JARVIS logo or name, no date and time in the corner.
  await expect(boot).not.toContainText(/jarvis|j\.a\.r\.v\.i\.s/i);
  await expect(boot).not.toContainText(/\d{2}\/\d{2}\/\d{4}/);
  await expect(boot.locator("svg")).toHaveCount(0);
  // The top bar waits for the boot to finish, like the dock.
  await expect(page.getByRole("navigation", { name: "Barra superior" })).toHaveCount(0);
  await page.screenshot({ path: `${SCREENS}/boot-post.png` });

  // After the beep the summary screen replaces the first one: the box, then the PCI listing.
  await expect(boot).toContainText("Configuração do sistema", { timeout: 6000 });
  await expect(boot).not.toContainText("Pressione DEL");
  await expect(boot).toContainText("Listagem de dispositivos PCI");
  await expect(boot).toContainText("Verificando dados do pool DMI ............", { timeout: 6000 });
  await page.screenshot({ path: `${SCREENS}/boot-summary.png` });

  const startup = page.getByTestId("boot-startup");
  await expect(startup).toBeVisible({ timeout: 20_000 });
  await expect(startup).toHaveText("Bem-vindo");
  await page.waitForTimeout(900);
  await page.screenshot({ path: `${SCREENS}/boot-startup.png` });

  await expect(boot).toBeHidden({ timeout: 8000 });
  const watched = await page.evaluate(() => {
    const win = window as unknown as { __bootFlash?: boolean; __minScale?: number };
    return { flash: win.__bootFlash ?? false, minScale: win.__minScale ?? 1 };
  });
  expect(watched.flash).toBe(false);
  // It fades out at full size: no tube switching off.
  expect(watched.minScale).toBeGreaterThan(0.9);

  // The planet powers on while JARVIS greets, word by word, inside it.
  const greeting = page.getByTestId("greeting");
  await expect(greeting).toBeVisible();
  // One of several phrases (by time of day, never twice in a row).
  const phrases = GREETINGS.map((variant) => greetingLines(variant, "").join(" "));
  const first = (await greeting.getByRole("status").textContent()) ?? "";
  expect(phrases).toContain(first);
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${SCREENS}/boot-ignition.png` });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${SCREENS}/boot-greeting.png` });

  await expect(greeting).toBeHidden({ timeout: 8000 });
  await expect(page.getByRole("navigation", { name: "Quick actions" })).toBeVisible();
  // A fresh install has the top bar; apart from it, nothing is written on the screen.
  const bar = page.getByRole("navigation", { name: "Barra superior" });
  await expect(bar).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const element = document.querySelector<HTMLElement>('nav[aria-label="Barra superior"]')!;
        element.style.display = "none";
        const text = document.body.innerText.trim();
        element.style.display = "";
        return text;
      }),
    )
    .toBe("");
  await page.screenshot({ path: `${SCREENS}/boot-done.png` });

  // The next boot says something else.
  await page.reload();
  await expect(page.getByTestId("boot")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(greeting.getByRole("status")).not.toHaveText(first, { timeout: 8000 });
  expect(phrases).toContain((await greeting.getByRole("status").textContent()) ?? "");
});

test("any key skips without leaking into shortcuts; DEL goes to the settings", async ({ page }) => {
  await page.goto("/");
  const boot = page.getByTestId("boot");
  await expect(boot).toBeVisible();
  await waitForFrames(page, 5);
  // M would toggle the microphone: during the boot it only skips.
  await page.keyboard.press("m");
  await expect(boot).toBeHidden({ timeout: 5000 });
  expect(await voiceStatus(page)).toBe("idle");

  await page.reload();
  await expect(boot).toBeVisible();
  await page.keyboard.press("Delete");
  await expect(boot).toBeHidden({ timeout: 5000 });
  await expect(page.getByRole("dialog", { name: "Configurações" })).toBeVisible();
});

test("the advanced menu turns the boot off and replays it", async ({ page }) => {
  await page.goto("/");
  const boot = page.getByTestId("boot");
  await expect(boot).toBeVisible();
  await page.mouse.click(400, 400); // a click skips too
  await expect(boot).toBeHidden({ timeout: 5000 });

  await page.keyboard.press("Control+Shift+,");
  const menu = page.getByRole("dialog", { name: "Menu avançado" });
  await expect(menu).toBeVisible();
  await menu.getByRole("switch", { name: "Tela de inicialização" }).click();
  await expect
    .poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("jarvis.boot") ?? "{}").enabled))
    .toBe(false);

  await menu.getByRole("button", { name: "Ver agora" }).click();
  await expect(menu).toBeHidden();
  await expect(boot).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(boot).toBeHidden({ timeout: 5000 });

  await page.reload();
  await waitForFrames(page);
  await expect(boot).toHaveCount(0);
  // No boot, no greeting: the hologram is simply on.
  await expect(page.getByTestId("greeting")).toHaveCount(0);
});
