export const NOTES_COMMAND = "/notas";
export const CLEAR_COMMAND = "/clear";
export const AGENT_NOTES_DIRECTORY = ".inbox";

/** Recognize the whole command token and consume just its first separator. */
export function agentNoteBody(text: string): string | undefined {
  const draft = text.trimStart();
  const command = /^\/(?:notas|note)(?:\r\n|\s|$)/.exec(draft);
  return command ? draft.slice(command[0].length) : undefined;
}

export function splitAgentNote(body: string): { title: string; markdown: string } {
  const draft = body.trimStart();
  const named = /^<([^<>\r\n]*)>(?:\r\n|\s|$)/.exec(draft);
  if (named) return { title: named[1].trim().replace(/\.md$/i, ""), markdown: draft.slice(named[0].length) };
  const firstLine = body.split(/\r?\n/).map((line) => line.trimStart().replace(/^[#*`>\-]+/, "").trim()).find(Boolean) ?? "";
  return { title: firstLine.split(/\s+/).slice(0, 7).join(" "), markdown: body };
}
