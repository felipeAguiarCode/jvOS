import { useEffect, useRef, useState, type MouseEvent, type PointerEvent } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { LogicalPosition } from "@tauri-apps/api/dpi";
import { Menu } from "@tauri-apps/api/menu";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { ArrowLeft, ArrowUp, ArrowUpRight, Minus, Square } from "lucide-react";
import Markdown from "react-markdown";
import type { Assistant } from "../../hooks/useAssistant";
import type { AgentContact } from "../../lib/agentContacts";
import { petNotification } from "../../lib/beep";
import { PET_AVATAR_SIZE as AVATAR_SIZE, PET_NOTICE_HEIGHT, PET_NOTICE_WIDTH } from "../../lib/petLayout";
import { AgentAvatar, useAgentAvatar } from "./AgentAvatar";
import { useAgentCommandMenu } from "./AgentCommandMenu";
import { AgentModelPanel } from "./AgentModelPanel";
import { AgentToolAction } from "./AgentToolAction";

export type PetView = "avatar" | "notice" | "chat" | "desktop" | "close";

const PREVIEW_LENGTH = 430;
const PANEL_WIDTH = 368;
const PANEL_HEIGHT = 440;
const NOTICE_MS = 12_000;

interface Props {
  contact: Pick<AgentContact, "name" | "displayName" | "avatar" | "avatarImage">;
  assistant: Assistant;
  conversationId: string;
  expanded: boolean;
  notice: boolean;
  switching: boolean;
  error: string;
  onView: (view: PetView) => void;
}

const compactMarkdown = {
  a: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
  img: ({ alt }: { alt?: string }) => <>{alt}</>,
};

/** Renders only the latest turn. The full conversation belongs to the existing chat. */
export function AgentPet({ contact, assistant, conversationId, expanded, notice, switching, error, onView }: Props) {
  const [draft, setDraft] = useState("");
  const [sendError, setSendError] = useState("");
  const [position, setPosition] = useState<{ x: number; y: number }>();
  const [menuAt, setMenuAt] = useState<{ x: number; y: number }>();
  const [modelSettings, setModelSettings] = useState(false);
  const [announced, setAnnounced] = useState<number>();
  const press = useRef<{ x: number; y: number; left: number; top: number; moved: boolean } | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const avatar = useRef<HTMLButtonElement>(null);
  const name = contact.displayName || contact.name;
  const avatarImage = useAgentAvatar(contact.name, contact.avatarImage);
  const native = isTauri();
  const live = assistant.turn?.conversationId === conversationId && !assistant.turn.done ? assistant.turn : null;
  const commands = useAgentCommandMenu(draft, setDraft, expanded && !live && !switching);
  const items = assistant.conversations.find((conversation) => conversation.id === conversationId)?.items ?? [];
  const latest = items[items.length - 1];
  const initialAnswer = useRef(latest?.id);
  const sounded = useRef<number | undefined>(undefined);
  const completedId = latest?.id;
  const hasReply = !!latest && !latest.cancelled && !latest.error && Boolean(latest.answer.trim() || latest.files?.length);
  const shouldPreview = !!live || (announced !== undefined && announced === completedId);
  const collapsedView = shouldPreview ? "notice" : "avatar";
  const question = live?.question ?? latest?.question;
  const answer = (live ? live.text : latest?.answer ?? "").trim();
  const characters = Array.from(answer);
  const hasLongAnswer = characters.length > PREVIEW_LENGTH || answer.split("\n").length > 7 || /^(?:```|~~~)/m.test(answer);
  const files = (live?.files ?? latest?.files)?.length ?? 0;
  const showFull = hasLongAnswer || files > 0;
  const preview = hasLongAnswer
    ? characters.slice(0, PREVIEW_LENGTH).join("").split("\n").slice(0, 7).join("\n").split(/^(?:```|~~~)/m)[0].trimEnd()
    : answer;

  useEffect(() => {
    if (completedId === undefined || completedId === initialAnswer.current) return;
    setAnnounced(completedId);
    if (hasReply && sounded.current !== completedId) {
      sounded.current = completedId;
      petNotification();
    }
    const timer = window.setTimeout(() => setAnnounced(undefined), NOTICE_MS);
    return () => window.clearTimeout(timer);
  }, [completedId, hasReply]);

  useEffect(() => {
    if (!expanded && !switching && !error && !menuAt && notice !== shouldPreview) onView(collapsedView);
  }, [notice, shouldPreview, collapsedView, expanded, switching, error, menuAt, onView]);

  useEffect(() => {
    if (switching) return;
    if (expanded && !modelSettings) field.current?.focus({ preventScroll: true });
    else if (!expanded) avatar.current?.focus({ preventScroll: true });
  }, [expanded, modelSettings, switching]);

  useEffect(() => {
    if (!menuAt) return;
    const dismiss = () => setMenuAt(undefined);
    window.addEventListener("click", dismiss);
    return () => window.removeEventListener("click", dismiss);
  }, [menuAt]);

  const menuItems = [
    { text: "Conversa rápida", action: () => { setModelSettings(false); onView("chat"); } },
    { text: "Abrir chat no JARVIS", action: () => onView("desktop") },
    { text: "Alterar modelo", action: () => { setModelSettings(true); onView("chat"); } },
    { text: "Fechar modo pet", action: () => onView("close") },
  ];

  async function showMenu(event: MouseEvent<HTMLButtonElement>) {
    event.preventDefault();
    if (switching) return;
    const { clientX: x, clientY: y } = event;
    if (!native) {
      setMenuAt({ x: Math.max(0, Math.min(x, window.innerWidth - 196)), y: Math.max(0, Math.min(y, window.innerHeight - 154)) });
      return;
    }
    try {
      const menu = await Menu.new({ items: menuItems });
      try {
        await menu.popup(new LogicalPosition(x, y), getCurrentWindow());
      } finally {
        await menu.close();
      }
    } catch (cause) {
      setSendError(String(cause));
      onView("chat");
    }
  }

  function beginDrag(event: PointerEvent<HTMLButtonElement>) {
    if (event.button !== 0 || switching) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    press.current = { x: event.screenX, y: event.screenY, left: bounds.left, top: bounds.top, moved: false };
    if (!native) event.currentTarget.setPointerCapture(event.pointerId);
  }

  function moveAvatar(event: PointerEvent<HTMLButtonElement>) {
    const start = press.current;
    if (!start || !(event.buttons & 1)) return;
    const dx = event.screenX - start.x;
    const dy = event.screenY - start.y;
    if (!start.moved && Math.hypot(dx, dy) < 5) return;
    if (native) {
      if (!start.moved) void getCurrentWindow().startDragging().catch((cause: unknown) => setSendError(String(cause)));
    } else {
      setPosition({
        x: Math.max(0, Math.min(start.left + dx, window.innerWidth - AVATAR_SIZE)),
        y: Math.max(0, Math.min(start.top + dy, window.innerHeight - AVATAR_SIZE)),
      });
    }
    start.moved = true;
  }

  const width = expanded ? PANEL_WIDTH : notice ? PET_NOTICE_WIDTH : AVATAR_SIZE;
  const height = expanded ? PANEL_HEIGHT : notice ? PET_NOTICE_HEIGHT : AVATAR_SIZE;
  const fallbackPosition = position && {
    left: Math.max(0, Math.min(position.x - (notice ? width - AVATAR_SIZE : 0), window.innerWidth - width)),
    top: Math.max(0, Math.min(position.y - (notice ? height - AVATAR_SIZE : 0), window.innerHeight - height)),
  };

  return (
    <main
      data-agent-pet
      data-testid="agent-pet"
      data-expanded={expanded}
      aria-label={`Modo Pet de ${name}`}
      className={native ? "fixed inset-0" : `fixed right-5 bottom-5 ${notice ? "" : "motion-safe:transition-[width,height,border-radius] motion-safe:duration-200 motion-safe:ease-in-out"}`}
      style={native ? undefined : { ...fallbackPosition, width, height, borderRadius: expanded ? 20 : AVATAR_SIZE, maxWidth: "100vw", maxHeight: "100vh" }}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented) return;
        event.preventDefault();
        if (menuAt) setMenuAt(undefined);
        else if (modelSettings) setModelSettings(false);
        else if (expanded) onView(collapsedView);
      }}
    >
      {!expanded ? (<>
        {notice && (!native || !switching) && (
          <section data-testid="pet-floating-message" aria-label="Resposta do pet"
            className="pet-chat-appear absolute inset-x-0 top-0 flex h-24 flex-col justify-center gap-1 rounded-[20px] bg-[#303033] px-3.5 py-2 font-hud text-[13px] leading-[18px] text-neutral-100"
            onDoubleClick={menuItems[0].action}>
            <span aria-hidden data-testid="pet-bubble-tail" className="pet-bubble-tail" style={{ right: AVATAR_SIZE / 2 - 8 }} />
            {live?.tool && <span role="status" className="truncate text-xs text-neutral-300"><AgentToolAction name={live.tool} /></span>}
            {preview ? (
              <div className="line-clamp-3 [overflow-wrap:anywhere]" aria-live={live ? "off" : "polite"}>
                <Markdown components={compactMarkdown}>{preview}</Markdown>
              </div>
            ) : (
              <p role="status">{live ? "Pensando…" : latest?.error ? "A resposta encontrou um erro." : latest?.cancelled ? "Resposta interrompida." : "Resposta pronta."}</p>
            )}
            {!live && <button type="button" disabled={switching} onClick={showFull ? () => onView("desktop") : menuItems[0].action}
              className="w-fit cursor-pointer rounded-sm text-xs font-medium text-[#8cc5ff] outline-none focus-visible:ring-2 focus-visible:ring-[#0a84ff]">
              {showFull ? "Ver no JARVIS" : "Abrir conversa rápida"}
            </button>}
          </section>
        )}
        <button
          ref={avatar}
          type="button"
          aria-label={`Abrir conversa rápida com ${name}`}
          title={error || "Arraste para mover. Dois cliques para conversar. Clique direito para opções."}
          className="absolute right-0 bottom-0 grid touch-none cursor-grab place-items-center overflow-hidden rounded-full bg-[#252937] p-0 select-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#0a84ff] active:cursor-grabbing"
          style={{ width: AVATAR_SIZE, height: AVATAR_SIZE }}
          onPointerDown={beginDrag}
          onPointerMove={moveAvatar}
          onDragStart={(event) => event.preventDefault()}
          onContextMenu={(event) => void showMenu(event)}
          onDoubleClick={menuItems[0].action}
          onClick={(event) => { if (!event.detail) menuItems[0].action(); }}
          disabled={switching}
        >
          <AgentAvatar name={contact.name} variant={contact.avatar} image={avatarImage} size={AVATAR_SIZE} outlined={false} />
          {live && <span role="status" aria-label="Agente em atividade" data-testid="pet-activity"
            className="absolute top-2.5 right-2.5 grid size-[21px] place-items-center rounded-full bg-[#18191d] text-white">
            <span aria-hidden className="size-3.5 rounded-full border-2 border-white/30 border-t-white motion-safe:animate-spin" />
          </span>}
        </button>
      </>
      ) : (
        <section className="pet-chat-appear flex size-full min-h-0 flex-col overflow-hidden rounded-[20px] bg-[#1c1c1e] font-hud text-[#f5f5f7]" aria-label="Conversa rápida">
          <header data-tauri-drag-region className="flex shrink-0 items-center gap-2.5 border-b border-white/10 bg-[#262628] px-3 py-2.5">
            <AgentAvatar name={contact.name} variant={contact.avatar} image={avatarImage} size={34} active={!!live} />
            <h1 data-tauri-drag-region className="min-w-0 flex-1 truncate text-[14px] font-semibold">{name}</h1>
            <button type="button" onClick={() => { setModelSettings(false); onView(collapsedView); }} disabled={switching} aria-label="Recolher conversa" title="Recolher conversa"
              className="grid size-8 cursor-pointer place-items-center rounded-full text-neutral-300 hover:bg-white/12 focus-visible:ring-2 focus-visible:ring-[#0a84ff]">
              <Minus size={18} aria-hidden />
            </button>
            <button type="button" onClick={() => onView("desktop")} disabled={switching} aria-label="Abrir JARVIS" title="Abrir JARVIS"
              className="grid size-8 cursor-pointer place-items-center rounded-full text-[#6db5ff] hover:bg-white/12 focus-visible:ring-2 focus-visible:ring-[#0a84ff]">
              <ArrowUpRight size={19} aria-hidden />
            </button>
          </header>
          {modelSettings ? (
            <div className="hud-scroll min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
              <button type="button" onClick={() => setModelSettings(false)} className="flex cursor-pointer items-center gap-2 rounded-full px-2 py-1 text-sm text-[#8cc5ff] hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-[#0a84ff]">
                <ArrowLeft size={15} aria-hidden /> Voltar à conversa
              </button>
              <AgentModelPanel agent={contact.name} />
            </div>
          ) : <>
          <div className="hud-scroll flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-3 py-3 text-[14px] leading-5" aria-live={live ? "off" : "polite"}>
            {question && <p className="max-w-[87%] self-end rounded-[18px] rounded-br-md bg-[#0873da] px-3 py-2 break-words whitespace-pre-wrap">{question}</p>}
            {live?.tool && <span role="status" className="px-1 text-xs text-neutral-400"><AgentToolAction name={live.tool} /></span>}
            {preview && <div data-testid="pet-answer" className="max-w-[92%] self-start space-y-1 rounded-[18px] rounded-bl-md bg-[#303033] px-3 py-2 [overflow-wrap:anywhere] [&_code]:font-mono [&_ol]:list-decimal [&_ol]:pl-4 [&_ul]:list-disc [&_ul]:pl-4">
              <Markdown components={compactMarkdown}>{preview + (hasLongAnswer ? "…" : "")}</Markdown>
            </div>}
            {live && !preview && !live.tool && <p role="status" className="self-start rounded-full bg-[#303033] px-3 py-1.5 text-sm text-neutral-300">Respondendo…</p>}
            {!live && latest?.cancelled && <p className="text-xs text-neutral-400">Resposta interrompida.</p>}
            {!live && latest?.error && <p role="alert" className="text-sm text-red-300">{latest.error}</p>}
          </div>
          {!live && showFull && <button type="button" onClick={() => onView("desktop")} disabled={switching}
            className="mx-3 mb-2 flex shrink-0 cursor-pointer items-center justify-center gap-1 rounded-full bg-[#0a84ff]/16 px-3 py-2 text-[13px] font-medium text-[#8cc5ff] hover:bg-[#0a84ff]/25 focus-visible:ring-2 focus-visible:ring-[#0a84ff]">
            {files ? "Ver resposta e arquivos no JARVIS" : "Ver resposta completa no JARVIS"} <ArrowUpRight size={14} aria-hidden />
          </button>}
          {(error || sendError) && <p role="alert" className="px-3 text-xs text-red-300">{error || sendError}</p>}
          <form className="relative flex shrink-0 items-center gap-2 px-3 pt-1 pb-3" onSubmit={(event) => {
            event.preventDefault();
            if (!draft.trim() || live || switching) return;
            if (/^(?:\/chat|voltar (?:pro|para o) (?:modo )?chat|abrir (?:o )?chat no jarvis)[.!]?$/i.test(draft.trim())) {
              onView("desktop");
              return;
            }
            if (assistant.activeId === conversationId && assistant.ask(draft, undefined, undefined, true)) {
              setDraft("");
              setSendError("");
            } else {
              setSendError("A mensagem não foi enviada. Tente novamente em instantes.");
            }
          }}>
            {commands.menu}
            <input {...commands.fieldProps} onKeyDown={commands.onKeyDown} ref={field} value={draft} aria-label={`Mensagem para ${name}`} placeholder="Mensagem rápida"
              className="h-9 min-w-0 flex-1 rounded-full border border-white/18 bg-transparent px-3 text-[14px] outline-none focus-visible:border-[#0a84ff]" />
            {live ? (
              <button type="button" onClick={assistant.cancel} aria-label="Parar resposta" className="grid size-8 cursor-pointer place-items-center rounded-full bg-[#303033] focus-visible:ring-2 focus-visible:ring-[#0a84ff]">
                <Square size={14} aria-hidden />
              </button>
            ) : (
              <button type="submit" aria-label="Enviar mensagem" disabled={!draft.trim() || switching}
                className="grid size-8 cursor-pointer place-items-center rounded-full bg-[#0a84ff] text-[#061c32] focus-visible:ring-2 focus-visible:ring-white disabled:opacity-40">
                <ArrowUp size={18} aria-hidden />
              </button>
            )}
          </form>
          </>}
        </section>
      )}
      {menuAt && (
        <div aria-label="Opções do pet" className="fixed z-10 grid w-48 gap-0.5 rounded-xl border border-white/15 bg-[#262628] p-1 text-sm text-neutral-100 shadow-lg" style={{ left: menuAt.x, top: menuAt.y }}>
          {menuItems.map(({ text, action }) => (
            <button key={text} type="button" className="cursor-pointer rounded-lg px-3 py-2 text-left hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-[#0a84ff]" onClick={action}>{text}</button>
          ))}
        </div>
      )}
    </main>
  );
}
