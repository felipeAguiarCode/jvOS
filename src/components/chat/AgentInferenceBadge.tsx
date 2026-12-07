import { reasoningLabel, type AgentContact } from "../../lib/agentContacts";
import { ASSISTANT_MODELS } from "../../lib/settings";

export function AgentInferenceBadge({ inference }: { inference?: AgentContact["inference"] }) {
  const model = inference?.model === "default" ? "Padrão do Claude"
    : ASSISTANT_MODELS.find((choice) => choice.value === inference?.model)?.label ?? inference?.model;
  const effort = inference?.reasoning ? reasoningLabel(inference.reasoning) : "Padrão";
  const label = model ? `${model} · ${effort}` : "Modelo indisponível";
  return (
    <span data-testid="agent-inference" title={label} className="inline-flex max-w-full min-w-0 items-center gap-1.5 rounded-full bg-white/8 px-2 py-0.5 text-[11px] font-medium text-neutral-200">
      <span aria-hidden>🧠</span><span className="truncate">{label}</span>
    </span>
  );
}
