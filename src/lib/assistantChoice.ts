import { invoke, isTauri } from "@tauri-apps/api/core";
import { readJson, writeJson } from "./storage";

export type Provider = "claude" | "codex";
export type AssistantChoice = { provider: "claude" } | { provider: "codex"; model: string };
export interface CodexStatus {
  signedIn: boolean;
  models: { id: string; label: string; recommended: boolean; reasoningEfforts?: string[]; defaultReasoning?: string | null }[];
  loginError?: string;
}

declare global {
  interface Window {
    __JARVIS_CODEX__?: { status: CodexStatus; error?: string };
  }
}

const key = "jarvis.assistantChoice";
export const needsAssistantChoice = () => isTauri() || (import.meta.env.DEV && !!window.__JARVIS_CODEX__);
export const readAssistantChoice = () => readJson<AssistantChoice>(key, (raw) => {
  if (!raw || typeof raw !== "object" || !("provider" in raw)) return null;
  if (raw.provider === "claude") return { provider: "claude" };
  if (raw.provider === "codex" && "model" in raw && typeof raw.model === "string") return { provider: "codex", model: raw.model };
  return null;
});

export async function chooseAssistant(choice: AssistantChoice) {
  if (isTauri()) await invoke("assistant_choose", { choice });
  writeJson(key, choice);
}

export async function codexStatus(): Promise<CodexStatus> {
  if (isTauri()) return invoke("codex_status");
  const fake = import.meta.env.DEV && window.__JARVIS_CODEX__;
  if (!fake || fake.error) throw new Error(fake ? fake.error : "Codex disponível no app desktop.");
  return fake.status;
}

export async function codexLogin() {
  if (isTauri()) await invoke("codex_login");
}

export async function codexCancelLogin() {
  if (isTauri()) await invoke("codex_cancel_login");
}
