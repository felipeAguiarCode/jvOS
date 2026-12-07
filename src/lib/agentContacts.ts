import { invoke, isTauri } from "@tauri-apps/api/core";
import { writeFakeAvatar } from "./agentAvatar";
import { codexStatus, readAssistantChoice } from "./assistantChoice";
import { normalize } from "./search";
import { readJson, writeJson } from "./storage";

/** Agentes como contatos (feature agent-contacts). What it does and why: .specs/features/agent-contacts/spec.md. */

/** An agent the user can talk to in the chat. Mirrors `Contact` in src-tauri/src/agents.rs. */
export interface AgentContact {
  name: string;
  description: string;
  displayName?: string;
  terminalAvailable?: boolean;
  avatar?: number;
  avatarImage?: string;
  inference?: { model: string; reasoning: string | null };
}

export interface AgentProfile {
  displayName: string;
  soul: string;
  memory: string;
}

export type AgentProfileField = "name" | "soul" | "memory";
export const AGENT_DOCUMENT_LIMIT = 6_000;
/** avatarImage is an image data URL, empty to go back to Pixelbot, or omitted to keep the saved image. */
export type NewAgent = AgentProfile & { description: string; avatar?: number; avatarImage?: string };
export interface AgentModelPreference {
  model: string | null;
  reasoning: string | null;
}
export interface AgentModelSettings {
  claude: AgentModelPreference;
  codex: AgentModelPreference;
}

const EFFORT_LABELS: Record<string, string> = {
  none: "Nenhum", minimal: "Mínimo", low: "Baixo", medium: "Médio", high: "Alto", xhigh: "Muito alto", max: "Máximo", ultra: "Ultra",
};

export const reasoningLabel = (effort: string) => EFFORT_LABELS[effort] ?? effort;

const fakeModelKey = (name: string) => `jarvis.fakeAgentModel.${name}`;
export async function loadAgentModel(name: string): Promise<AgentModelSettings> {
  if (isTauri()) return invoke("agent_model_settings", { name });
  return readJson<AgentModelSettings>(fakeModelKey(name), (raw) => raw && typeof raw === "object" && "claude" in raw && "codex" in raw
    ? raw as AgentModelSettings : null) ?? { claude: { model: null, reasoning: null }, codex: { model: null, reasoning: null } };
}

export async function saveAgentModel(name: string, settings: AgentModelSettings): Promise<AgentModelSettings> {
  if (isTauri()) return invoke("agent_model_settings_save", { name, settings });
  if (!writeJson(fakeModelKey(name), settings)) throw new Error("Não consegui salvar as configurações.");
  return settings;
}
export interface AgentTools {
  browser: boolean;
  readFiles: boolean;
  writeFiles: boolean;
  systemStatus: boolean;
  productivity: boolean;
  terminal: boolean;
  grillMe: boolean;
}

export const DEFAULT_AGENT_TOOLS: AgentTools = {
  browser: true, readFiles: true, writeFiles: true, systemStatus: true, productivity: true, terminal: true, grillMe: true,
};

export const agentCanRunTerminal = (tools: AgentTools) =>
  tools.browser && tools.readFiles && tools.writeFiles && tools.systemStatus && tools.productivity && tools.terminal;

const fakeToolsKey = (name: string) => `jarvis.fakeAgentTools.${name}`;
export async function loadAgentTools(name: string): Promise<AgentTools> {
  if (isTauri()) return invoke("agent_tools", { name });
  return readJson<AgentTools>(fakeToolsKey(name), (raw) => {
    if (!raw || typeof raw !== "object") return null;
    const fields = { grillMe: true, ...raw } as Record<keyof AgentTools, unknown>;
    return Object.keys(DEFAULT_AGENT_TOOLS).every((key) => typeof fields[key as keyof AgentTools] === "boolean") ? fields as AgentTools : null;
  }) ?? DEFAULT_AGENT_TOOLS;
}

export async function saveAgentTools(name: string, tools: AgentTools): Promise<AgentTools> {
  if (isTauri()) return invoke("agent_tools_save", { name, tools });
  const saved = { ...tools, terminal: agentCanRunTerminal(tools) };
  if (!writeJson(fakeToolsKey(name), saved)) throw new Error("Não consegui salvar as ferramentas.");
  return saved;
}
export const profileValue = (profile: AgentProfile, field: AgentProfileField) =>
  field === "name" ? profile.displayName : profile[field];

/** Tolerant: what is not a contact is left out. */
export function parseContacts(raw: unknown): AgentContact[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const { name, description, displayName, terminalAvailable, avatar, avatarImage, inference } = item as Record<string, unknown>;
    const model = inference && typeof inference === "object" ? inference as Record<string, unknown> : undefined;
    return typeof name === "string" && name ? [{
      name,
      description: typeof description === "string" ? description : "",
      ...(typeof displayName === "string" && displayName.trim() ? { displayName } : {}),
      ...(typeof terminalAvailable === "boolean" ? { terminalAvailable } : {}),
      ...(typeof avatar === "number" && Number.isInteger(avatar) && avatar >= 0 && avatar <= 5 ? { avatar } : {}),
      ...(typeof avatarImage === "string" && /^[0-9a-f]{64}$/.test(avatarImage) ? { avatarImage } : {}),
      ...(typeof model?.model === "string" ? { inference: {
        model: model.model, reasoning: typeof model.reasoning === "string" ? model.reasoning : null,
      } } : {}),
    }] : [];
  });
}

const fakeAssistant = () => import.meta.env.DEV ? window.__JARVIS_ASSISTANT__ : undefined;
const fakeContactsKey = "jarvis.fakeAgentContacts";
const fakeContacts = () => readJson(fakeContactsKey, parseContacts) ?? [];
const fakeIdentityKey = (name: string) => `jarvis.fakeAgentIdentity.${name}`;
const fakeArchivedKey = "jarvis.fakeArchivedAgents";
const fakeArchived = () => readJson(fakeArchivedKey, (raw) =>
  Array.isArray(raw) ? raw.filter((name): name is string => typeof name === "string") : null) ?? [];

export function canCreateAgent(): boolean {
  return isTauri() || typeof fakeAssistant() === "object";
}

/** The chat directory, backed by the desktop or the scripted development assistant. */
export async function listContacts(): Promise<AgentContact[]> {
  if (isTauri()) return invoke<unknown>("agent_contacts").then(parseContacts, () => []);
  const fake = fakeAssistant();
  if (typeof fake !== "object") return [];
  const choice = readAssistantChoice();
  const codexModels = choice?.provider === "codex" ? await codexStatus().then((status) => status.models, () => []) : [];
  const settings = await import("./settings").then(({ loadSettings }) => loadSettings());
  const archived = new Set(fakeArchived());
  return Promise.all([...parseContacts(fake.agents), ...fakeContacts()].filter((contact) => !archived.has(contact.name)).map(async (contact) => {
    const displayName = fakeProfile(contact.name)?.displayName;
    const identity = readJson(fakeIdentityKey(contact.name), (raw) => parseContacts([raw])[0] ?? null);
    const [policy, models] = await Promise.all([loadAgentTools(contact.name), loadAgentModel(contact.name)]);
    const model = choice?.provider === "codex" ? models.codex.model ?? choice.model : models.claude.model ?? settings.assistantModel;
    const codexModel = codexModels.find((item) => item.id === model);
    const inference = choice?.provider === "codex"
      ? { model: codexModel?.label ?? model, reasoning: models.codex.reasoning ?? codexModel?.defaultReasoning ?? null }
      : { model, reasoning: models.claude.reasoning ?? "low" };
    return { ...contact, ...identity, ...(identity ? { avatarImage: identity.avatarImage } : {}), inference, ...(displayName ? { displayName } : {}),
      ...(!agentCanRunTerminal(policy) ? { terminalAvailable: false } : {}) };
  }));
}

export const agentIdSeed = (name: string) => normalize(name).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")
  .slice(0, 48).replace(/-+$/, "") || "agente";

export async function createAgent(profile: NewAgent): Promise<AgentContact> {
  const displayName = profile.displayName.trim();
  const description = profile.description.trim();
  const id = agentIdSeed(displayName);
  if (isTauri()) return invoke("agent_contact_create", { input: { ...profile, id, displayName, description } });
  if (!canCreateAgent()) throw new Error("A criação de agentes está disponível no desktop.");
  const taken = new Set([...fakeArchived(), ...(await listContacts()).map((contact) => contact.name)]);
  let name = id;
  for (let suffix = 2; taken.has(name); suffix++) name = `${id}-${suffix}`;
  const { avatarImage: image, ...fields } = profile;
  const avatarImage = await writeFakeAvatar(name, image);
  const contact = { name, description, displayName, terminalAvailable: false, avatar: profile.avatar, avatarImage };
  if (!writeJson(fakeKey(name), { ...fields, displayName }) ||
      !writeJson(fakeContactsKey, [...fakeContacts(), contact])) {
    throw new Error("Não consegui criar o agente.");
  }
  return contact;
}

export async function deleteAgent(name: string): Promise<void> {
  if (isTauri()) return invoke("agent_contact_delete", { name });
  if (!writeJson(fakeArchivedKey, [...new Set([...fakeArchived(), name])])) {
    throw new Error("Não consegui excluir o agente.");
  }
}

export async function editAgent(name: string, profile: NewAgent): Promise<AgentContact> {
  const displayName = profile.displayName.trim();
  const description = profile.description.trim();
  if (isTauri()) return invoke("agent_contact_edit", { input: { ...profile, id: name, displayName, description } });
  const existing = (await listContacts()).find((contact) => contact.name === name);
  if (!existing) throw new Error("Agente indisponível.");
  const { avatarImage: image, ...fields } = profile;
  const avatarImage = await writeFakeAvatar(name, image, existing.avatarImage);
  const contact = { ...existing, displayName, description, avatar: profile.avatar, avatarImage };
  if (!writeJson(fakeKey(name), { ...fields, displayName }) ||
      !writeJson(fakeIdentityKey(name), { name, description, avatar: profile.avatar, avatarImage })) {
    throw new Error("Não consegui salvar o perfil.");
  }
  return contact;
}
const fakeKey = (name: string) => `jarvis.fakeAgentProfile.${name}`;
const fakeProfile = (name: string) => readJson<AgentProfile>(fakeKey(name), (raw) => {
  if (!raw || typeof raw !== "object") return null;
  const { displayName, soul, memory } = raw as Record<string, unknown>;
  return typeof displayName === "string" && typeof soul === "string" && typeof memory === "string"
    ? { displayName, soul, memory } : null;
});

export async function loadAgentProfile(name: string): Promise<AgentProfile> {
  if (isTauri()) return invoke("agent_profile", { name });
  const contact = (await listContacts()).find((item) => item.name === name);
  if (!contact) throw new Error("Agente indisponível.");
  return fakeProfile(name) ?? { displayName: contact.displayName ?? name, soul: "", memory: "" };
}

export async function saveAgentProfile(name: string, field: AgentProfileField, text: string): Promise<string> {
  if (isTauri()) return invoke("agent_profile_save", { name, field, text });
  const profile = await loadAgentProfile(name);
  const value = field === "name" ? text.trim() : text;
  if (field === "name" && !value) throw new Error("Informe um nome de exibição.");
  if (!writeJson(fakeKey(name), { ...profile, [field === "name" ? "displayName" : field]: value })) {
    throw new Error("Não consegui salvar o perfil.");
  }
  return value;
}

export const isLocalAgentFile = (path: string) => /^[A-Za-z]:[\\/][^\r\n]+$/.test(path);

export async function revealAgentFile(path: string): Promise<void> {
  if (isTauri()) await invoke("agent_reveal_file", { path });
}
