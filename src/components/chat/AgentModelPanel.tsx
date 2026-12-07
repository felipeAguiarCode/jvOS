import { useEffect, useId, useState } from "react";
import { loadAgentModel, reasoningLabel, saveAgentModel, type AgentModelSettings } from "../../lib/agentContacts";
import { codexStatus, readAssistantChoice, type CodexStatus } from "../../lib/assistantChoice";
import { ASSISTANT_MODELS } from "../../lib/settings";

const CLAUDE_EFFORTS = ["low", "medium", "high", "xhigh", "max"];
const selectClass = "w-full rounded-lg border border-white/10 bg-[#1c1c20] px-2.5 py-2 text-sm text-neutral-100 outline-none focus-visible:border-[#65b4ff]";

export function AgentModelPanel({ agent, onChange }: { agent: string; onChange?: () => void }) {
  const [choice] = useState(readAssistantChoice);
  const provider = choice?.provider ?? "claude";
  const [stored, setStored] = useState<AgentModelSettings>();
  const [draft, setDraft] = useState<AgentModelSettings>();
  const [catalog, setCatalog] = useState<CodexStatus["models"] | null>(null);
  const [status, setStatus] = useState<"idle" | "saving" | "saved">("idle");
  const [error, setError] = useState("");
  const reasoningId = useId();

  useEffect(() => {
    let active = true;
    void Promise.all([
      loadAgentModel(agent),
      provider === "codex" ? codexStatus().then((status) => status.models) : Promise.resolve(null),
    ]).then(([settings, models]) => {
      if (!active) return;
      setStored(settings);
      setDraft(settings);
      setCatalog(models);
    }, (failure: unknown) => { if (active) setError(String(failure)); });
    return () => { active = false; };
  }, [agent, provider]);

  if (!draft) return <p role={error ? "alert" : "status"} className="text-sm text-neutral-300">{error || "Carregando configurações…"}</p>;
  const preference = draft[provider];
  const inheritedModel = choice?.provider === "codex" ? choice.model : null;
  const effortsFor = (model: string | null) => provider === "claude"
    ? CLAUDE_EFFORTS
    : catalog?.find((item) => item.id === (model ?? inheritedModel))?.reasoningEfforts ?? [];
  const efforts = effortsFor(preference.model);
  const levels = preference.reasoning && !efforts.includes(preference.reasoning)
    ? [...efforts, preference.reasoning] : efforts;
  const currentLevel = preference.reasoning ? levels.indexOf(preference.reasoning) + 1 : 0;
  const currentLabel = preference.reasoning ? reasoningLabel(preference.reasoning) : "Padrão do assistente";
  const choices = provider === "claude" ? ASSISTANT_MODELS.filter((item) => item.value !== "default") : (catalog ?? []).map((item) => ({ value: item.id, label: item.label }));
  const changed = preference.model !== stored?.[provider].model || preference.reasoning !== stored?.[provider].reasoning;

  async function save() {
    if (!draft || !changed || status === "saving") return;
    setStatus("saving");
    setError("");
    try {
      const saved = await saveAgentModel(agent, draft);
      setStored(saved);
      setDraft(saved);
      setStatus("saved");
      onChange?.();
    } catch (failure) {
      setStatus("idle");
      setError(String(failure));
    }
  }

  return (
    <form aria-label="Modelo do agente" className="space-y-3 rounded-2xl bg-[#262629] p-3" onSubmit={(event) => {
      event.preventDefault();
      void save();
    }}>
      <h3 className="text-sm font-semibold">{provider === "codex" ? "Codex" : "Claude Code"}</h3>
      <label className="block space-y-1 text-sm">
        <span>Modelo</span>
        <select value={preference.model ?? ""} disabled={status === "saving"} className={selectClass} onChange={(event) => {
          const model = event.target.value || null;
          const reasoning = preference.reasoning && effortsFor(model).includes(preference.reasoning) ? preference.reasoning : null;
          setDraft({ ...draft, [provider]: { model, reasoning } });
          setStatus("idle");
        }}>
          <option value="">Padrão do assistente</option>
          {preference.model && !choices.some((item) => item.value === preference.model) && <option value={preference.model}>{preference.model}</option>}
          {choices.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      <div className="space-y-1.5 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-x-2">
          <label htmlFor={reasoningId}>Nível de raciocínio</label>
          <span className="text-xs font-semibold text-[#8ac5ff]">{currentLabel}</span>
        </div>
        <input
          id={reasoningId}
          type="range"
          min={0}
          max={levels.length}
          step={1}
          value={currentLevel}
          aria-valuetext={currentLabel}
          disabled={status === "saving" || !levels.length}
          className="block h-6 w-full cursor-pointer accent-[#0a84ff] disabled:cursor-default disabled:opacity-45"
          onChange={(event) => {
            const reasoning = levels[event.currentTarget.valueAsNumber - 1] ?? null;
            setDraft({ ...draft, [provider]: { ...preference, reasoning } });
            setStatus("idle");
          }}
        />
        {levels.length > 0 && <div aria-hidden className="flex justify-between text-[11px] text-neutral-400"><span>Padrão</span><span>{reasoningLabel(levels[levels.length - 1])}</span></div>}
      </div>
      {error && <p role="alert" className="text-xs text-red-300">{error}</p>}
      {status === "saved" && <p role="status" className="text-xs text-[#8ac5ff]">Configurações salvas para o próximo turno.</p>}
      <button type="submit" disabled={!changed || status === "saving"} className="w-full cursor-pointer rounded-full bg-white/12 px-3 py-2 text-sm hover:bg-white/18 disabled:opacity-40">
        {status === "saving" ? "Salvando…" : "Salvar configurações"}
      </button>
    </form>
  );
}
