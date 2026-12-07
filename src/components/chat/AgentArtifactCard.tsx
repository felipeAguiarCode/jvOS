import { useEffect, useState } from "react";
import { Download, FileText, Image } from "lucide-react";
import { downloadAgentArtifact, isAgentImage, previewAgentArtifact } from "../../lib/agentArtifacts";
import { baseName } from "../../lib/files";

export function AgentArtifactCard({ path, onOpen, attachment = false }: { path: string; onOpen?: () => void; attachment?: boolean }) {
  const name = baseName(path);
  const image = isAgentImage(path);
  const [preview, setPreview] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const Icon = image ? Image : FileText;

  useEffect(() => {
    if (!image) return;
    let active = true;
    void previewAgentArtifact(path).then((url) => { if (active) setPreview(url); }, () => undefined);
    return () => { active = false; };
  }, [path, image]);

  async function download() {
    setSaving(true);
    setError("");
    try {
      await downloadAgentArtifact(path);
    } catch (failure) {
      setError(String(failure));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div data-testid={attachment ? "chat-attachment" : "chat-file"} className="mt-2 max-w-xl overflow-hidden rounded-xl bg-hud-void/50">
      {preview && (
        <img src={preview} alt={name} decoding="async" loading="lazy"
          className="block max-h-80 w-full object-contain" onError={() => setPreview(null)} />
      )}
      <div className="flex flex-wrap items-center gap-2 px-2.5 py-2 text-[13px]">
        <Icon aria-hidden size={16} className="shrink-0 text-hud-cyan" />
        <span className="min-w-0 flex-1 truncate font-medium text-hud-light" title={path}>{name}</span>
        {onOpen && (
          <button type="button" aria-label={`Abrir ${name}`} onClick={onOpen}
            className="cursor-pointer rounded-md px-2 py-1 text-hud-cyan hover:bg-hud-light/8">Abrir</button>
        )}
        {!attachment && (
          <button type="button" aria-label={`Baixar ${name}`} disabled={saving} onClick={() => void download()}
            className="inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-hud-cyan hover:bg-hud-light/8 disabled:opacity-50">
            <Download aria-hidden size={14} /> {saving ? "Salvando…" : "Baixar"}
          </button>
        )}
      </div>
      {error && <p role="alert" className="px-2.5 pb-2 text-xs text-hud-alert">{error}</p>}
    </div>
  );
}
