import { useEffect, useMemo, useState } from "react";
import { Avatar, Style } from "@dicebear/core";
import pixelbot from "@dicebear/styles/pixelbot.json";
import { readAgentAvatar } from "../../lib/agentAvatar";

const style = new Style(pixelbot);

export function useAgentAvatar(name?: string, revision?: string) {
  const [loaded, setLoaded] = useState<{ name: string; revision: string; source?: string }>();
  useEffect(() => {
    let disposed = false;
    if (name && revision) {
      void readAgentAvatar(name, revision).then((source) => {
        if (!disposed) setLoaded({ name, revision, source });
      }, () => undefined);
    } else {
      setLoaded(undefined);
    }
    return () => { disposed = true; };
  }, [name, revision]);
  return loaded && loaded.name === name && loaded.revision === revision ? loaded.source : undefined;
}

/** A stable face for this agent across the list, its profile and its conversations. */
export function AgentAvatar({ name, variant, revision, image, size = 28, active = false, outlined = true }: {
  name: string; variant?: number; revision?: string; image?: string; size?: number; active?: boolean; outlined?: boolean;
}) {
  const saved = useAgentAvatar(name, revision);
  const custom = image || saved;
  const [failed, setFailed] = useState<string>();
  const pixelbot = useMemo(() => new Avatar(style, {
    seed: variant ? `${name}-pixelbot-${variant}` : name,
    animation: true,
    backgroundColor: ["27364a", "3f304d", "293e40", "4a343b", "323950"],
  }).toDataUri(), [name, variant]);
  return (
    <span
      aria-hidden
      data-testid="agent-avatar"
      data-active={active || undefined}
      className={`block shrink-0 overflow-hidden rounded-full bg-hud-panel ${outlined ? "ring-1 ring-white/15" : ""} ${active ? "motion-safe:animate-pulse" : ""}`}
      style={{ width: size, height: size }}
    >
      <img src={custom && failed !== custom ? custom : pixelbot} alt="" width={size} height={size} draggable={false}
        onError={() => setFailed(custom)} className="block size-full object-cover object-center" />
    </span>
  );
}
