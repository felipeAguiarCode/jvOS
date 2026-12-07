import { useId, useState, type ChangeEvent, type KeyboardEvent } from "react";
import { Eraser, FilePenLine } from "lucide-react";
import { AGENT_NOTES_DIRECTORY, CLEAR_COMMAND, NOTES_COMMAND } from "../../lib/agentCommands";

const COMMANDS = [
  { name: NOTES_COMMAND, icon: FilePenLine, label: `Salvar conteúdo em Notas › ${AGENT_NOTES_DIRECTORY}`, hint: "Título opcional entre < >" },
  { name: CLEAR_COMMAND, icon: Eraser, label: "Limpar o histórico desta conversa" },
];

export function useAgentCommandMenu(value: string, onChange: (value: string) => void, enabled: boolean) {
  const id = useId();
  const [focused, setFocused] = useState(false);
  const [dismissed, setDismissed] = useState<string>();
  const [index, setIndex] = useState(0);
  const token = value.trimStart();
  const matches = token.startsWith("/") ? COMMANDS.filter(({ name }) => name.startsWith(token)) : [];
  const active = matches[index] ?? matches[0];
  const open = enabled && focused && value !== dismissed && !!active;
  const optionId = (name: string) => `${id}-${name.slice(1)}`;
  const select = (name: string) => { setIndex(0); onChange(`${name} `); };

  return {
    fieldProps: {
      onFocus: () => setFocused(true),
      onBlur: () => { setFocused(false); setDismissed(undefined); },
      onChange: (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
        setIndex(0);
        setDismissed(undefined);
        onChange(event.currentTarget.value);
      },
      "aria-autocomplete": enabled ? "list" as const : undefined,
      "aria-controls": open ? id : undefined,
      "aria-activedescendant": open ? optionId(active.name) : undefined,
    },
    onKeyDown(event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) {
      if (!open || event.nativeEvent.isComposing) return;
      if (event.key === "Escape") {
        event.preventDefault();
        setDismissed(value);
      } else if ((event.key === "Tab" || event.key === "Enter") && !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey) {
        if (event.key === "Enter" && token === CLEAR_COMMAND) return;
        event.preventDefault();
        select(active.name);
      } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        setIndex((matches.indexOf(active) + (event.key === "ArrowDown" ? 1 : matches.length - 1)) % matches.length);
      }
    },
    menu: open ? (
      <div id={id} role="listbox" aria-label="Comandos do agente"
        className="absolute inset-x-0 bottom-full z-10 mb-2 rounded-xl border border-white/12 bg-[#202023] p-1 text-neutral-100 shadow-xl">
        {matches.map(({ name, icon: Icon, label, hint }) => (
          <button key={name} id={optionId(name)} type="button" role="option" aria-selected={name === active.name} tabIndex={-1}
            onMouseDown={(event) => event.preventDefault()} onClick={() => select(name)}
            className="flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-3 py-2 text-left hover:bg-white/14 aria-selected:bg-white/8">
            <Icon aria-hidden size={16} className="shrink-0 text-[#82c0ff]" />
            <span className="min-w-0">
              <span className="block font-mono text-[13px] font-semibold">{name}</span>
              <span className="block text-xs text-neutral-300">{label}</span>
              {hint && <span className="block text-xs text-neutral-400">{hint}</span>}
            </span>
          </button>
        ))}
      </div>
    ) : null,
  };
}
