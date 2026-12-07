import { useEffect, useState } from "react";
import { CalendarDays, FilePenLine, Files, Globe, MessageCircleQuestion, Monitor, SquareTerminal } from "lucide-react";
import { agentCanRunTerminal, loadAgentTools, saveAgentTools, type AgentTools } from "../../lib/agentContacts";

const tools = [
  { key: "browser", label: "Navegador e pesquisa web", icon: Globe },
  { key: "readFiles", label: "Ler arquivos", icon: Files },
  { key: "writeFiles", label: "Escrever arquivos", icon: FilePenLine },
  { key: "systemStatus", label: "Estado do computador", icon: Monitor },
  { key: "productivity", label: "Agenda, tarefas e lembretes", icon: CalendarDays },
  { key: "terminal", label: "Terminal e aplicativos", icon: SquareTerminal },
  { key: "grillMe", label: "Skill grill-me", icon: MessageCircleQuestion },
] as const;

export function AgentToolsPanel({ agent, onChange }: { agent: string; onChange: (tools: AgentTools) => void }) {
  const [current, setCurrent] = useState<AgentTools>();
  const [draft, setDraft] = useState<AgentTools>();
  const [status, setStatus] = useState<"idle" | "saving" | "saved">("idle");
  const [error, setError] = useState("");

  useEffect(() => {
    let live = true;
    void loadAgentTools(agent).then((policy) => {
      if (live) {
        setCurrent(policy);
        setDraft(policy);
      }
    }, (failure: unknown) => { if (live) setError(String(failure)); });
    return () => { live = false; };
  }, [agent]);

  if (!draft) return <p role={error ? "alert" : "status"} className="text-sm text-neutral-300">{error || "Carregando ferramentas…"}</p>;
  const terminalAvailable = agentCanRunTerminal({ ...draft, terminal: true });
  const changed = tools.some(({ key }) => draft[key] !== current?.[key]);

  async function save() {
    if (!draft || status === "saving" || !changed) return;
    setStatus("saving");
    setError("");
    try {
      const policy = await saveAgentTools(agent, draft);
      setCurrent(policy);
      setDraft(policy);
      setStatus("saved");
      onChange(policy);
    } catch (failure) {
      setStatus("idle");
      setError(String(failure));
    }
  }

  return (
    <div className="space-y-3">
      <h3 className="text-sm font-semibold">Ferramentas do agente</h3>
      <fieldset disabled={status === "saving"} className="divide-y divide-white/8 rounded-2xl bg-[#262629] px-3">
        <legend className="sr-only">Permissões das ferramentas</legend>
        {tools.map(({ key, label, icon: Icon }) => (
          <label key={key} className="flex min-h-11 items-center gap-2.5 py-2 text-sm">
            <Icon aria-hidden size={16} className="shrink-0 text-neutral-400" />
            <span className="flex-1">{label}</span>
            <input type="checkbox" className="size-4 shrink-0 accent-[#0a84ff]" checked={draft[key]}
              disabled={key === "terminal" && !terminalAvailable}
              onChange={(event) => {
                const next = { ...draft, [key]: event.target.checked };
                next.terminal = agentCanRunTerminal(next);
                setDraft(next);
                setStatus("idle");
                setError("");
              }} />
          </label>
        ))}
      </fieldset>
      <p className="text-xs leading-relaxed text-neutral-400">A permissão de navegador inclui abrir uma janela e consultar páginas em modo headless.</p>
      <p className="text-xs leading-relaxed text-neutral-400">
        {agentCanRunTerminal(draft)
          ? "Acesso completo aos arquivos, comandos, aplicativos e navegador."
          : "No acesso limitado, as permissões de arquivo se aplicam aos Markdowns em Documentos/JARVIS. O terminal e os aplicativos exigem que todas as outras ferramentas estejam ligadas."}
      </p>
      {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
      {status === "saved" && <p role="status" className="text-xs text-emerald-300">Permissões salvas para o próximo turno.</p>}
      <button type="button" onClick={() => void save()} disabled={!changed || status === "saving"}
        className="w-full rounded-full bg-white/12 px-3 py-2 text-sm hover:bg-white/18 disabled:opacity-40">
        {status === "saving" ? "Salvando…" : "Salvar permissões"}
      </button>
    </div>
  );
}
