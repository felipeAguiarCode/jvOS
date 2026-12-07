import { useEffect, useRef, useState, type FormEvent } from "react";
import { Ellipsis, ImagePlus, Link2 } from "lucide-react";
import { avatarData, avatarGif } from "../../lib/agentAvatar";
import { agentIdSeed, createAgent, editAgent, type AgentContact, type AgentProfile } from "../../lib/agentContacts";
import { agentTemplates, baseAgentDocuments } from "../../lib/agentTemplates";
import { AgentAvatar } from "./AgentAvatar";
import { AgentDocumentCards, type AgentDocumentField } from "./AgentDocumentCards";
import { AgentDocumentEditor } from "./AgentDocumentEditor";

const inputClass = "w-full rounded-xl border border-white/10 bg-[#19191b] px-3 py-2.5 text-sm text-white outline-none placeholder:text-neutral-500 focus-visible:border-[#65b4ff]";

async function verifyAvatar(source: string) {
  const preview = new Image();
  preview.src = source;
  await preview.decode().catch(() => { throw new Error("Não consegui abrir essa imagem."); });
  return source;
}

interface Props {
  onClose: () => void;
  onSaved: (contact: AgentContact, profile: AgentProfile) => void;
  existing?: { contact: AgentContact; profile: AgentProfile };
}

export function AgentCreateDialog({ onClose, onSaved, existing }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [name, setName] = useState(existing?.profile.displayName ?? "");
  const [avatar, setAvatar] = useState(existing?.contact.avatar ?? 0);
  const [image, setImage] = useState<string>();
  const [avatarOptions, setAvatarOptions] = useState(false);
  const [gifLink, setGifLink] = useState("");
  const loadedGif = useRef("");
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [avatarError, setAvatarError] = useState("");
  const customAvatar = image === undefined ? !!existing?.contact.avatarImage : !!image;
  const [stage, setStage] = useState<"start" | "templates" | "form">(existing ? "form" : "start");
  const [description, setDescription] = useState(existing?.contact.description ?? "");
  const [documents, setDocuments] = useState({
    soul: existing?.profile.soul ?? baseAgentDocuments.soul,
    memory: existing?.profile.memory ?? baseAgentDocuments.memory,
  });
  const [editing, setEditing] = useState<{ field: AgentDocumentField; text: string }>();
  const seed = existing?.contact.name ?? agentIdSeed(name);

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || avatarBusy) return;
    const data = new FormData(event.currentTarget);
    const field = (name: string) => String(data.get(name) ?? "");
    const displayName = field("displayName").trim();
    if (!displayName || (!existing && !documents.soul.trim())) {
      setError("Preencha o nome e as instruções em Soul.");
      return;
    }
    setError("");
    setSaving(true);
    try {
      const link = gifLink.trim();
      const avatarImage = link && link !== loadedGif.current ? await verifyAvatar(await avatarGif(link)) : image;
      const profile = { ...documents, displayName, description: field("description"), avatar, avatarImage };
      const contact = existing ? await editAgent(existing.contact.name, profile) : await createAgent(profile);
      onSaved(contact, { ...documents, displayName });
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
      setSaving(false);
    }
  }

  async function loadAvatar(source: () => Promise<string>, link = "") {
    if (avatarBusy) return;
    setAvatarBusy(true);
    setAvatarError("");
    try {
      setImage(await verifyAvatar(await source()));
      loadedGif.current = link;
    } catch (failure) {
      setAvatarError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setAvatarBusy(false);
    }
  }

  function begin(template?: (typeof agentTemplates)[number]) {
    setName(template?.name ?? "");
    setDescription(template?.description ?? "");
    setAvatar(0);
    setDocuments({ ...baseAgentDocuments, soul: template?.soul ?? baseAgentDocuments.soul });
    setStage("form");
  }

  return (
    <dialog
      ref={dialog}
      aria-labelledby="agent-create-title"
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (!saving) onClose();
      }}
      className="fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-lg overflow-y-auto rounded-2xl border border-white/10 bg-[#252527] p-5 font-hud text-neutral-100 shadow-2xl backdrop:bg-black/60 sm:p-6"
    >
      <h2 id="agent-create-title" className="mb-5 text-lg font-semibold">{existing ? "Editar agente" : "Novo agente"}</h2>
      {stage === "start" && (
        <div className="space-y-2">
          <button type="button" autoFocus onClick={() => setStage("templates")}
            className="block w-full cursor-pointer rounded-xl bg-white/7 px-4 py-3 text-left text-sm font-semibold hover:bg-white/12 focus-visible:ring-2 focus-visible:ring-[#65b4ff]">
            Usar um modelo
          </button>
          <button type="button" onClick={() => begin()}
            className="block w-full cursor-pointer rounded-xl bg-white/7 px-4 py-3 text-left text-sm font-semibold hover:bg-white/12 focus-visible:ring-2 focus-visible:ring-[#65b4ff]">
            Criar do zero
          </button>
          <button type="button" onClick={onClose} className="cursor-pointer rounded-full px-4 py-2 text-sm hover:bg-white/10">Cancelar</button>
        </div>
      )}
      {stage === "templates" && (
        <div className="space-y-2" aria-label="Modelos de agente">
          {agentTemplates.map((template, index) => (
            <button key={template.name} type="button" autoFocus={index === 0} onClick={() => begin(template)}
              className="block w-full cursor-pointer rounded-xl bg-white/7 px-4 py-3 text-left hover:bg-white/12 focus-visible:ring-2 focus-visible:ring-[#65b4ff]">
              <span className="block text-sm font-semibold">{template.name}</span>
              <span className="block text-xs text-neutral-300">{template.description}</span>
            </button>
          ))}
          <button type="button" onClick={() => setStage("start")} className="cursor-pointer rounded-full px-4 py-2 text-sm hover:bg-white/10">Voltar</button>
        </div>
      )}
      {stage === "form" && (
      <form onSubmit={submit} aria-busy={saving} className="space-y-4">
        <fieldset disabled={saving} className="min-w-0 space-y-4">
          <label className="block space-y-1.5 text-sm">
            <span>Nome do agente</span>
            <input name="displayName" required maxLength={80} autoFocus value={name} onChange={(event) => setName(event.target.value)} className={inputClass} />
          </label>
          <label className="block space-y-1.5 text-sm">
            <span>Descrição <span className="text-neutral-400">(opcional)</span></span>
            <input name="description" maxLength={240} defaultValue={description} className={inputClass} />
          </label>
          <div role="group" aria-label="Avatar Pixelbot" className="flex flex-wrap gap-2">
            {[0, 1, 2, 3, 4, 5].map((variant) => (
              <button key={variant} type="button" aria-label={`Pixelbot ${variant + 1}`} aria-pressed={!customAvatar && variant === avatar} disabled={avatarBusy}
                className="cursor-pointer rounded-full p-1 outline-none aria-pressed:ring-2 aria-pressed:ring-[#0a84ff] focus-visible:ring-2 focus-visible:ring-white"
                onClick={() => { setAvatar(variant); setImage(""); setGifLink(""); loadedGif.current = ""; setAvatarError(""); }}>
                <AgentAvatar name={seed} variant={variant} size={38} />
              </button>
            ))}
            {customAvatar && (
              <span aria-label="Avatar personalizado selecionado" className="rounded-full p-1 ring-2 ring-[#0a84ff]">
                <AgentAvatar name={seed} revision={image === undefined ? existing?.contact.avatarImage : undefined} image={image} size={38} />
              </span>
            )}
            <button type="button" aria-label="Mais opções de avatar" title="Mais opções de avatar" aria-expanded={avatarOptions}
              onClick={() => setAvatarOptions((open) => !open)}
              className="grid size-[46px] cursor-pointer place-items-center rounded-full bg-white/10 text-neutral-200 hover:bg-white/16 focus-visible:ring-2 focus-visible:ring-white">
              <Ellipsis size={22} aria-hidden />
            </button>
          </div>
          {avatarOptions && (
            <div aria-label="Avatar personalizado" className="space-y-3 rounded-xl bg-[#19191b] p-3">
              <label className="flex w-fit cursor-pointer items-center gap-2 rounded-full bg-white/10 px-3 py-2 text-sm hover:bg-white/16 focus-within:ring-2 focus-within:ring-[#65b4ff]">
                <ImagePlus size={16} aria-hidden /> Escolher foto
                <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" className="sr-only" disabled={avatarBusy}
                  onChange={(event) => {
                    const file = event.currentTarget.files?.[0];
                    event.currentTarget.value = "";
                    if (file) {
                      setGifLink("");
                      void loadAvatar(() => avatarData(file));
                    }
                  }} />
              </label>
              <label className="block space-y-1 text-sm">
                <span>Link direto do GIF</span>
                <input type="text" inputMode="url" autoComplete="off" className={inputClass} placeholder="https://…"
                  disabled={avatarBusy} value={gifLink} onChange={(event) => setGifLink(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                      event.preventDefault();
                      if (gifLink.trim()) void loadAvatar(() => avatarGif(gifLink), gifLink.trim());
                    }
                  }} />
              </label>
              <button type="button" disabled={!gifLink.trim() || avatarBusy} onClick={() => void loadAvatar(() => avatarGif(gifLink), gifLink.trim())}
                className="flex cursor-pointer items-center gap-2 rounded-full bg-white/10 px-3 py-2 text-sm hover:bg-white/16 disabled:opacity-50">
                <Link2 size={16} aria-hidden /> Carregar GIF
              </button>
            </div>
          )}
          {avatarBusy && <p role="status" className="text-sm text-neutral-300">Carregando avatar…</p>}
          {avatarError && <p role="alert" className="text-sm text-red-300">{avatarError}</p>}
          <AgentDocumentCards compact onEdit={(field) => setEditing({ field, text: documents[field] })} />
        </fieldset>
        {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" disabled={saving} onClick={onClose} className="cursor-pointer rounded-full px-4 py-2 text-sm hover:bg-white/10 disabled:opacity-50">Cancelar</button>
          <button type="submit" disabled={saving || avatarBusy} className="cursor-pointer rounded-full bg-[#0a84ff] px-4 py-2 text-sm font-semibold text-[#061c32] hover:bg-[#4ba5ff] disabled:opacity-50">
            {saving ? "Salvando…" : existing ? "Salvar" : "Criar agente"}
          </button>
        </div>
      </form>
      )}
      {editing && (
        <AgentDocumentEditor file={`${editing.field}.md`} text={editing.text} error="" saving={false} saveLabel="Aplicar"
          onChange={(text) => setEditing({ ...editing, text })}
          onCancel={() => setEditing(undefined)}
          onSave={() => {
            setDocuments((current) => ({ ...current, [editing.field]: editing.text }));
            setEditing(undefined);
            setError("");
          }} />
      )}
    </dialog>
  );
}
