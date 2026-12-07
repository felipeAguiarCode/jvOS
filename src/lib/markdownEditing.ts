import { EditorSelection } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";

/** Toggles delimiters around each selection. */
export function wrapSelection(view: EditorView, before: string, after = before) {
  view.dispatch(
    view.state.changeByRange((range) => {
      const text = view.state.sliceDoc(range.from, range.to);
      const outsideFrom = range.from - before.length;
      const outsideTo = range.to + after.length;
      if (outsideFrom >= 0 && outsideTo <= view.state.doc.length
        && view.state.sliceDoc(outsideFrom, range.from) === before
        && view.state.sliceDoc(range.to, outsideTo) === after) {
        return {
          changes: { from: outsideFrom, to: outsideTo, insert: text },
          range: EditorSelection.range(outsideFrom, outsideFrom + text.length),
        };
      }
      const wrapped = text.length >= before.length + after.length && text.startsWith(before) && text.endsWith(after);
      const insert = wrapped ? text.slice(before.length, text.length - after.length) : before + text + after;
      const from = range.from + (wrapped ? 0 : before.length);
      return { changes: { from: range.from, to: range.to, insert }, range: EditorSelection.range(from, from + (wrapped ? insert.length : text.length)) };
    }),
  );
  view.focus();
}

/** Toggles a prefix across selected lines, optionally replacing another prefix of the same kind. */
export function prefixLines(view: EditorView, prefix: string | ((index: number) => string), replace?: RegExp) {
  view.dispatch(
    view.state.changeByRange((range) => {
      const first = view.state.doc.lineAt(range.from).number;
      const last = view.state.doc.lineAt(range.to).number;
      const lines = Array.from({ length: last - first + 1 }, (_, i) => view.state.doc.line(first + i));
      const prefixes = lines.map((_, i) => (typeof prefix === "function" ? prefix(i) : prefix));
      const remove = lines.every((line, i) => line.text.startsWith(prefixes[i]));
      const changes = lines.map((line, i) => {
        const previous = remove ? prefixes[i] : replace?.exec(line.text)?.[0] ?? "";
        return { from: line.from, to: line.from + previous.length, insert: remove ? "" : prefixes[i] };
      });
      const delta = changes.reduce((sum, change) => sum + change.insert.length - (change.to - change.from), 0);
      return { changes, range: EditorSelection.range(lines[0].from, Math.max(lines[0].from, lines[lines.length - 1].to + delta)) };
    }),
  );
  view.focus();
}
