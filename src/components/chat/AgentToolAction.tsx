import {
  Bell, Bot, CalendarDays, ChartNoAxesCombined, CloudSun, Cpu, FileOutput, FilePenLine,
  FileSearch, Globe, LayoutGrid, ListTodo, ScanLine, Search, SquareTerminal, Wrench,
} from "lucide-react";
import { describeTool } from "../../lib/assistant";

const icons = new Map([
  ["WebSearch", Search], ["WebFetch", Globe], ["open_url", Globe], ["browser_headless", ScanLine],
  ["Read", FileSearch], ["Glob", FileSearch], ["Grep", FileSearch], ["jarvis_list_markdown", FileSearch], ["jarvis_read_markdown", FileSearch],
  ["Write", FilePenLine], ["Edit", FilePenLine], ["MultiEdit", FilePenLine], ["NotebookEdit", FilePenLine], ["jarvis_write_markdown", FilePenLine],
  ["Bash", SquareTerminal], ["PowerShell", SquareTerminal], ["show_file", FileOutput], ["system_status", Cpu],
  ["agent_review", Bot], ["agent_run", Bot], ["jvos_run", LayoutGrid], ["jvos_commands", LayoutGrid], ["reminder_set", Bell],
  ["stocks_quote", ChartNoAxesCombined], ["stocks_watch", ChartNoAxesCombined], ["stocks_alert", ChartNoAxesCombined], ["weather", CloudSun],
  ["agenda_add", CalendarDays], ["agenda_list", CalendarDays], ["agenda_remove", CalendarDays],
  ["tasks_add", ListTodo], ["tasks_list", ListTodo], ["tasks_done", ListTodo], ["tasks_remove", ListTodo],
]);

export function AgentToolAction({ name }: { name: string }) {
  const label = describeTool(name, true);
  if (name.startsWith("activity:")) return <>{label}</>;
  const Icon = icons.get(name.replace(/^mcp__jarvis__/, "")) ?? Wrench;
  return (
    <span className="inline-flex items-baseline gap-1.5">
      <Icon data-testid="agent-tool-icon" aria-hidden size={13} strokeWidth={1.7} className="relative top-0.5 shrink-0" />
      <span>{label}</span>
    </span>
  );
}
