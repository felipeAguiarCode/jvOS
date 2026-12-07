import { useEffect, useRef, useState } from "react";
import { deleteAgent, type AgentContact } from "../../lib/agentContacts";

export function AgentDeleteDialog({ contact, onClose, onDeleted }: {
  contact: AgentContact;
  onClose: () => void;
  onDeleted: (name: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  async function remove() {
    if (saving) return;
    setError("");
    setSaving(true);
    try {
      await deleteAgent(contact.name);
      onDeleted(contact.name);
    } catch (failure) {
      setError(String(failure));
      setSaving(false);
    }
  }

  return (
    <dialog ref={dialog} aria-labelledby="agent-delete-title" onCancel={(event) => {
      event.preventDefault();
      if (!saving) onClose();
    }} className="fixed inset-0 m-auto w-[calc(100%-2rem)] max-w-sm rounded-2xl border border-white/10 bg-[#252527] p-5 font-hud text-neutral-100 shadow-2xl backdrop:bg-black/65">
      <h2 id="agent-delete-title" className="break-words text-lg font-semibold">Excluir {contact.displayName ?? contact.name}?</h2>
      <p className="mt-2 text-sm text-neutral-300">O agente sairá do diretório e os arquivos do perfil serão arquivados.</p>
      {error && <p role="alert" className="mt-2 text-sm text-red-300">{error}</p>}
      <div className="mt-5 flex justify-end gap-2">
        <button type="button" autoFocus disabled={saving} onClick={onClose} className="cursor-pointer rounded-full bg-white/8 px-4 py-2 text-sm hover:bg-white/15 disabled:opacity-50">Cancelar</button>
        <button type="button" disabled={saving} onClick={() => void remove()} className="cursor-pointer rounded-full bg-rose-500 px-4 py-2 text-sm font-semibold text-rose-950 hover:bg-rose-400 disabled:opacity-50">
          {saving ? "Excluindo…" : "Excluir agente"}
        </button>
      </div>
    </dialog>
  );
}
