import { Brain, Heart } from "lucide-react";

export type AgentDocumentField = "soul" | "memory";

const documents = [
  { field: "soul", title: "Soul", icon: Heart, style: "agent-document-card-soul", iconStyle: "agent-document-heart fill-rose-200 text-rose-100" },
  { field: "memory", title: "Memória", icon: Brain, style: "agent-document-card-memory", iconStyle: "text-indigo-100" },
] as const;

export function AgentDocumentCards({ onEdit, disabled = false, compact = false }: {
  onEdit: (field: AgentDocumentField) => void;
  disabled?: boolean;
  compact?: boolean;
}) {
  return (
    <div className="grid grid-cols-2 gap-3.5">
      {documents.map(({ field, title, icon: Icon, style, iconStyle }) => (
        <button
          key={field}
          type="button"
          onClick={() => onEdit(field)}
          disabled={disabled}
          aria-label={`Editar ${field}.md`}
          className={`agent-document-card relative isolate flex min-w-0 cursor-pointer flex-col items-start overflow-hidden rounded-[21px] border border-white/15 p-4 text-left text-white transition hover:brightness-110 focus-visible:outline-2 focus-visible:outline-white disabled:cursor-default ${compact ? "min-h-24" : "min-h-35"} ${style}`}
        >
          <span className="text-[15px] font-bold uppercase">{title}</span>
          <span className="pt-0.5 font-mono text-[11px] text-white/75">{field}.md</span>
          <Icon aria-hidden size={23} className={`mt-auto self-end ${iconStyle}`} />
        </button>
      ))}
    </div>
  );
}
