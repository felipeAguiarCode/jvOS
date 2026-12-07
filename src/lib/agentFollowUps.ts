export interface AgentFollowUp {
  cta: string;
  actions: [string, string];
}

const MARKER = "<!--jvos-followups";

function shortLine(value: unknown, limit: number): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  return text && text.length <= limit && !/[\r\n\x00-\x1f]/.test(text) ? text : null;
}

export function parseAgentFollowUp(value: unknown): AgentFollowUp | null {
  if (!value || typeof value !== "object") return null;
  const { cta: rawCta, actions } = value as Record<string, unknown>;
  const cta = shortLine(rawCta, 160);
  if (!cta?.endsWith("?") || !Array.isArray(actions) || actions.length !== 2) return null;
  const first = shortLine(actions[0], 120);
  const second = shortLine(actions[1], 120);
  if (!first || !second || first.toLowerCase() === second.toLowerCase()) return null;
  return { cta, actions: [first, second] };
}

/** The final standalone footer is kept out of the answer, including during streaming. */
export function splitAgentAnswer(text: string): { answer: string; followUp?: AgentFollowUp } {
  const trimmed = text.trimEnd();
  const lastLine = trimmed.lastIndexOf("\n") + 1;
  const footer = trimmed.slice(lastLine).trimStart();
  const partial = footer.length >= 4 && MARKER.startsWith(footer);
  if (!partial && !footer.startsWith(MARKER)) return { answer: text };
  const answer = trimmed.slice(0, lastLine).trimEnd();
  if (footer.endsWith("-->") && footer.startsWith(MARKER + " ")) {
    try {
      const followUp = parseAgentFollowUp(JSON.parse(footer.slice(MARKER.length, -3)));
      if (followUp) return { answer, followUp };
    } catch {
      // A provider can produce an incomplete footer; the chat still offers its defaults.
    }
  }
  return { answer };
}

function shortTopic(text: string): string {
  const clean = text.replace(/^[\s“”"]+|[.?!\s“”"]+$/g, "").replace(/\s+/g, " ");
  if (clean.length <= 68) return clean;
  const excerpt = clean.slice(0, 65);
  const end = excerpt.lastIndexOf(" ");
  return `${excerpt.slice(0, end > 36 ? end : undefined)}…`;
}

function answerTopic(answer: string, question: string): string {
  const lines = answer.replace(/```[^\n]*\n[\s\S]*?(?:```|$)/g, "")
    .split(/\r?\n/).map((line) => line
      .replace(/^\s*(?:#+|>|[-*+]\s|\d+[.)]\s)\s*/, "")
      .replace(/!?\[([^\]]+)\]\([^)]+\)/g, "$1")
      .replace(/<[^>]+>|[`*_~]/g, "")
      .trim())
    .filter((line) => line.length >= 8).reverse();
  const detail = lines.find((line) => !line.endsWith("?")) ?? lines[0] ?? question;
  return shortTopic(detail.replace(/^(?:faça|use|recomendo|sugiro|experimente|comece por)\s+/i, ""))
    || "a tarefa desta conversa";
}

export function contextualAgentFollowUp(answer: string, question: string, files: string[]): AgentFollowUp {
  const file = files[0]?.match(/[^\\/]+$/)?.[0];
  if (file) {
    const name = `“${shortTopic(file)}”`;
    return { cta: `Quer aproveitar o arquivo ${name}?`, actions: [
      `Como uso ${name} no meu fluxo?`, `Como verifico o conteúdo de ${name}?`,
    ] };
  }
  const topic = `“${answerTopic(answer, question)}”`;
  if (/\b(?:teste\w*|valid\w*|verifi\w*)\b/i.test(topic)) {
    return { cta: `Quer preparar ${topic}?`, actions: [
      `Que dados devo preparar para ${topic}?`, `Qual resultado devo esperar de ${topic}?`,
    ] };
  }
  return { cta: `Quer aprofundar ${topic}?`, actions: [
    `Pode mostrar um exemplo de ${topic}?`, `Como aplico ${topic} na prática?`,
  ] };
}
