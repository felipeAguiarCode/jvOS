import { invoke } from "@tauri-apps/api/core";
import { useAgenda } from "../../hooks/useAgenda";
import { useAssistantActions } from "../../hooks/useAssistantActions";
import { readBattery } from "../../hooks/useBattery";
import { useReminders } from "../../hooks/useReminders";
import type { SystemStats } from "../../hooks/useSystemStats";
import { useTasks } from "../../hooks/useTasks";
import { useWatchlist } from "../../hooks/useWatchlist";
import { useWeather } from "../../hooks/useWeather";

const noop = () => undefined;

/** Tool calls that work with stored data and system services, without loading desktop widgets. */
export function PetActions() {
  const agenda = useAgenda();
  const tasks = useTasks();
  const stocks = useWatchlist({ active: false });
  const weather = useWeather({ active: false });
  const reminders = useReminders();
  useAssistantActions({
    pet: true, agenda, tasks, stocks, weather,
    remind: (minutes, text) => reminders.add(minutes, text) !== null,
    machine: async () => ({
      stats: await invoke<SystemStats>("system_stats").catch(() => null),
      battery: await readBattery(),
      music: null,
    }),
    commands: () => [],
    openAgents: noop,
    notify: noop,
    show: noop,
  });
  return null;
}
