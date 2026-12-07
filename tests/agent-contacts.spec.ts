import { expect, test, type Page } from "@playwright/test";
import { parseContacts } from "../src/lib/agentContacts";
import { MAX_ANSWERING, newConversation, parseConversations, TOO_MANY } from "../src/lib/assistant";
import { parseChatMode } from "../src/lib/chatMode";
import { activeConversation, PLAIN_SETTINGS } from "./helpers";

// Agents as contacts and answers in the background (.specs/features/agent-contacts/spec.md): each
// conversation has its own Claude Code, here the scripted stand-in of src/lib/assistant.ts.

const SLOW = { reply: "Um momento, estou trabalhando nisso com toda a calma do mundo, senhor.", delayMs: 150 };
const AGENTS = [
  { name: "revisor-pr", description: "Revisa pull requests" },
  { name: "analista", description: "Analisa planilhas" },
];

const chat = (page: Page) => page.getByTestId("chat-view");
const field = (page: Page) => page.getByRole("textbox", { name: "Mensagem para o JARVIS" });
const questions = (page: Page) => page.locator("[data-testid=chat-message][data-role=user] p");
const answers = (page: Page) => page.locator("[data-testid=chat-message][data-role=jarvis]:not([data-live])");
const rows = (page: Page) => page.getByTestId("chat-conversation");
const row = (page: Page, title: string | RegExp) => rows(page).filter({ hasText: title });
const open = (page: Page, title: string) => row(page, title).getByRole("button").first().click();
const working = (page: Page) => page.getByRole("img", { name: "Respondendo" });
const notice = (page: Page) => page.getByTestId("chat-notice");
const who = (page: Page) => page.getByTestId("chat-who");
const log = (page: Page) => page.evaluate(() => window.__JARVIS_ASSISTANT_LOG__!);
const script = (page: Page, options: unknown) => page.evaluate((next) => void (window.__JARVIS_ASSISTANT__ = next as never), options);
const newChat = (page: Page) => page.getByRole("button", { name: "Nova conversa", exact: true }).click();

async function start(page: Page, assistant: unknown = SLOW, codex = false) {
  await page.addInitScript(({ options, settings, codex }) => {
    window.__JARVIS_ASSISTANT__ = options as never;
    if (codex) {
      window.__JARVIS_CODEX__ = { status: { signedIn: true, models: [
        { id: "gpt-6.2-sol", label: "Sol 6.2", recommended: true },
      ] } };
    }
    if (sessionStorage.getItem("agent-contacts-ready")) return;
    sessionStorage.setItem("agent-contacts-ready", "true");
    localStorage.setItem("jarvis.settings", settings);
    localStorage.setItem("jarvis.core", JSON.stringify({ mode: "2d" }));
    localStorage.setItem("jarvis.chatMode", JSON.stringify({ mode: "chat", section: "conversations", speak: false }));
  }, { options: assistant, settings: PLAIN_SETTINGS, codex });
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto("/");
  if (codex) {
    await page.getByText("Codex", { exact: true }).click();
    await page.getByRole("combobox", { name: "Modelo do Codex" }).selectOption("gpt-6.2-sol");
    await page.getByRole("button", { name: "Continuar" }).click();
    await expect(page.locator("[data-assistant-picker]")).toHaveCount(0);
  }
  const desktop = page.locator('[data-testid="desktop-layer"]:not([inert])');
  await expect(chat(page).or(desktop).first()).toBeVisible();
  if (await desktop.isVisible()) await page.keyboard.press("Control+Shift+J");
  await expect(chat(page)).toBeVisible();
}

async function send(page: Page, text: string) {
  await field(page).fill(text);
  await field(page).press("Enter");
}

test("agent-contacts helpers", () => {
  expect(parseContacts("x")).toEqual([]);
  expect(parseContacts([{ name: "revisor-pr", description: "Revisa PRs" }, { name: "" }, null, { name: "sem-descricao", description: 3 }])).toEqual([
    { name: "revisor-pr", description: "Revisa PRs" },
    { name: "sem-descricao", description: "" },
  ]);

  // A conversation keeps who answers in it and whether it has an answer not read yet.
  expect(newConversation(5, "revisor-pr")).toMatchObject({ id: "c5", agent: "revisor-pr", items: [] });
  expect(newConversation(5)).not.toHaveProperty("agent");
  const parsed = parseConversations({
    activeId: "a",
    conversations: [
      { id: "a", title: "Com agente", agent: "revisor-pr", unread: true, updatedAt: 2, items: [] },
      { id: "b", title: "Nome ruim", agent: "../Bash", unread: "sim", updatedAt: 1, items: [] },
    ],
  })!;
  expect(parsed.conversations[0]).toMatchObject({ agent: "revisor-pr", unread: true });
  expect(parsed.conversations[1]).not.toHaveProperty("agent");
  expect(parsed.conversations[1]).not.toHaveProperty("unread");

  expect(parseChatMode({ mode: "chat", section: "agents", speak: false })).toEqual({ mode: "chat", section: "agents", speak: false, collapsed: false });
  expect(MAX_ANSWERING).toBe(5);
});

test("pet mode drags, opens on double click, and returns to the same agent conversation", async ({ page }) => {
  await start(page, { agents: AGENTS, reply: "Pronto. Encontrei três resultados.", delayMs: 0 }, true);
  await page.getByRole("tab", { name: "Agentes" }).click();
  await page.getByTestId("agent-contact").filter({ hasText: "revisor-pr" }).getByRole("button").first().dblclick();
  await send(page, "Primeira pergunta");
  await expect(answers(page).last()).toContainText("Encontrei três resultados");
  await expect.poll(async () => (await activeConversation(page))?.codexThreadId).toBe("fake-session-1");
  const original = await activeConversation(page);
  await page.getByRole("button", { name: "Ativar modo pet" }).click();

  const pet = page.getByTestId("agent-pet");
  await expect(pet).toBeVisible();
  await expect(chat(page)).toHaveCount(0);
  await expect(page.getByTestId("desktop-layer")).toHaveCount(0);
  const avatar = pet.getByRole("button", { name: "Abrir conversa rápida com revisor-pr" });
  const { x, y, width, height } = (await avatar.boundingBox())!;
  expect([width, height]).toEqual([100, 100]);
  const face = (await avatar.getByTestId("agent-avatar").boundingBox())!;
  expect(face.x + face.width / 2).toBeCloseTo(x + width / 2);
  expect(face.y + face.height / 2).toBeCloseTo(y + height / 2);
  await page.mouse.move(x + width / 2, y + height / 2);
  await page.mouse.down();
  await page.mouse.move(x + width / 2 - 120, y + height / 2 - 80, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => (await avatar.boundingBox())!.x).toBeLessThan(x - 100);
  await avatar.click();
  await expect(pet.getByRole("textbox")).toHaveCount(0);
  await avatar.dblclick();

  const message = pet.getByRole("textbox", { name: "Mensagem para revisor-pr" });
  await expect(message).toBeFocused();
  await expect(pet.getByTestId("pet-answer")).toContainText("Encontrei três resultados");
  await expect(pet.getByRole("button", { name: "Ver resposta completa no JARVIS" })).toHaveCount(0);
  await message.fill("Prossiga com o segundo");
  await pet.getByRole("button", { name: "Recolher conversa" }).click();
  await avatar.dblclick();
  await expect(message).toHaveValue("Prossiga com o segundo");
  const longReply = "Esta resposta tem várias etapas e detalhes. ".repeat(14) + "Último detalhe da resposta.";
  await script(page, { agents: AGENTS, reply: longReply, delayMs: 0 });
  await message.press("Enter");

  const full = pet.getByRole("button", { name: "Ver resposta completa no JARVIS" });
  await expect(full).toBeVisible();
  await expect(pet.getByTestId("pet-answer")).not.toContainText("Último detalhe");
  expect((await log(page)).asks[1]).toMatchObject({
    text: "Prossiga com o segundo", compact: true, agent: "revisor-pr", sessionId: original?.codexThreadId,
  });
  await full.click();
  await expect(pet).toHaveCount(0);
  await expect(answers(page).last()).toContainText("Último detalhe da resposta");
  expect((await activeConversation(page))?.id).toBe(original?.id);

  await send(page, "Mais uma pergunta no chat");
  await expect.poll(async () => (await log(page)).asks.length).toBe(3);
  expect((await log(page)).asks[2]).not.toHaveProperty("compact");
});

test("the pet context menu changes the selected agent's model and can close the pet", async ({ page }) => {
  await start(page, { agents: AGENTS });
  await page.getByRole("tab", { name: "Agentes" }).click();
  await page.getByTestId("agent-contact").filter({ hasText: "revisor-pr" }).getByRole("button").first().click();
  await page.getByRole("button", { name: "Ativar modo pet" }).click();
  const pet = page.getByTestId("agent-pet");
  const avatar = pet.getByRole("button", { name: "Abrir conversa rápida com revisor-pr" });
  await avatar.click({ button: "right" });
  await pet.getByRole("button", { name: "Alterar modelo" }).click();
  const model = pet.getByRole("combobox", { name: "Modelo" });
  await model.selectOption({ label: "Sonnet" });
  await pet.getByRole("button", { name: "Salvar configurações" }).click();
  await expect(pet.getByRole("status")).toHaveText("Configurações salvas para o próximo turno.");
  await pet.getByRole("button", { name: "Recolher conversa" }).click();
  await avatar.click({ button: "right" });
  await pet.getByRole("button", { name: "Fechar modo pet" }).click();
  await expect(pet).toHaveCount(0);
  await expect(who(page)).toContainText("Sonnet");
});

test("a request to return from the Codex pet opens its full conversation", async ({ page }) => {
  await start(page, { agents: AGENTS }, true);
  await page.getByRole("tab", { name: "Agentes" }).click();
  await page.getByTestId("agent-contact").filter({ hasText: "revisor-pr" }).getByRole("button").first().click();
  await page.getByRole("button", { name: "Ativar modo pet" }).click();
  const pet = page.getByTestId("agent-pet");
  await pet.getByRole("button", { name: "Abrir conversa rápida com revisor-pr" }).dblclick();
  const field = pet.getByRole("textbox", { name: "Mensagem para revisor-pr" });
  await field.fill("Voltar pro modo chat");
  await field.press("Enter");
  await expect(pet).toHaveCount(0);
  await expect(page.getByTestId("agent-chat")).toBeVisible();
  await expect(who(page)).toContainText("Sol 6.2");
  expect((await log(page)).asks).toHaveLength(0);
});

test("the Codex agent offers /notas and saves Markdown into .inbox from chat and pet", async ({ page }) => {
  const folder = "C:\\JARVIS\\Notas";
  await page.addInitScript((root) => { window.__JARVIS_FS__ = { projects: { [root]: { files: { ".agents/Nota antiga.md": "Texto anterior" }, git: false } } }; }, folder);
  await start(page, { agents: AGENTS }, true);
  await page.getByRole("tab", { name: "Agentes" }).click();
  await page.getByTestId("agent-contact").filter({ hasText: "revisor-pr" }).getByRole("button").first().dblclick();
  await field(page).fill("/no");
  const commandMenu = page.getByRole("listbox", { name: "Comandos do agente" });
  await expect(commandMenu.getByRole("option", { name: /^\/notas/ })).toContainText(".inbox");
  await field(page).press("Tab");
  await expect(field(page)).toHaveValue("/notas ");
  await expect(commandMenu).toHaveCount(0);
  const markdown = "# Reunião\n\n- Item **em destaque**  \n";
  await send(page, `/notas\n${markdown}`);
  await expect(answers(page).last()).toContainText("Nota salva");
  await expect(page.getByTestId("chat-file").getByRole("button", { name: "Abrir Reunião.md" })).toBeVisible();
  expect(await page.evaluate((root) => window.__JARVIS_FS_FAKE__!.read(`${root}\\.inbox\\Reunião.md`), folder)).toBe(markdown);
  await send(page, "/notas Hoje vamos revisar todos os pontos da proposta com calma");
  await expect(page.getByTestId("chat-file").getByRole("button", { name: "Abrir Hoje vamos revisar todos os pontos da.md" })).toBeVisible();

  await page.getByRole("button", { name: "Ativar modo pet" }).click();
  const pet = page.getByTestId("agent-pet");
  await pet.getByRole("button", { name: "Abrir conversa rápida com revisor-pr" }).dblclick();
  const message = pet.getByRole("textbox");
  await message.fill("/notas");
  await pet.getByRole("option", { name: /^\/notas/ }).click();
  await expect(message).toHaveValue("/notas ");
  await message.fill("/notas <Reunião> Conteúdo enviado pelo pet");
  await message.press("Enter");
  await expect(pet.getByTestId("pet-answer")).toContainText("Nota salva");
  expect(await page.evaluate((root) => window.__JARVIS_FS_FAKE__!.read(`${root}\\.inbox\\Reunião (2).md`), folder)).toBe("Conteúdo enviado pelo pet");
  expect((await log(page)).asks).toHaveLength(0);
  await pet.getByRole("button", { name: "Ver resposta e arquivos no JARVIS" }).click();
  await page.getByTestId("chat-file").getByRole("button", { name: "Abrir Reunião (2).md" }).click();
  await expect(page.getByRole("tab", { name: "Notas" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByTestId("note-folder").filter({ hasText: ".inbox" })).toBeVisible();
  await expect(page.getByTestId("note-folder").filter({ hasText: ".agents" })).toBeVisible();
});

test("/clear resets only the open agent conversation and its Codex thread", async ({ page }) => {
  await start(page, { agents: AGENTS, reply: "Resposta de teste.", delayMs: 0 }, true);
  await page.getByRole("tab", { name: "Agentes" }).click();
  const agent = (name: string) => page.getByTestId("agent-contact").filter({ hasText: name }).getByRole("button").first().dblclick();
  await agent("analista");
  await send(page, "Histórico do outro agente");
  await expect(answers(page).last()).toBeVisible();
  await expect.poll(async () => (await activeConversation(page))?.items[0]?.question).toBe("Histórico do outro agente");
  const otherId = (await activeConversation(page))!.id;
  await page.getByRole("button", { name: "Todos os agentes" }).click();
  await agent("revisor-pr");
  await send(page, "Mensagem que será limpa");
  await expect(answers(page).last()).toBeVisible();
  await expect.poll(async () => (await activeConversation(page))?.codexThreadId).toBe("fake-session-2");
  const original = (await activeConversation(page))!;

  await field(page).fill("/");
  await field(page).press("ArrowDown");
  await expect(page.getByRole("option", { name: /^\/clear/ })).toHaveAttribute("aria-selected", "true");
  await field(page).press("Tab");
  await expect(field(page)).toHaveValue("/clear ");
  await field(page).press("Enter");
  await expect(questions(page)).toHaveCount(0);
  expect((await log(page)).asks).toHaveLength(2);
  expect((await log(page)).forgets).toEqual([original.codexThreadId]);

  await send(page, "Começar do zero");
  await expect(answers(page).last()).toBeVisible();
  expect((await log(page)).asks[2]).toMatchObject({ sessionId: null, agent: "revisor-pr" });
  await page.getByRole("button", { name: "Ativar modo pet" }).click();
  const pet = page.getByTestId("agent-pet");
  await pet.getByRole("button", { name: /Abrir conversa/ }).dblclick();
  const message = pet.getByRole("textbox");
  await message.fill("/clear");
  await message.press("Enter");
  await expect(pet.getByTestId("pet-answer")).toHaveCount(0);
  expect((await activeConversation(page))?.id).toBe(original.id);
  expect((await log(page)).asks).toHaveLength(3);
  await pet.getByRole("button", { name: "Abrir JARVIS" }).click();
  await expect(page.getByTestId("agent-chat")).toBeVisible();
  const questionInOtherChat = await page.evaluate((id) => {
    const store = JSON.parse(localStorage.getItem("jarvis.conversations") ?? "null");
    return store?.conversations.find((conversation: { id: string }) => conversation.id === id)?.items[0]?.question;
  }, otherId);
  expect(questionInOtherChat).toBe("Histórico do outro agente");
});

test("the collapsed Codex pet shows activity and an answer above its avatar", async ({ page }) => {
  await start(page, { ...SLOW, delayMs: 360, agents: AGENTS }, true);
  await page.getByRole("tab", { name: "Agentes" }).click();
  await page.getByTestId("agent-contact").filter({ hasText: "revisor-pr" }).getByRole("button").first().click();
  await page.getByRole("button", { name: "Ativar modo pet" }).click();
  const pet = page.getByTestId("agent-pet");
  const avatar = pet.getByRole("button", { name: "Abrir conversa rápida com revisor-pr" });
  await avatar.dblclick();
  await page.evaluate(() => {
    const createOscillator = AudioContext.prototype.createOscillator;
    document.documentElement.dataset.petTones = "0";
    AudioContext.prototype.createOscillator = function () {
      const data = document.documentElement.dataset;
      data.petTones = String(Number(data.petTones) + 1);
      return createOscillator.call(this);
    };
  });
  const played = () => page.locator("html").getAttribute("data-pet-tones");
  const field = pet.getByRole("textbox");
  await field.fill("Conte o que está fazendo");
  await field.press("Enter");
  await pet.getByRole("button", { name: "Recolher conversa" }).click();

  const activity = pet.getByTestId("pet-activity");
  const bubble = pet.getByTestId("pet-floating-message");
  await expect(activity).toBeVisible();
  await expect(bubble).toBeVisible();
  expect(await played()).toBe("0");
  const box = (await bubble.boundingBox())!;
  const tail = (await bubble.getByTestId("pet-bubble-tail").boundingBox())!;
  const face = (await avatar.boundingBox())!;
  expect(box.width).toBe(304);
  expect(face.y + face.height - box.y).toBe(208);
  expect(box.y + box.height).toBeLessThan(face.y);
  expect(tail.y + tail.height).toBeGreaterThan(box.y + box.height);
  expect(tail.y + tail.height).toBeLessThan(face.y);
  expect(Math.abs(tail.x + tail.width / 2 - (face.x + face.width / 2))).toBeLessThan(4);
  await expect(bubble).toContainText(SLOW.reply, { timeout: 10_000 });
  await expect(activity).toHaveCount(0);
  await expect.poll(played).toBe("2");
  await avatar.dblclick();
  await expect(field).toBeVisible();
  await expect(pet.getByTestId("pet-answer")).toContainText(SLOW.reply);
  expect(await played()).toBe("2");
});

test("the avatar menu saves a local photo, an animated GIF, and the Pixelbot fallback", async ({ page }) => {
  const gif = Buffer.from("R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==", "base64");
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j2x0AAAAASUVORK5CYII=", "base64");
  await page.route("https://avatar.test/agent.gif", (route) => route.fulfill({ body: gif, contentType: "image/gif", headers: { "Access-Control-Allow-Origin": "*" } }));
  await start(page, { agents: AGENTS });
  await page.getByRole("tab", { name: "Agentes" }).click();
  const card = page.getByTestId("agent-contact").filter({ hasText: "revisor-pr" });
  const shown = card.locator("img");
  await card.getByRole("button", { name: /Editar/ }).click();
  const dialog = page.getByRole("dialog", { name: "Editar agente" });
  const options = dialog.getByRole("button", { name: "Mais opções de avatar" });
  const save = dialog.getByRole("button", { name: "Salvar", exact: true });
  await options.click();
  await dialog.getByLabel("Escolher foto").setInputFiles({ name: "avatar.png", mimeType: "image/png", buffer: png });
  await expect(dialog.getByLabel("Avatar personalizado selecionado").locator("img")).toHaveAttribute("src", /^data:image\/png;base64,/);
  await save.click();
  await expect(shown).toHaveAttribute("src", /^data:image\/png;base64,/);
  await card.getByRole("button", { name: /Editar/ }).click();
  await options.click();
  await dialog.getByLabel("Link direto do GIF").fill("https://avatar.test/agent.gif");
  await save.click();
  await expect(shown).toHaveAttribute("src", /^data:image\/gif;base64,/);
  await page.reload();
  await expect(shown).toHaveAttribute("src", /^data:image\/gif;base64,/);
  await card.getByRole("button", { name: /Editar/ }).click();
  await dialog.getByRole("button", { name: "Pixelbot 3" }).click();
  await save.click();
  await expect(shown).toHaveAttribute("src", /^data:image\/svg\+xml/);
});

test("two conversations are answered at once; one that ends out of sight is marked unread", async ({ page }) => {
  await start(page);
  await send(page, "Primeira");
  await expect(working(page)).toHaveCount(1);
  // Named by its question as it is asked, not when the answer ends.
  await expect(page.getByTestId("chat-title")).toHaveText("Primeira");

  // Another conversation asks while the first one is still being answered.
  await newChat(page);
  await expect(field(page)).toBeEnabled();
  await send(page, "Segunda");
  await expect(questions(page)).toHaveText(["Segunda"]);
  await expect(working(page)).toHaveCount(2);
  await expect(who(page)).toContainText("1 outra conversa em andamento");
  expect((await log(page)).asks.map((item) => item.sessionId)).toEqual([null, null]);

  // Stopping this one leaves the other alone.
  await page.getByRole("button", { name: "Parar", exact: true }).click();
  await expect(answers(page)).toHaveCount(1);
  await expect(answers(page).first()).toContainText("Interrompida");
  await expect(working(page)).toHaveCount(1);
  expect((await log(page)).cancels).toBe(1);

  // The first one ends out of sight: marked, and the user is told.
  await expect(row(page, "Primeira")).toHaveAttribute("data-unread", "true", { timeout: 30_000 });
  await expect(working(page)).toHaveCount(0);
  await expect(notice(page)).toHaveText('Resposta pronta em "Primeira"');
  await expect(row(page, "Primeira").getByRole("img", { name: "Resposta não lida" })).toBeVisible();
  await open(page, "Primeira");
  await expect(row(page, "Primeira")).not.toHaveAttribute("data-unread", "true");
  await expect(answers(page)).toHaveText([/Um momento, estou trabalhando nisso com toda a calma do mundo, senhor\./]);
  // Each one went on in its own session.
  await expect.poll(async () => (await activeConversation(page))?.sessionId).toBe("fake-session-1");

  // Five at once is the limit: the sixth is told so, and nothing is sent.
  await script(page, { reply: "palavra ".repeat(200), delayMs: 300 });
  await send(page, "Um");
  await open(page, "Segunda");
  await send(page, "Dois");
  for (const text of ["Três", "Quatro", "Cinco"]) {
    await newChat(page);
    await send(page, text);
  }
  await expect(working(page)).toHaveCount(5);
  await newChat(page);
  await send(page, "Seis");
  await expect(notice(page)).toHaveText(TOO_MANY);
  await expect(questions(page)).toHaveCount(0);
  expect((await log(page)).asks).toHaveLength(7);
  // In one of the five, a second question waits for its answer.
  await open(page, "Cinco");
  await expect(page.getByRole("button", { name: "Parar", exact: true })).toBeVisible();
  // Once one is stopped there is room again.
  await page.getByRole("button", { name: "Parar", exact: true }).click();
  await expect(working(page)).toHaveCount(4);
  await open(page, "Nova conversa");
  await send(page, "Seis");
  await expect(working(page)).toHaveCount(5);
});

test("an installed agent is a contact: its conversation is answered by the agent", async ({ page }) => {
  await start(page, { reply: "Certamente.", delayMs: 20, agents: AGENTS });
  await page.getByRole("tab", { name: "Agentes" }).click();
  const contacts = page.getByTestId("agent-contact");
  await expect(contacts).toHaveText([/revisor-pr\s*Revisa pull requests/, /analista\s*Analisa planilhas/]);

  // Selecting a contact opens its profile in the directory. Talking to it is a separate action.
  await contacts.filter({ hasText: "revisor-pr" }).getByRole("button").first().click();
  await expect(page.getByRole("tab", { name: "Agentes" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByTestId("agent-directory")).toBeVisible();
  await expect(field(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Conversar", exact: true }).click();
  await expect(page.getByRole("tab", { name: "Agentes" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByTestId("agent-chat")).toBeVisible();
  await expect(page.getByTestId("agent-profile")).toBeVisible();
  await expect(page.getByTestId("chat-title")).toHaveText("revisor-pr");
  await expect(who(page).getByTestId("agent-inference")).toContainText("Sonnet · Baixo");
  await expect(page.getByTestId("agent-chat").locator("header").getByTestId("agent-avatar")).toHaveCount(0);
  await expect(page.getByTestId("chat-empty")).toContainText("Agente revisor-pr");
  await expect(page.getByTestId("chat-empty")).toContainText("o próprio Soul e a própria Memória");
  await expect(chat(page).getByRole("button", { name: "Voltar ao desktop", exact: true })).toHaveCount(1);
  await expect(rows(page)).toHaveCount(0);

  await send(page, "Revise o PR 42");
  await expect(answers(page)).toHaveCount(1);
  await send(page, "E o 43?");
  await expect(answers(page)).toHaveCount(2);
  // The agent answers there, on that conversation's session.
  expect((await log(page)).asks).toEqual([
    { text: "Revise o PR 42", sessionId: null, agent: "revisor-pr" },
    { text: "E o 43?", sessionId: "fake-session-1", agent: "revisor-pr" },
  ]);
  // Its face is not the core's.
  await expect(page.getByTestId("chat-thread").getByTestId("agent-avatar")).toHaveCount(2);
  await expect(page.getByTestId("chat-thread").getByTestId("core-avatar")).toHaveCount(0);
  await expect.poll(() => activeConversation(page)).toMatchObject({ agent: "revisor-pr", sessionId: "fake-session-1" });

  // JARVIS's own conversations go without an agent.
  await page.getByRole("tab", { name: "Chats" }).click();
  await expect(page.getByTestId("agent-profile")).toHaveCount(0);
  await expect(who(page)).toHaveText("JARVIS");
  await expect(row(page, "Revise o PR 42")).toHaveCount(0);
  const search = page.getByRole("searchbox", { name: "Buscar conversas" });
  await search.fill("Revise o PR 42");
  await expect(rows(page)).toHaveCount(0);
  await search.clear();
  await expect(page.getByRole("button", { name: "Rodar no terminal" })).toHaveCount(0);
  await send(page, "Que horas são?");
  await expect(answers(page)).toHaveCount(1);
  expect((await log(page)).asks[2]).toEqual({ text: "Que horas são?", sessionId: null });
  await expect(page.getByTestId("chat-thread").getByTestId("core-avatar")).toHaveCount(1);

  // The contact again: a new conversation with it, used again while it is empty.
  await page.getByRole("tab", { name: "Agentes" }).click();
  for (let times = 0; times < 2; times++) {
    if (times) await page.getByRole("button", { name: "Todos os agentes", exact: true }).click();
    await contacts.filter({ hasText: "revisor-pr" }).getByRole("button").first().click();
    await page.getByRole("button", { name: "Conversar", exact: true }).click();
    await expect(page.getByTestId("chat-title")).toHaveText("revisor-pr");
  }
  // Kept across a reload.
  await page.reload();
  await expect(page.getByTestId("chat-title")).toHaveText("revisor-pr");

  // With its own tools it runs in the desktop's terminal.
  const profile = page.getByTestId("agent-profile");
  await profile.getByRole("button", { name: "Acesso" }).click();
  await expect(profile).toContainText("pode acessar arquivos locais");
  await profile.getByRole("button", { name: "Configurações" }).click();
  await profile.getByText("Histórico de conversas", { exact: true }).click();
  await profile.getByRole("button", { name: /Revise o PR 42/ }).click();
  await expect(answers(page)).toHaveCount(2);
  await page.getByRole("button", { name: "Rodar no terminal" }).click();
  await expect(chat(page)).toHaveCount(0);
  await expect(page.getByRole("dialog", { name: "jv_sh" })).toBeVisible();
});

test("edits an agent profile, persists its Markdown and keeps its animated Pixelbot", async ({ page }) => {
  await start(page, { agents: AGENTS });
  await page.getByRole("tab", { name: "Agentes" }).click();
  const contacts = page.getByTestId("agent-contact");
  const card = contacts.filter({ hasText: "revisor-pr" });
  const avatar = card.locator("img");
  await expect(avatar).toHaveAttribute("src", /^data:image\/svg\+xml/);
  const avatarSource = await avatar.getAttribute("src");
  expect(decodeURIComponent(avatarSource ?? "")).toContain("@keyframes");
  await card.getByRole("button").first().click();
  const panel = page.getByRole("complementary", { name: "Perfil do agente" });
  await expect(panel.getByRole("heading", { name: "revisor-pr" })).toBeVisible();
  await expect(panel.locator("img")).toHaveAttribute("src", avatarSource!);
  await expect(panel.getByText("Nome de exibição", { exact: true })).toHaveCount(0);
  const soulCard = panel.getByRole("button", { name: "Editar soul.md" });
  const memoryCard = panel.getByRole("button", { name: "Editar memory.md" });
  await expect(soulCard.locator("svg")).toHaveCSS("animation-name", "agent-document-heartbeat");
  await expect(memoryCard.locator("svg.lucide-brain")).toBeVisible();
  expect(await memoryCard.evaluate((element) => getComputedStyle(element, "::before").animationName)).toBe("agent-document-wave");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(soulCard.locator("svg")).toHaveCSS("animation-name", "none");
  expect(await memoryCard.evaluate((element) => getComputedStyle(element, "::before").animationName)).toBe("none");

  await panel.getByRole("button", { name: "Editar agente" }).click();
  const identity = panel.getByRole("dialog", { name: "Editar agente" });
  await identity.getByRole("textbox", { name: "Nome do agente" }).fill("Netrunner");
  await identity.getByRole("textbox", { name: /Descrição/ }).fill("Revisa projetos");
  await identity.getByRole("button", { name: "Pixelbot 3" }).click();
  await expect(identity.getByRole("button", { name: "Pixelbot 3" })).toHaveAttribute("aria-pressed", "true");
  await identity.getByRole("button", { name: "Editar memory.md" }).click();
  const memoryDraft = page.getByRole("dialog", { name: "memory.md" });
  await memoryDraft.getByRole("textbox", { name: "memory.md" }).fill("Memória da ficha.");
  await memoryDraft.getByRole("button", { name: "Aplicar" }).click();
  await identity.getByRole("button", { name: "Salvar", exact: true }).click();
  await expect(panel.getByRole("status")).toHaveText("Perfil salvo.");
  const updatedAvatar = await panel.locator("img").getAttribute("src");
  expect(updatedAvatar).not.toBe(avatarSource);
  await memoryCard.click();
  await expect(panel.getByRole("textbox", { name: "memory.md" })).toContainText("Memória da ficha.");
  await panel.getByRole("button", { name: "Cancelar" }).click();

  for (const [button, field, value] of [
    ["Editar soul.md", "soul.md", "# Personalidade\nResponda com exemplos."],
    ["Editar memory.md", "memory.md", "# Preferências\nRespostas breves."],
  ]) {
    await panel.getByRole("button", { name: button, exact: true }).click();
    const editor = panel.getByRole("textbox", { name: field, exact: true });
    await editor.fill(value);
    if (field.endsWith(".md")) {
      const dialog = panel.getByRole("dialog", { name: field });
      if (field === "soul.md") {
        await editor.press("Control+Home");
        await dialog.getByRole("button", { name: "Título 3" }).click();
        await expect(editor.locator(".cm-line").first()).toHaveText("### Personalidade");
        await dialog.getByRole("button", { name: "Título 1" }).click();
        await expect(editor.locator(".cm-line").first()).toHaveText("# Personalidade");
      }
      await dialog.getByRole("button", { name: "Prévia" }).click();
      await expect(dialog.getByRole("heading", { name: value.split("\n")[0].slice(2) })).toBeVisible();
      await dialog.getByRole("button", { name: "Markdown", exact: true }).click();
      await expect(editor.locator(".cm-line")).toHaveText(value.split("\n"));
    }
    await panel.getByRole("button", { name: "Salvar", exact: true }).click();
    await expect(panel.getByRole("status")).toContainText(/salv[oa]/);
  }
  await expect(panel.getByRole("heading", { name: "Netrunner" })).toBeVisible();
  await expect(contacts.filter({ hasText: "Netrunner" })).toContainText("Revisa projetos");
  await expect(contacts.filter({ hasText: "Netrunner" }).locator("img")).toHaveAttribute("src", updatedAvatar!);
  await panel.getByRole("button", { name: "Editar memory.md" }).click();
  await panel.getByRole("textbox", { name: "memory.md" }).fill("Não foi salvo.");
  await panel.getByRole("button", { name: "Cancelar" }).click();

  await page.reload();
  await expect(page.getByTestId("agent-directory")).toBeVisible();
  await contacts.filter({ hasText: "Netrunner" }).getByRole("button").first().click();
  await expect(panel.locator("img")).toHaveAttribute("src", updatedAvatar!);
  await panel.getByRole("button", { name: "Editar memory.md" }).click();
  await expect(panel.getByRole("textbox", { name: "memory.md" }).locator(".cm-line")).toHaveText(["# Preferências", "Respostas breves."]);
  await panel.getByRole("button", { name: "Cancelar" }).click();
  await panel.getByRole("button", { name: "Editar soul.md" }).click();
  await expect(panel.getByRole("textbox", { name: "soul.md" }).locator(".cm-line")).toHaveText(["# Personalidade", "Responda com exemplos."]);
  await panel.getByRole("button", { name: "Cancelar" }).click();
  await panel.getByRole("button", { name: "Conversar", exact: true }).click();
  await expect(page.getByTestId("chat-title")).toHaveText("Netrunner");
  await page.getByRole("button", { name: "Abrir perfil do agente" }).click();
  await expect(page.getByTestId("agent-chat")).toBeVisible();
  await expect(panel.getByRole("heading", { name: "Netrunner" })).toBeVisible();
});

test("agent tool switches are independent and save per contact", async ({ page }) => {
  await start(page, { agents: AGENTS });
  await page.getByRole("tab", { name: "Agentes" }).click();
  const openTools = async (name: string) => {
    await page.getByTestId("agent-contact").filter({ hasText: name }).getByRole("button").first().click();
    await page.getByRole("button", { name: "Acesso", exact: true }).click();
    await page.getByRole("tab", { name: "Ferramentas" }).click();
  };
  await openTools("revisor-pr");
  const browser = page.getByRole("checkbox", { name: "Navegador e pesquisa web" });
  const read = page.getByRole("checkbox", { name: "Ler arquivos" });
  const write = page.getByRole("checkbox", { name: "Escrever arquivos" });
  const terminal = page.getByRole("checkbox", { name: "Terminal e aplicativos" });
  const grill = page.getByRole("checkbox", { name: "Skill grill-me" });
  await expect(browser).toBeChecked();
  await expect(terminal).toBeChecked();
  await expect(grill).toBeChecked();
  await grill.uncheck();
  await expect(terminal).toBeChecked();
  await write.uncheck();
  await expect(read).toBeChecked();
  await expect(terminal).toBeDisabled();
  await expect(terminal).not.toBeChecked();
  await page.getByRole("button", { name: "Salvar permissões" }).click();
  await expect(page.getByRole("status")).toHaveText("Permissões salvas para o próximo turno.");
  await page.reload();
  await openTools("revisor-pr");
  await expect(write).not.toBeChecked();
  await expect(grill).not.toBeChecked();
  await page.getByRole("button", { name: "Conversar", exact: true }).click();
  await expect(page.getByRole("button", { name: "Rodar no terminal" })).toHaveCount(0);
  await page.getByRole("button", { name: "Todos os agentes", exact: true }).click();
  await openTools("analista");
  await expect(write).toBeChecked();
  await expect(terminal).toBeChecked();
  await expect(grill).toBeChecked();
});

test("the agent profile selection moves across the three tabs", async ({ page }) => {
  await start(page, { agents: AGENTS });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.getByRole("tab", { name: "Agentes" }).click();
  await page.getByTestId("agent-contact").filter({ hasText: "revisor-pr" }).getByRole("button").first().click();
  const tabs = page.getByRole("group", { name: "Seções do perfil" });
  const indicator = tabs.getByTestId("agent-profile-selection");
  const position = () => indicator.evaluate((element) => element.getBoundingClientRect().x);
  const identity = await position();
  await expect(indicator).toHaveCSS("transition-duration", "0.3s");
  await tabs.getByRole("button", { name: "Configurações" }).click();
  await expect(tabs.getByRole("button", { name: "Configurações" })).toHaveAttribute("aria-pressed", "true");
  await expect.poll(position).toBeLessThan(identity - 10);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(indicator).toHaveCSS("transition-property", "none");
  const settings = await position();
  await tabs.getByRole("button", { name: "Acesso" }).click();
  await expect.poll(position).toBeGreaterThan(settings + 10);
  await expect.poll(position).toBeLessThan(identity - 10);
  await page.getByRole("button", { name: "Recolher perfil do agente" }).click();
  await expect(page.getByTestId("agent-profile")).toBeHidden();
  await expect(page.getByTestId("agent-directory")).toBeVisible();
  await page.getByRole("button", { name: "Expandir perfil do agente" }).click();
  await expect(tabs.getByRole("button", { name: "Acesso" })).toHaveAttribute("aria-pressed", "true");
});

test("stores model and reasoning preferences independently of the other agent", async ({ page }) => {
  await start(page, { agents: AGENTS });
  await page.getByRole("tab", { name: "Agentes" }).click();
  const card = (name: string) => page.getByTestId("agent-contact").filter({ hasText: name }).getByRole("button").first();
  const settings = page.getByRole("button", { name: "Configurações", exact: true });
  const model = page.getByRole("combobox", { name: "Modelo", exact: true });
  const reasoning = page.getByRole("slider", { name: "Nível de raciocínio" });
  const badge = (name: string) => card(name).getByTestId("agent-inference");
  await expect(badge("revisor-pr")).toContainText("🧠Sonnet · Baixo");
  await card("revisor-pr").click();
  await settings.click();
  await expect(model).toHaveValue("");
  await model.selectOption("opus");
  await reasoning.press("Home");
  for (let step = 0; step < 3; step++) await reasoning.press("ArrowRight");
  await expect(reasoning).toHaveAttribute("aria-valuetext", "Alto");
  await page.getByRole("button", { name: "Salvar configurações" }).click();
  await expect(page.getByRole("status")).toHaveText("Configurações salvas para o próximo turno.");
  await expect(badge("revisor-pr")).toContainText("🧠Opus · Alto");
  await expect(badge("analista")).toContainText("🧠Sonnet · Baixo");
  await page.reload();
  await expect(badge("revisor-pr")).toContainText("🧠Opus · Alto");
  await card("revisor-pr").click();
  await settings.click();
  await expect(model).toHaveValue("opus");
  await expect(reasoning).toHaveAttribute("aria-valuetext", "Alto");
  await card("analista").click();
  await settings.click();
  await expect(model).toHaveValue("");
  await expect(reasoning).toHaveAttribute("aria-valuetext", "Padrão do assistente");
});

test("creates an agent from the empty directory and keeps its own profile and Pixelbot", async ({ page }) => {
  await start(page, { reply: "Certamente.", delayMs: 20 });
  await page.getByRole("tab", { name: "Agentes" }).click();
  await expect(page.getByTestId("agents-list")).toHaveText("Nenhum agente ainda.");
  const create = page.getByRole("button", { name: "Novo agente", exact: true });
  await create.click();
  const dialog = page.getByRole("dialog", { name: "Novo agente" });
  await dialog.getByRole("button", { name: "Criar do zero" }).click();
  await expect(dialog.getByRole("textbox", { name: "Nome do agente" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await create.click();
  await dialog.getByRole("button", { name: "Criar do zero" }).click();
  await dialog.getByRole("textbox", { name: "Nome do agente" }).fill("Análise");
  await dialog.getByRole("textbox", { name: /Descrição/ }).fill("Cuida dos relatórios");
  for (const [file, heading] of [["soul.md", "Princípios"], ["memory.md", "Compromissos"]]) {
    await dialog.getByRole("button", { name: `Editar ${file}` }).click();
    const editor = page.getByRole("dialog", { name: file });
    await editor.getByRole("button", { name: "Prévia" }).click();
    await expect(editor.getByRole("heading", { name: heading })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeVisible();
  }
  await dialog.getByRole("button", { name: "Criar agente" }).click();
  await expect(dialog).toHaveCount(0);

  const card = page.getByTestId("agent-contact").filter({ hasText: "Cuida dos relatórios" });
  await expect(card.getByRole("button").first()).toHaveAttribute("aria-current", "true");
  const panel = page.getByRole("complementary", { name: "Perfil do agente" });
  await expect(panel.getByRole("heading", { name: "Análise" })).toBeVisible();
  const avatar = await card.locator("img").getAttribute("src");
  expect(decodeURIComponent(avatar ?? "")).toContain("@keyframes");
  await expect(panel.locator("img")).toHaveAttribute("src", avatar!);
  await page.reload();
  await card.getByRole("button").first().click();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("jarvis.fakeAgentProfile.analise")!))).toMatchObject({
    soul: expect.stringMatching(/assistente de trabalho[\s\S]*Como criar automações[\s\S]*português do Brasil/),
    memory: expect.stringMatching(/## Fatos[\s\S]*## Preferências[\s\S]*## Compromissos/),
  });
  for (const [file, heading] of [["soul.md", "Princípios"], ["memory.md", "Compromissos"]]) {
    await panel.getByRole("button", { name: `Editar ${file}` }).click();
    const editor = panel.getByRole("dialog", { name: file });
    await expect(editor.getByRole("textbox", { name: file })).toBeFocused();
    await editor.getByRole("button", { name: "Prévia" }).click();
    await expect(editor.getByRole("heading", { name: heading })).toBeVisible();
    await panel.getByRole("button", { name: "Cancelar" }).click();
  }
  await panel.getByRole("button", { name: "Conversar", exact: true }).click();
  await expect(page.getByTestId("chat-title")).toHaveText("Análise");
  await expect(page.getByRole("button", { name: "Rodar no terminal" })).toHaveCount(0);
  await send(page, "Resuma o relatório");
  await expect(answers(page)).toHaveCount(1);
  expect((await log(page)).asks[0]).toMatchObject({ agent: "analise" });
});

test("agent templates prefill the profile and the editor restores or draws Souls", async ({ page }) => {
  await start(page, { agents: [] });
  await page.getByRole("tab", { name: "Agentes" }).click();
  await page.getByRole("button", { name: "Novo agente" }).click();
  const agent = page.getByRole("dialog", { name: "Novo agente" });
  await agent.getByRole("button", { name: "Usar um modelo" }).click();
  for (const name of ["Automação", "Pesquisa", "Planejamento"]) {
    await expect(agent.getByRole("button", { name: new RegExp(`^${name}`) })).toBeVisible();
  }
  await agent.getByRole("button", { name: /^Automação/ }).click();
  await expect(agent.getByRole("textbox", { name: "Nome do agente" })).toHaveValue("Automação");
  await agent.getByRole("button", { name: "Editar soul.md" }).click();
  const soul = page.getByRole("dialog", { name: "soul.md" });
  await soul.getByRole("button", { name: "Prévia" }).click();
  await expect(soul.getByRole("heading", { name: "Soul — Automação" })).toBeVisible();
  await soul.getByRole("button", { name: "Restaurar padrão" }).click();
  await expect(soul.getByRole("heading", { name: "Princípios" })).toBeVisible();
  await soul.getByRole("button", { name: "Sortear Soul" }).click();
  await expect(soul.getByRole("heading", { name: /^Soul — (Automação|Pesquisa|Planejamento)$/ })).toBeVisible();
  await soul.getByRole("button", { name: "Aplicar" }).click();
  await agent.getByRole("button", { name: "Editar memory.md" }).click();
  const memory = page.getByRole("dialog", { name: "memory.md" });
  await memory.getByRole("textbox", { name: "memory.md" }).fill("Memória nova.");
  await expect(memory.getByRole("button", { name: "Sortear Soul" })).toHaveCount(0);
  await memory.getByRole("button", { name: "Restaurar padrão" }).click();
  await memory.getByRole("button", { name: "Prévia" }).click();
  await expect(memory.getByRole("heading", { name: "Compromissos" })).toBeVisible();
  await memory.getByRole("button", { name: "Aplicar" }).click();
  await agent.getByRole("button", { name: "Criar agente" }).click();
  const profile = page.getByRole("complementary", { name: "Perfil do agente" });
  await expect(profile.getByRole("heading", { name: "Automação" })).toBeVisible();
  await expect(profile.getByText("Cria e valida fluxos para tarefas repetitivas.")).toBeVisible();
});

test("agent replies have a contextual invitation and two editable follow-up actions", async ({ page }) => {
  const cta = "Quer validar a automação antes de rodar?";
  const first = "Quais casos devo testar?";
  const second = "Pode montar um roteiro de validação?";
  const footer = JSON.stringify({ cta, actions: [first, second] });
  await start(page, { agents: AGENTS, delayMs: 10, reply: `A automação está pronta.\n\n<!--jvos-followups ${footer} -->` });
  await page.getByRole("tab", { name: "Agentes" }).click();
  await page.getByTestId("agent-contact").filter({ hasText: "revisor-pr" }).getByRole("button").first().dblclick();
  await send(page, "Prepare a automação");
  const followUps = page.getByTestId("agent-follow-ups");
  await expect(followUps).toHaveCount(1);
  await expect(followUps.first()).toContainText(cta);
  await expect(followUps.first().getByRole("button")).toHaveText([first, second]);
  await expect(answers(page)).not.toContainText("jvos-followups");
  await followUps.first().getByRole("button", { name: first }).click();
  await expect(field(page)).toHaveValue(first);
  await expect(field(page)).toBeFocused();
  expect((await log(page)).asks).toHaveLength(1);
  await script(page, { agents: AGENTS, delayMs: 10, reply: "Faça um teste com dados de exemplo." });
  await field(page).press("Enter");
  await expect(followUps).toHaveCount(2);
  await expect(followUps.last()).toContainText("Quer preparar “um teste com dados de exemplo”?");
  await expect(followUps.last().getByRole("button")).toHaveText([
    "Que dados devo preparar para “um teste com dados de exemplo”?",
    "Qual resultado devo esperar de “um teste com dados de exemplo”?",
  ]);
  await page.reload();
  await expect(followUps.first()).toContainText(cta);
  await expect(followUps.first().getByRole("button")).toHaveText([first, second]);
});

test("long agent answers scroll inside the history and keep the composer visible", async ({ page }) => {
  await start(page, { agents: AGENTS, reply: "Uma etapa da automação. ".repeat(200), delayMs: 1 });
  await page.setViewportSize({ width: 1000, height: 520 });
  await page.getByRole("tab", { name: "Agentes" }).click();
  await page.getByTestId("agent-contact").filter({ hasText: "revisor-pr" }).getByRole("button").first().dblclick();
  await send(page, "Execute o fluxo");
  const thread = page.getByTestId("chat-thread");
  await expect.poll(() => thread.evaluate((element) => element.scrollHeight - element.clientHeight)).toBeGreaterThan(100);
  await thread.evaluate((element) => { element.scrollTop = 0; element.dispatchEvent(new Event("scroll")); });
  await expect(answers(page)).toHaveCount(1);
  await expect.poll(() => thread.evaluate((element) => element.scrollTop)).toBe(0);
  await expect(field(page)).toBeInViewport();
});

test("directory actions edit an agent and only remove it after confirmation", async ({ page }) => {
  await start(page, { agents: AGENTS });
  await page.getByRole("tab", { name: "Agentes" }).click();
  const card = page.getByTestId("agent-contact").filter({ hasText: "revisor-pr" });
  await expect(card.getByRole("button").nth(1)).toHaveAccessibleName("Editar revisor-pr");
  await expect(card.getByRole("button").nth(2)).toHaveAccessibleName("Excluir revisor-pr");
  await card.getByRole("button", { name: "Editar revisor-pr" }).click();
  const edit = page.getByRole("dialog", { name: "Editar agente" });
  await expect(edit.getByRole("textbox", { name: "Nome do agente" })).toHaveValue("revisor-pr");
  await edit.getByRole("button", { name: "Cancelar" }).click();
  await card.getByRole("button", { name: "Excluir revisor-pr" }).click();
  const removal = page.getByRole("dialog", { name: "Excluir revisor-pr?" });
  await removal.getByRole("button", { name: "Cancelar" }).click();
  await expect(card).toBeVisible();
  await card.getByRole("button", { name: "Excluir revisor-pr" }).click();
  await removal.getByRole("button", { name: "Excluir agente" }).click();
  await expect(card).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId("agent-contact")).toHaveCount(1);
  await expect(page.getByTestId("agent-contact")).toContainText("analista");
});

test("contact activity and external files remain visible in its chat", async ({ page }) => {
  await start(page, {
    agents: AGENTS, reply: "Relatório pronto.",
    files: [{ path: "C:\\Projetos\\relatorio.md", content: "# Resultado" }],
    sources: ["C:\\Projetos\\entrada.csv"],
  });
  await page.getByRole("tab", { name: "Agentes" }).click();
  await page.getByTestId("agent-contact").filter({ hasText: "revisor-pr" }).getByRole("button").first().click();
  await page.getByRole("button", { name: "Conversar", exact: true }).click();
  await send(page, "Prepare o relatório");
  await expect(answers(page)).toContainText(["Relatório pronto."]);
  await expect(answers(page).getByTestId("chat-steps")).toContainText("Consultando arquivos");
  await expect(answers(page).getByTestId("chat-steps")).toContainText("Editando arquivos");
  await expect(answers(page).getByTestId("chat-steps").getByTestId("agent-tool-icon")).toHaveCount(2);
  await expect(answers(page).getByTestId("chat-steps").locator("svg.lucide-file-search")).toBeVisible();
  await expect(answers(page).getByTestId("chat-steps").locator("svg.lucide-file-pen-line")).toBeVisible();
  await expect(answers(page).getByTestId("chat-file").getByRole("button", { name: "Abrir relatorio.md" })).toBeVisible();
  await expect(answers(page).getByTestId("chat-sources").getByRole("button", { name: "entrada.csv" })).toBeVisible();
});

test("double-click opens the agent chat with photo attachments and downloadable results", async ({ page }) => {
  const photo = "C:\\Projetos\\foto.png";
  const data = "C:\\Projetos\\dados.csv";
  const screenshot = "C:\\Projetos\\resultado.png";
  const report = "C:\\Projetos\\relatorio.csv";
  const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j1n8AAAAASUVORK5CYII=";
  await start(page, {
    agents: AGENTS, reply: "Arquivos prontos.", delayMs: 15, attachmentPaths: [photo, data],
    attachmentPreviews: { [photo]: png, [screenshot]: png },
    files: [{ path: screenshot, content: "" }, { path: report, content: "produto,valor\nA,10" }],
  });
  await page.getByRole("tab", { name: "Agentes" }).click();
  await page.getByTestId("agent-contact").filter({ hasText: "revisor-pr" }).getByRole("button").first().dblclick();
  await expect(page.getByTestId("agent-chat")).toBeVisible();
  await page.getByRole("button", { name: "Anexar arquivos" }).click();
  await expect(page.getByRole("list", { name: "Arquivos anexados" })).toContainText("foto.png");
  await page.getByRole("button", { name: "Enviar", exact: true }).click();
  await expect(page.getByTestId("chat-attachment").getByRole("img", { name: "foto.png" })).toBeVisible();
  await expect(page.getByTestId("chat-file").getByRole("img", { name: "resultado.png" })).toBeVisible();
  expect((await log(page)).asks[0]).toMatchObject({ agent: "revisor-pr", attachments: [photo, data] });
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Baixar relatorio.csv" }).click();
  expect((await download).suggestedFilename()).toBe("relatorio.csv");
  await expect(answers(page)).toHaveCount(1);
  await page.reload();
  await expect(page.getByTestId("chat-attachment")).toHaveCount(2);
});
