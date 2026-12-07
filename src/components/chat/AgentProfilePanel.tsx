import { useEffect, useState } from "react";
import { Bot, MessageCircle, PanelRightClose, Pencil, Settings, ShieldCheck, Sparkles, X } from "lucide-react";
import { loadAgentProfile, saveAgentProfile, type AgentContact, type AgentProfile } from "../../lib/agentContacts";
import type { Conversation } from "../../lib/assistant";
import { conversationPreview } from "../../lib/chatMode";
import { AgentAvatar } from "./AgentAvatar";
import { AgentCreateDialog } from "./AgentCreateDialog";
import { AgentDocumentCards, type AgentDocumentField } from "./AgentDocumentCards";
import { AgentDocumentEditor } from "./AgentDocumentEditor";
import { AgentModelPanel } from "./AgentModelPanel";
import { AgentToolsPanel } from "./AgentToolsPanel";

interface Props {
  agent: string;
  contact?: AgentContact;
  onClose: () => void;
  onCollapse: () => void;
  onChat: () => void;
  onPet?: () => void;
  onEdit: (contact: AgentContact) => void;
  editRequested: boolean;
  onEditRequested: (open: boolean) => void;
  onSettingsChange: () => void;
  history: Conversation[];
  onResume: (id: string) => void;
  inChat?: boolean;
  className?: string;
}

const tabs = [
  { id: "settings", label: "Configurações", icon: Settings },
  { id: "access", label: "Acesso", icon: ShieldCheck },
  { id: "identity", label: "Identidade", icon: Bot },
] as const;

export function AgentProfilePanel({ agent, contact, onClose, onCollapse, onChat, onPet, onEdit, editRequested, onEditRequested, onSettingsChange, history, onResume, inChat, className = "" }: Props) {
  const [profile, setProfile] = useState<AgentProfile>();
  const [editing, setEditing] = useState<{ field: AgentDocumentField; text: string }>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const [attempt, retry] = useState(0);
  const [tab, setTab] = useState<(typeof tabs)[number]["id"]>("identity");
  const [accessTab, setAccessTab] = useState<"overview" | "tools">("overview");

  useEffect(() => {
    let disposed = false;
    void loadAgentProfile(agent).then(
      (found) => { if (!disposed) setProfile(found); },
      (cause) => { if (!disposed) setError(String(cause)); },
    );
    return () => { disposed = true; };
  }, [agent, attempt]);

  function edit(field: AgentDocumentField) {
    if (!profile || editing) return;
    setError("");
    setSaved("");
    setEditing({ field, text: profile[field] });
  }

  async function save() {
    if (!editing || !profile || saving) return;
    setSaving(true);
    setError("");
    try {
      const value = await saveAgentProfile(agent, editing.field, editing.text);
      setProfile({ ...profile, [editing.field]: value });
      setSaved(`${editing.field}.md salvo.`);
      setEditing(undefined);
    } catch (cause) {
      setError(String(cause));
    } finally {
      setSaving(false);
    }
  }

  function cancelEdit() {
    setEditing(undefined);
    setError("");
  }

  const document = editing;
  const tabIndex = tabs.findIndex(({ id }) => id === tab);
  const toolButton = "cursor-pointer rounded-full bg-white/10 px-3 py-2 text-[13px] hover:bg-white/16 focus-visible:outline-2 focus-visible:outline-white disabled:cursor-default disabled:opacity-40";

  return (
    <aside id="agent-profile" aria-label="Perfil do agente" data-testid="agent-profile" className={`hud-scroll w-full flex-col overflow-y-auto bg-[#19191b] text-neutral-100 md:w-[clamp(19rem,29vw,23.5rem)] md:shrink-0 md:border-l md:border-white/10 ${className}`}>
      <div className="flex justify-end gap-1 px-3 pt-3">
        <button type="button" onClick={onCollapse} aria-label="Recolher perfil do agente" title="Recolher perfil do agente"
          aria-controls="agent-profile" aria-expanded="true" disabled={saving || !!editing || editRequested}
          className="grid size-8 cursor-pointer place-items-center rounded-full text-neutral-400 hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-white disabled:opacity-40">
          <PanelRightClose aria-hidden size={17} />
        </button>
        <button type="button" onClick={onClose} aria-label="Fechar perfil" disabled={saving}
          className="grid size-8 cursor-pointer place-items-center rounded-full text-neutral-400 hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-white disabled:opacity-40">
          <X size={17} />
        </button>
      </div>
      <div className="flex flex-col items-center px-4 pt-3 pb-8 text-center">
        <div className="relative">
          <AgentAvatar name={agent} variant={contact?.avatar} revision={contact?.avatarImage} size={124} />
          <button type="button" aria-label="Editar agente" title="Editar agente" onClick={() => { setSaved(""); onEditRequested(true); }} disabled={!!editing || !profile || !contact}
            className="absolute right-0 bottom-0 grid size-9 cursor-pointer place-items-center rounded-full border-2 border-[#19191b] bg-[#353539] text-neutral-100 hover:bg-[#47474d] focus-visible:outline-2 focus-visible:outline-white disabled:cursor-default disabled:opacity-50">
            <Pencil aria-hidden size={15} strokeWidth={1.75} />
          </button>
        </div>
        <h2 className="mt-3 max-w-full break-words text-[22px] font-semibold">{profile?.displayName ?? contact?.displayName ?? agent}</h2>
        {profile && profile.displayName !== agent && <p className="mt-0.5 font-mono text-xs text-neutral-400">{agent}</p>}
        {contact?.description && <p className="mt-1 max-w-full break-words text-[13px] leading-snug text-neutral-400">{contact.description}</p>}
        {onPet && (
          <button type="button" onClick={onPet} disabled={!!editing || editRequested || !contact}
            className="mt-4 inline-flex cursor-pointer items-center gap-2 rounded-full bg-[#0a84ff]/16 px-4 py-2 text-[13px] font-medium text-[#8cc5ff] hover:bg-[#0a84ff]/25 focus-visible:outline-2 focus-visible:outline-[#8cc5ff] disabled:opacity-40">
            <Sparkles size={15} aria-hidden /> Ativar modo pet
          </button>
        )}
      </div>
      <div className="space-y-4 px-4 pb-5">
        <div role="group" aria-label="Seções do perfil" className="relative isolate grid grid-cols-3 gap-1 rounded-full bg-white/6 p-1">
          <span
            aria-hidden
            data-testid="agent-profile-selection"
            className="pointer-events-none absolute inset-y-1 left-1 w-[calc((100%-1rem)/3)] rounded-full bg-white/14 transition-transform duration-300 ease-out motion-reduce:transition-none"
            style={{ transform: `translateX(calc(${tabIndex * 100}% + ${tabIndex * 0.25}rem))` }}
          />
          {tabs.map(({ id, label, icon: Icon }) => (
            <button key={id} type="button" aria-label={label} title={label} aria-pressed={tab === id} disabled={!!editing}
              onClick={() => setTab(id)}
              className="relative grid h-8 cursor-pointer place-items-center rounded-full text-neutral-400 hover:bg-white/7 hover:text-neutral-100 aria-pressed:text-white focus-visible:outline-2 focus-visible:outline-white disabled:cursor-default">
              <Icon size={15} />
            </button>
          ))}
        </div>
        {tab === "settings" && (
          <div className="space-y-2">
            <AgentModelPanel agent={agent} onChange={onSettingsChange} />
            <details className="space-y-2 rounded-xl bg-white/6 p-3">
              <summary className="cursor-pointer text-sm font-medium">Histórico de conversas</summary>
              {history.length === 0 && <p className="text-sm text-neutral-400">Nenhuma conversa com este agente.</p>}
              {history.map((item) => (
                <button type="button" key={item.id} onClick={() => onResume(item.id)}
                  className="block w-full cursor-pointer rounded-xl bg-white/6 px-3 py-2 text-left hover:bg-white/12 focus-visible:outline-2 focus-visible:outline-white">
                  <span className="block truncate text-sm">{item.title}</span>
                  {item.items.length > 0 && <span className="block truncate text-xs text-neutral-400">{conversationPreview(item)}</span>}
                </button>
              ))}
            </details>
          </div>
        )}
        {tab === "access" && (
          <div className="space-y-3">
            <div role="tablist" aria-label="Acesso ao computador" className="grid grid-cols-2 gap-1 rounded-lg bg-white/6 p-1">
              <button type="button" role="tab" aria-selected={accessTab === "overview"} onClick={() => setAccessTab("overview")} className="rounded-md px-2 py-1.5 text-sm aria-selected:bg-white/12">Visão geral</button>
              <button type="button" role="tab" aria-selected={accessTab === "tools"} onClick={() => setAccessTab("tools")} className="rounded-md px-2 py-1.5 text-sm aria-selected:bg-white/12">Ferramentas</button>
            </div>
            {accessTab === "tools" ? (
              <AgentToolsPanel agent={agent} onChange={onSettingsChange} />
            ) : (
              <div className="space-y-2 rounded-[20px] bg-[#262629] p-4">
                <h3 className="text-sm font-medium">Acesso ao computador</h3>
                <p className="text-sm leading-relaxed text-neutral-300">Com acesso completo, o agente pode acessar arquivos locais, executar comandos e abrir o navegador. Use Ferramentas para ajustar o que ele pode usar.</p>
              </div>
            )}
          </div>
        )}
        {tab === "identity" && !profile && !error && <p role="status" className="text-sm text-hud-text/65">Carregando perfil…</p>}
        {tab === "identity" && profile && (
          <AgentDocumentCards onEdit={edit} disabled={!!editing} />
        )}
        {!inChat && <button type="button" onClick={onChat} disabled={!!editing || !profile} className={`flex w-full items-center justify-center gap-2 ${toolButton}`}>
          <MessageCircle size={15} /> Conversar
        </button>}
        {document && (
          <AgentDocumentEditor file={`${document.field}.md`} text={document.text} saving={saving} error={error}
            onChange={(text) => setEditing({ ...document, text })}
            onCancel={cancelEdit}
            onSave={() => void save()} />
        )}
        {editRequested && contact && profile && (
          <AgentCreateDialog existing={{ contact, profile }} onClose={() => onEditRequested(false)}
            onSaved={(updated, values) => {
              setProfile({ ...values, displayName: updated.displayName ?? values.displayName });
              onEdit(updated);
              setSaved("Perfil salvo.");
              onEditRequested(false);
            }} />
        )}
        {error && !document && (
          <div className="space-y-2">
            <p role="alert" className="text-sm text-hud-alert">{error}</p>
            {!profile && <button type="button" className={toolButton} onClick={() => { setError(""); retry((count) => count + 1); }}>Tentar novamente</button>}
          </div>
        )}
        {saved && <p role="status" className="text-sm text-hud-text/65">{saved}</p>}
      </div>
    </aside>
  );
}
