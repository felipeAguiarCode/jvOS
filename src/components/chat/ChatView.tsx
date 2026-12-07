import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, Fingerprint, MessageSquarePlus, Monitor, PanelRightOpen, Volume2, VolumeX } from "lucide-react";
import type { Assistant } from "../../hooks/useAssistant";
import type { ChatSpeech } from "../../hooks/useChatSpeech";
import { useNotes } from "../../hooks/useNotes";
import { canCreateAgent, isLocalAgentFile, listContacts, revealAgentFile, type AgentContact } from "../../lib/agentContacts";
import type { ChatSection } from "../../lib/chatMode";
import { baseName } from "../../lib/files";
import { useNotesAreaPrefs } from "../../lib/notesArea";
import { buildGraph, linkFileName, MAX_NODES, resolveLink, useNotesGraphPrefs, type GraphNode } from "../../lib/notesGraph";
import { SquareTerminal } from "lucide-react";
import type { DockNotice } from "../QuickDock";
import { AgentInferenceBadge } from "./AgentInferenceBadge";
import { AgentCreateDialog } from "./AgentCreateDialog";
import { AgentDeleteDialog } from "./AgentDeleteDialog";
import { AgentProfilePanel } from "./AgentProfilePanel";
import { AgentsList } from "./AgentsList";
import { ChatComposer, type ChatComposerActions } from "./ChatComposer";
import { ChatSectionTabs, ChatSidebar } from "./ChatSidebar";
import { AnswerMenu } from "./AnswerMenu";
import { ChatThread } from "./ChatThread";
import { CoreAvatar } from "./CoreAvatar";
import { NotesList } from "./NotesList";

// The notes' editor (CodeMirror) only loads with the notes section.
const NotesPanel = lazy(() => import("./NotesPanel").then((module) => ({ default: module.NotesPanel })));
// …and their graph (three.js) only with the graph itself.
const NotesGraph = lazy(() => import("./NotesGraph").then((module) => ({ default: module.NotesGraph })));

/** A note to show in the notes section (its absolute path); `key` tells one request from the next. */
export interface NoteRequest {
  path: string;
  key: number;
}

export interface ChatViewProps {
  assistant: Assistant;
  /** Pixels kept free at the top: the top bar's height while it shows. */
  top: number;
  /** Answers are spoken as they end. */
  speak: boolean;
  onSpeak: (speak: boolean) => void;
  speech: ChatSpeech;
  onDesktop: () => void;
  onPet: (contact: AgentContact) => void;
  /** What the dock would say in the desktop (voice errors, reminders): shown on a line here. */
  notice: DockNotice | null;
  canOpen: (path: string) => boolean;
  onOpenFile: (path: string) => void;
  section: ChatSection;
  onSection: (section: ChatSection) => void;
  /** A note asked for from a conversation's file card. */
  noteRequest: NoteRequest | null;
  /** The app window is hidden, or another app has the focus: the notes graph follows the frame clock. */
  paused: boolean;
  focused: boolean;
  /** "Rodar no terminal": an agent run in the desktop's jv_sh, with all its own tools, on a task. */
  onRunAgent: (agent: string, task: string) => void;
  /** The side bar is folded away. */
  collapsed: boolean;
  onCollapsed: (collapsed: boolean) => void;
}

/**
 * The chat mode: JARVIS as a messenger, the agent's command centre. The conversations on the
 * left, the one on screen in bubbles (what he did, said and wrote) and the message field under
 * it. It covers the desktop, which stays as it was underneath.
 */
export function ChatView({ assistant, top, speak, onSpeak, speech, onDesktop, onPet, notice, canOpen, onOpenFile, section, onSection, noteRequest, paused, focused, onRunAgent, collapsed, onCollapsed }: ChatViewProps) {
  const composer = useRef<ChatComposerActions>(null);
  const { conversations, activeId, turn, phase, create, select } = assistant;
  const [contacts, setContacts] = useState<AgentContact[] | null>(null);
  const [contactsVersion, refreshContacts] = useState(0);
  const reloadContacts = () => refreshContacts((version) => version + 1);
  const [creatingAgent, setCreatingAgent] = useState(false);
  const [editingAgent, setEditingAgent] = useState<string | null>(null);
  const [deletingAgent, setDeletingAgent] = useState<AgentContact | null>(null);
  const active = conversations.find((conversation) => conversation.id === activeId);
  const agent = active?.agent;
  const personalChats = useMemo(() => conversations.filter((conversation) => !conversation.agent), [conversations]);
  const personalAnswering = assistant.answering.filter((id) => personalChats.some((conversation) => conversation.id === id));
  const lastPersonalChat = useRef<string>(activeId);
  const creatingPersonalFor = useRef<string | null>(null);
  useEffect(() => {
    if (section !== "conversations") return;
    if (!agent) {
      lastPersonalChat.current = activeId;
      creatingPersonalFor.current = null;
      return;
    }
    const previous = personalChats.find((conversation) => conversation.id === lastPersonalChat.current) ?? personalChats[0];
    if (previous) select(previous.id);
    else if (creatingPersonalFor.current !== activeId) {
      creatingPersonalFor.current = activeId;
      create();
    }
  }, [activeId, agent, create, personalChats, section, select]);
  const [profileAgent, setProfileAgent] = useState<string | null>(() => section === "agents" ? agent ?? null : null);
  const [agentChatId, setAgentChatId] = useState<string | null>(() => section === "agents" && agent ? activeId : null);
  const [mobileProfile, setMobileProfile] = useState(false);
  const [profileCollapsed, setProfileCollapsed] = useState(false);
  const agentChatOpen = section === "agents" && agentChatId === activeId && !!agent;
  useEffect(() => {
    let disposed = false;
    void listContacts().then((found) => { if (!disposed) setContacts(found); });
    return () => { disposed = true; };
  }, [section, contactsVersion]);
  const contactsByName = useMemo(() => new Map(contacts?.map((contact) => [contact.name, contact])), [contacts]);
  // The notes: read and watched only while their section is open.
  const inNotes = section === "notes";
  /** The right-click menu of an answer (it writes to the notes, so they are opened for it too). */
  const [answerMenu, setAnswerMenu] = useState<{ x: number; y: number; question: string; answer: string } | null>(null);
  /** What the menu did, in the notice line, for a while. */
  const [told, setTold] = useState<{ text: string; tone?: "error" } | null>(null);
  useEffect(() => {
    if (!told) return;
    const timer = window.setTimeout(() => setTold(null), 6000);
    return () => window.clearTimeout(timer);
  }, [told]);
  const notes = useNotes(inNotes || answerMenu !== null);
  const [notePrefs, setNotePrefs] = useNotesAreaPrefs();
  const [notePath, setNotePath] = useState<string | null>(null);
  const noteClosedByUser = useRef(false);
  const beforeNoteMove = useRef<((from: string) => Promise<void>) | null>(null);
  const [graphSelection, setGraphSelection] = useState<"open-note" | "focus" | "clear">("open-note");
  /** A note just made, waiting for its name. */
  const [naming, setNaming] = useState(false);
  const served = useRef(0);
  useEffect(() => {
    if (!inNotes || notes.status !== "ready") return;
    if (notePath !== null) noteClosedByUser.current = false;
    // A note asked for by a conversation's card, once; otherwise the latest one.
    if (noteRequest && noteRequest.key !== served.current) {
      // Where it is under the notes folder; a path from somewhere else is looked for by its name.
      const asked = noteRequest.path.replace(/\\/g, "/").toLowerCase();
      const base = notes.folder ? `${notes.folder.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase()}/` : null;
      const wanted = base && asked.startsWith(base) ? asked.slice(base.length) : baseName(noteRequest.path).toLowerCase();
      const found = notes.notes.find((note) => note.path.toLowerCase() === wanted);
      if (found) {
        served.current = noteRequest.key;
        // Asked for by name: the note itself shows, not the graph.
        setGraphPrefs({ open: false });
        return setNotePath(found.path);
      }
    }
    if (!noteClosedByUser.current && notePath === null && notes.notes.length > 0) setNotePath(notes.notes[0].path);
  }, [inNotes, notes.status, notes.notes, notes.folder, noteRequest, notePath]);
  const createNote = (folder = "") =>
    void notes.create(undefined, folder).then(
      (path) => {
        setNotePath(path);
        setNaming(true);
        setGraphPrefs({ open: false });
      },
      () => undefined,
    );
  // The notes as a graph: their [[links]] and #tags, for the rendered note, the backlinks and the 3D view.
  const [noteQuery, setNoteQuery] = useState("");
  const [graphPrefs, setGraphPrefs] = useNotesGraphPrefs();
  const baseGraph = useMemo(() => buildGraph(notes.notes), [notes.notes]);
  const graphNote = graphSelection === "clear" ? null : notePath;
  const pinned = graphPrefs.open && graphNote && !baseGraph.nodes.some((node) => node.id === graphNote) ? graphNote : null;
  const graph = useMemo(() => pinned ? buildGraph(notes.notes, MAX_NODES, pinned) : baseGraph, [baseGraph, notes.notes, pinned]);
  const { create: makeNote, notes: noteList } = notes;
  /** A link followed: its note opens in the editor; one not written yet is made first. */
  const openLink = useCallback(
    (target: string) => {
      const show = (path: string) => {
        setNotePath(path);
        setGraphPrefs({ open: false });
      };
      const path = resolveLink(target, noteList);
      if (path) return show(path);
      const name = linkFileName(target);
      if (name) void makeNote(name).then(show, () => undefined);
    },
    [noteList, makeNote, setGraphPrefs],
  );
  const searchTag = useCallback((tag: string) => setNoteQuery(`#${tag}`), []);
  const onGraphNode = (node: GraphNode) => {
    if (node.kind === "tag") return setNoteQuery(node.label);
    if (node.kind === "missing") return openLink(node.label);
    setNotePath(node.id);
    setGraphPrefs({ open: false });
  };
  const answering = assistant.answering.includes(activeId);
  /** Others at work while this one is on screen. */
  const elsewhere = (agentChatOpen ? assistant.answering.filter((id) => !personalAnswering.includes(id)) : personalAnswering)
    .filter((id) => id !== activeId).length;
  const live = turn && !turn.done && turn.conversationId === activeId ? turn : null;
  const activeContact = agent ? contactsByName.get(agent) : undefined;
  const agentLabel = activeContact?.displayName ?? agent;
  /** The notes JARVIS read for the answer on its way, or for the latest one that read any: they fire in the graph. */
  const consulted = live?.sources.length ? live.sources : [...(active?.items ?? [])].reverse().find((item) => item.sources?.length)?.sources;
  const recalled = useMemo(() => {
    const folder = notes.folder?.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
    if (!folder || !consulted) return [];
    return consulted.flatMap((path) => {
      const plain = path.replace(/\\/g, "/").toLowerCase();
      if (!plain.startsWith(`${folder}/`)) return [];
      const inside = plain.slice(folder.length + 1);
      const note = noteList.find((item) => item.path.toLowerCase() === inside);
      return note ? [note.path] : [];
    });
  }, [consulted, notes.folder, noteList]);

  const conversationPane = (
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        {/* With the top bar off this is the window's handle too. */}
        <header data-tauri-drag-region className={`flex h-14 shrink-0 items-center gap-3 border-b px-4 ${agentChatOpen ? "border-white/10 bg-[#19191b]" : "border-hud-line/60 bg-hud-panel"}`}>
          {agentChatOpen && (
            <HeaderButton label="Todos os agentes" title="Voltar ao diretório de agentes" onClick={() => {
              setAgentChatId(null);
              setMobileProfile(false);
            }}>
              <ArrowLeft size={16} />
            </HeaderButton>
          )}
          {!agent && <CoreAvatar size={38} active={answering} />}
          <div data-tauri-drag-region className="min-w-0 flex-1">
            <h1 data-testid="chat-title" className="truncate text-[14px] font-semibold text-hud-light">
              {agentLabel ?? active?.title ?? "JARVIS"}
            </h1>
            <div data-testid="chat-who" className="flex min-w-0 items-center gap-1.5 text-[12px] text-hud-text/60">
              {agent ? <AgentInferenceBadge inference={activeContact?.inference} /> : <span>JARVIS</span>}
              <span className="truncate">
                {answering ? "respondendo…" : ""}
                {elsewhere > 0 ? ` ${elsewhere} ${elsewhere === 1 ? "outra conversa em andamento" : "outras conversas em andamento"}` : ""}
              </span>
            </div>
          </div>
          {agent && (
            <HeaderButton label="Abrir perfil do agente" title="Ver Soul e Memória do agente" onClick={() => {
              setProfileAgent(agent);
              setAgentChatId(activeId);
              setMobileProfile(true);
              setProfileCollapsed(false);
              onSection("agents");
            }}>
              <Fingerprint size={16} strokeWidth={1.7} />
            </HeaderButton>
          )}
          {agent && activeContact && activeContact.terminalAvailable !== false && (
            <HeaderButton
              label="Rodar no terminal"
              title="Rodar este agente no terminal do desktop, com todas as ferramentas dele"
              onClick={() => onRunAgent(agent, active?.items[active.items.length - 1]?.question ?? "")}
            >
              <SquareTerminal size={15} strokeWidth={1.7} />
            </HeaderButton>
          )}
          <HeaderButton
            label="Falar as respostas"
            title={speech.available ? "Falar as respostas" : "Falar as respostas (escolha e baixe uma voz nas Configurações)"}
            pressed={speak}
            disabled={!speech.available}
            onClick={() => {
              if (speak) speech.stop();
              onSpeak(!speak);
            }}
          >
            {speak && speech.available ? <Volume2 size={15} strokeWidth={1.7} /> : <VolumeX size={15} strokeWidth={1.7} />}
          </HeaderButton>
          <HeaderButton label="Voltar ao desktop" title="Voltar ao desktop (Ctrl+Shift+J)" onClick={onDesktop}>
            <Monitor size={15} strokeWidth={1.7} />
          </HeaderButton>
        </header>
        <ChatThread conversationId={activeId} items={active?.items ?? []} live={live} speech={speech} agent={agent} agentLabel={agentLabel} agentAvatar={activeContact?.avatar} avatarRevision={activeContact?.avatarImage}
          onFollowUp={(question) => composer.current?.draftQuestion(question)}
          canOpen={(path) => canOpen(path) || (!!agent && isLocalAgentFile(path))}
          onOpenFile={(path) => {
            if (canOpen(path)) onOpenFile(path);
            else if (agent && isLocalAgentFile(path)) {
              void revealAgentFile(path).catch((error: unknown) => setTold({ text: String(error), tone: "error" }));
            }
          }}
          onAnswerMenu={(at, entry) => setAnswerMenu({ ...at, ...entry })} />
        <p role="status" data-testid="chat-notice" data-tone={(told ?? notice)?.tone} className={`mx-auto h-5 w-full max-w-[820px] shrink-0 truncate px-6 text-[12px] ${(told ?? notice)?.tone === "error" ? "text-hud-alert" : "text-hud-text/55"}`}>
          {(told ?? notice)?.text ?? ""}
        </p>
        {answerMenu && <AnswerMenu at={answerMenu} question={answerMenu.question} answer={answerMenu.answer} notes={notes} onClose={() => setAnswerMenu(null)} onTold={setTold} />}
        <ChatComposer
          key={activeId}
          actionsRef={composer}
          answering={answering}
          phase={phase}
          canAttach={!!agent}
          onSend={(text, attachments) => assistant.ask(text, undefined, attachments)}
          onStop={assistant.cancel}
          onMicPress={assistant.press}
          onMicRelease={() => assistant.release()}
        />
      </div>
  );

  if (section === "agents") {
    const profileContact = profileAgent ? contactsByName.get(profileAgent) : undefined;
    const profileOpen = !!profileAgent && !profileCollapsed;
    return (
      <section data-testid="chat-view" aria-label="Modo chat" className="chat-skin agent-skin fixed inset-x-0 bottom-0 z-[21] flex flex-col bg-hud-void font-hud text-neutral-100" style={{ top }}>
        <header data-tauri-drag-region className="flex min-h-14 shrink-0 items-center border-b border-white/10 bg-[#1c1c1f] px-4">
          <ChatSectionTabs section={section} onSection={onSection} />
        </header>
        <section data-testid={agentChatOpen ? "agent-chat" : "agent-directory"} aria-label={agentChatOpen ? "Conversa do agente" : "Diretório de agentes"} className="flex min-h-0 flex-1 overflow-hidden">
          {agentChatOpen ? (
            <div className={`min-h-0 min-w-0 flex-1 flex-col ${profileOpen && mobileProfile ? "hidden md:flex" : "flex"}`}>
              {conversationPane}
            </div>
          ) : (
            <div className={`hud-scroll min-w-0 flex-1 overflow-y-auto ${profileOpen ? "hidden md:block" : ""}`}>
              <div className="mx-auto w-full max-w-4xl px-5 py-8 sm:px-10 sm:py-10">
                <div className="mb-5 flex items-center justify-between gap-4">
                  <h1 className="text-xl font-semibold sm:text-2xl">Todos os agentes</h1>
                  {canCreateAgent() && (
                    <button
                      type="button"
                      aria-label="Novo agente"
                      title="Novo agente"
                      disabled={contacts === null}
                      onClick={() => setCreatingAgent(true)}
                      className="grid size-11 shrink-0 cursor-pointer place-items-center rounded-full bg-[#0a84ff] text-[#061c32] outline-none hover:bg-[#4ba5ff] focus-visible:ring-2 focus-visible:ring-[#8ac5ff] focus-visible:ring-offset-2 focus-visible:ring-offset-[#19191b] disabled:opacity-50"
                    >
                      <MessageSquarePlus aria-hidden size={21} strokeWidth={1.9} />
                    </button>
                  )}
                </div>
                <AgentsList contacts={contacts} current={profileAgent} onPick={(name) => { setProfileAgent(name); setProfileCollapsed(false); }} onDelete={setDeletingAgent}
                  onOpen={(name) => {
                    setProfileAgent(name);
                    setAgentChatId(assistant.startWith(name));
                    setMobileProfile(false);
                  }}
                  onEdit={(name) => { setProfileAgent(name); setProfileCollapsed(false); setEditingAgent(name); }} />
              </div>
            </div>
          )}
          {profileAgent && (
            <AgentProfilePanel key={profileAgent} agent={profileAgent} contact={profileContact}
              className={profileCollapsed ? "hidden" : agentChatOpen && !mobileProfile ? "hidden md:flex" : "flex"}
              inChat={agentChatOpen}
              history={conversations.filter((item) => item.agent === profileAgent)}
              onPet={assistant.available && profileContact ? () => onPet(profileContact) : undefined}
              onClose={() => setProfileAgent(null)}
              onCollapse={() => setProfileCollapsed(true)}
              onChat={() => {
                setAgentChatId(assistant.startWith(profileAgent));
                setMobileProfile(false);
              }}
              onResume={(id) => {
                assistant.select(id);
                setAgentChatId(id);
                setMobileProfile(false);
              }}
              onEdit={(contact) => setContacts((current) => current?.map((item) => item.name === contact.name
                ? { ...contact, inference: item.inference } : item) ?? null)}
              editRequested={editingAgent === profileAgent}
              onEditRequested={(open) => setEditingAgent(open ? profileAgent : null)}
              onSettingsChange={reloadContacts}
            />
          )}
          {profileAgent && profileCollapsed && (
            <div className="flex w-11 shrink-0 justify-center border-l border-white/10 bg-[#19191b] pt-3">
              <button type="button" aria-label="Expandir perfil do agente" title="Expandir perfil do agente"
                aria-controls="agent-profile" aria-expanded="false" autoFocus
                onClick={() => { setProfileCollapsed(false); setMobileProfile(true); }}
                className="grid size-8 cursor-pointer place-items-center rounded-full text-neutral-400 hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-white">
                <PanelRightOpen aria-hidden size={17} />
              </button>
            </div>
          )}
        </section>
        {creatingAgent && (
          <AgentCreateDialog
            onClose={() => setCreatingAgent(false)}
            onSaved={(contact) => {
              setContacts((current) => [...(current ?? []).filter((item) => item.name !== contact.name), contact]
                .sort((left, right) => left.name.localeCompare(right.name)));
              setProfileAgent(contact.name);
              setProfileCollapsed(false);
              setCreatingAgent(false);
              reloadContacts();
            }}
          />
        )}
        {deletingAgent && (
          <AgentDeleteDialog contact={deletingAgent} onClose={() => setDeletingAgent(null)} onDeleted={(name) => {
            setContacts((current) => current?.filter((contact) => contact.name !== name) ?? null);
            if (profileAgent === name) setProfileAgent(null);
            if (editingAgent === name) setEditingAgent(null);
            if (agent === name) {
              if (answering) assistant.cancel();
              setAgentChatId(null);
            }
            setDeletingAgent(null);
          }} />
        )}
      </section>
    );
  }

  return (
    <section data-testid="chat-view" aria-label="Modo chat" className="chat-skin fixed inset-x-0 bottom-0 z-[21] flex bg-hud-void font-hud text-hud-text" style={{ top }}>
      <ChatSidebar
        conversations={personalChats}
        activeId={activeId}
        answering={personalAnswering}
        onSelect={assistant.select}
        onCreate={assistant.create}
        onRename={assistant.rename}
        onRemove={assistant.remove}
        section={section}
        onSection={onSection}
        collapsed={collapsed}
        onCollapsed={onCollapsed}
        notes={
          <NotesList
            notes={notes}
            path={graphPrefs.open ? graphNote : notePath}
            onOpen={(path) => {
              setNotePath(path);
              setGraphSelection(graphPrefs.open ? "focus" : "open-note");
              if (!graphPrefs.open) setNotePrefs((current) => ({ ...current, view: "write" }));
            }}
            onCreate={createNote}
            beforeMove={async (from) => { await beforeNoteMove.current?.(from); }}
            onMoved={(from, to) => {
              // The open note renamed or moved, or in a folder renamed, goes on from its new place; in a folder deleted, it is gone.
              if (notePath === from) return setNotePath(to);
              if (notePath === null || !notePath.startsWith(`${from}/`)) return;
              setNotePath(to === null ? null : to + notePath.slice(from.length));
            }}
            closed={notePrefs.closed}
            onClosed={(closed) => setNotePrefs((current) => ({ ...current, closed }))}
            query={noteQuery}
            onQuery={setNoteQuery}
            graph={graphPrefs.open}
            onGraph={(open) => {
              setGraphSelection("open-note");
              setGraphPrefs({ open });
            }}
          />
        }
      />
      {inNotes ? (
        <div className="flex min-w-0 flex-1 flex-col">
          <Suspense fallback={null}>
            {graphPrefs.open && notes.status === "ready" ? (
              <NotesGraph graph={graph} selected={graphNote} isolateSelection={graphSelection === "focus"} recalled={recalled} paused={paused} focused={focused}
                onNode={onGraphNode} onClearSelection={() => setGraphSelection("clear")} />
            ) : (
              <NotesPanel
                beforeMoveRef={beforeNoteMove}
                onClose={() => {
                  noteClosedByUser.current = true;
                  setNotePath(null);
                }}
                notes={notes}
                path={notePath}
                onPath={setNotePath}
                view={notePrefs.view}
                onView={(view) => setNotePrefs((current) => ({ ...current, view }))}
                naming={naming}
                onNamed={() => setNaming(false)}
                graph={graph}
                onLink={openLink}
                onTag={searchTag}
              />
            )}
          </Suspense>
          <button
            type="button"
            aria-label="Voltar ao desktop"
            title="Voltar ao desktop (Ctrl+Shift+J)"
            onClick={onDesktop}
            className="absolute right-3 bottom-3 grid size-8 cursor-pointer place-items-center rounded-lg border border-hud-line/40 bg-hud-panel text-hud-text/60 outline-none transition hover:text-hud-light focus-visible:ring-1 focus-visible:ring-hud-light/50"
          >
            <Monitor size={15} strokeWidth={1.7} />
          </button>
        </div>
      ) : (
        !agent && conversationPane
      )}
    </section>
  );
}

function HeaderButton({
  label,
  title,
  pressed,
  disabled,
  onClick,
  children,
}: {
  label: string;
  title: string;
  pressed?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={title}
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
      className={`grid size-9 shrink-0 cursor-pointer place-items-center rounded-full outline-none transition focus-visible:ring-1 focus-visible:ring-hud-light/50 disabled:cursor-not-allowed disabled:opacity-35 ${
        pressed ? "bg-hud-cyan/20 text-hud-cyan" : "text-hud-text/55 hover:bg-hud-light/8 hover:text-hud-light"
      }`}
    >
      {children}
    </button>
  );
}
