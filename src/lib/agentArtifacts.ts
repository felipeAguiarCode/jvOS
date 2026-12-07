import { invoke, isTauri } from "@tauri-apps/api/core";
import { open, save } from "@tauri-apps/plugin-dialog";
import { baseName } from "./files";

export const MAX_AGENT_ATTACHMENTS = 8;
export const isAgentImage = (path: string) => /\.(?:png|jpe?g|webp|gif)$/i.test(path);

function fake() {
  const assistant = import.meta.env.DEV && window.__JARVIS_ASSISTANT__;
  return typeof assistant === "object" ? assistant : null;
}

export async function pickAgentAttachments(): Promise<string[]> {
  if (!isTauri()) return fake()?.attachmentPaths ?? [];
  return await open({ multiple: true, directory: false, title: "Anexar arquivos à mensagem" }) ?? [];
}

export async function previewAgentArtifact(path: string): Promise<string | null> {
  if (isTauri()) return invoke("agent_artifact_preview", { path });
  return fake()?.attachmentPreviews?.[path] ?? null;
}

export async function downloadAgentArtifact(path: string): Promise<boolean> {
  if (isTauri()) {
    const destination = await save({ defaultPath: baseName(path), title: "Salvar arquivo do agente" });
    if (!destination) return false;
    await invoke("agent_artifact_save", { path, destination });
    return true;
  }
  const data = fake()?.attachmentPreviews?.[path];
  const result = fake()?.files?.find((file) => file.path === path);
  if (!data && !result) return false;
  const link = document.createElement("a");
  const objectUrl = data ? undefined : URL.createObjectURL(new Blob([result?.content ?? ""], { type: "application/octet-stream" }));
  link.href = data ?? objectUrl!;
  link.download = baseName(path);
  link.click();
  if (objectUrl) window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
  return true;
}
