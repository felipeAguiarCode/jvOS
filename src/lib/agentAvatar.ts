import { invoke, isTauri } from "@tauri-apps/api/core";
import { readJson, writeJson } from "./storage";

const MAX_BYTES = 6 * 1024 * 1024;
const MAX_GIF_INPUT = 16 * 1024 * 1024;
const FORMATS = /^(image\/(png|jpeg|webp|gif))$/;
const key = (name: string) => `jarvis.fakeAgentAvatar.${name}`;

export async function avatarData(file: Blob): Promise<string> {
  if (!FORMATS.test(file.type)) return Promise.reject(new Error("Use uma imagem JPEG, PNG, WebP ou GIF."));
  const compact = isTauri() && file.type === "image/gif";
  if (!file.size || file.size > (compact ? MAX_GIF_INPUT : MAX_BYTES)) {
    throw new Error(compact ? "O arquivo GIF pode ter até 16 MB." : "O avatar deve ter até 6 MB.");
  }
  const data = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Não consegui ler a imagem."));
    reader.readAsDataURL(file);
  });
  return compact ? invoke("agent_avatar_compact", { data }) : data;
}

export async function avatarGif(link: string): Promise<string> {
  const url = URL.parse(link.trim());
  if (url?.protocol !== "https:" || url.username || url.password) throw new Error("Informe um link HTTPS direto para o GIF.");
  if (isTauri()) return invoke("agent_avatar_gif", { url: url.href });
  const response = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error("Não consegui carregar o GIF desse link.");
  const file = await response.blob();
  if (file.type !== "image/gif") throw new Error("O link precisa apontar diretamente para um GIF.");
  return avatarData(file);
}

export async function readAgentAvatar(name: string, revision: string): Promise<string | undefined> {
  if (isTauri()) return invoke("agent_avatar_read", { name, revision });
  return readJson(key(name), (raw) => {
    if (!raw || typeof raw !== "object") return null;
    const saved = raw as { revision?: string; image?: string };
    return saved.revision === revision && typeof saved.image === "string" ? saved.image : null;
  }) ?? undefined;
}

export async function writeFakeAvatar(name: string, image: string | undefined, saved?: string): Promise<string | undefined> {
  if (image === undefined) return saved;
  if (!image) {
    localStorage.removeItem(key(name));
    return undefined;
  }
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(image));
  const revision = [...new Uint8Array(hash)].map((value) => value.toString(16).padStart(2, "0")).join("");
  if (!writeJson(key(name), { revision, image })) throw new Error("Não consegui salvar o avatar.");
  return revision;
}
