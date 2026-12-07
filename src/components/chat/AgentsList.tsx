import { Pencil, Trash2 } from "lucide-react";
import type { AgentContact } from "../../lib/agentContacts";
import { AgentAvatar } from "./AgentAvatar";
import { AgentInferenceBadge } from "./AgentInferenceBadge";

/** The contacts in the directory. Selecting a row shows the agent's profile. */
interface Props {
  contacts: AgentContact[] | null;
  current: string | null;
  onPick: (agent: string) => void;
  onOpen: (agent: string) => void;
  onEdit: (agent: string) => void;
  onDelete: (contact: AgentContact) => void;
}

export function AgentsList({ contacts, current, onPick, onOpen, onEdit, onDelete }: Props) {
  const action = "grid size-9 shrink-0 cursor-pointer place-items-center rounded-full text-neutral-400 outline-none hover:bg-white/10 focus-visible:ring-1 focus-visible:ring-white";
  return (
    <ul data-testid="agents-list" className="space-y-2">
      {contacts?.map((contact) => (
          <li key={contact.name} data-testid="agent-contact"
            className="flex items-center gap-1 rounded-xl border border-white/8 bg-[#1c1c1f] pr-3 hover:bg-[#26272a] has-[button[aria-current=true]]:border-[#0a84ff]/40 has-[button[aria-current=true]]:bg-chat-active">
            <button
              type="button"
              onClick={() => onPick(contact.name)}
              onDoubleClick={() => onOpen(contact.name)}
              aria-current={contact.name === current ? "true" : undefined}
              className="flex min-w-0 flex-1 cursor-pointer items-center gap-4 rounded-xl px-4 py-3 text-left outline-none focus-visible:ring-1 focus-visible:ring-[#65b4ff]"
            >
              <AgentAvatar name={contact.name} variant={contact.avatar} revision={contact.avatarImage} size={46} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[14px] font-semibold text-neutral-100">{contact.displayName ?? contact.name}</span>
                <span className="mt-0.5 block truncate text-[13px] text-neutral-400">{contact.description || "Sem descrição"}</span>
                <span className="mt-1.5 flex">
                  <AgentInferenceBadge inference={contact.inference} />
                </span>
              </span>
            </button>
            <button type="button" aria-label={`Editar ${contact.displayName ?? contact.name}`} title="Editar agente" onClick={() => onEdit(contact.name)} className={`${action} hover:text-[#65b4ff]`}>
              <Pencil aria-hidden size={16} />
            </button>
            <button type="button" aria-label={`Excluir ${contact.displayName ?? contact.name}`} title="Excluir agente" onClick={() => onDelete(contact)} className={`${action} hover:text-rose-300`}>
              <Trash2 aria-hidden size={16} />
            </button>
          </li>
      ))}
      {contacts === null && <li className="px-3 py-6 text-center text-[12px] text-hud-text/40">Carregando agentes…</li>}
      {contacts?.length === 0 && <li className="px-3 py-6 text-center text-[12px] leading-relaxed text-hud-text/40">Nenhum agente ainda.</li>}
    </ul>
  );
}
