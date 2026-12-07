import { useEffect, useRef, useState } from "react";
import { isolateHistory } from "@codemirror/commands";
import { markdown } from "@codemirror/lang-markdown";
import type { EditorView } from "@codemirror/view";
import { Bold, Code, Dices, Eye, Heading1, Heading2, Heading3, Italic, List, ListOrdered, RotateCcw, X } from "lucide-react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { AGENT_DOCUMENT_LIMIT } from "../../lib/agentContacts";
import { baseAgentDocuments, soulTemplates } from "../../lib/agentTemplates";
import { prefixLines, wrapSelection } from "../../lib/markdownEditing";
import { CodeMirror } from "../desktop/apps/CodeMirror";
import { MARKDOWN_COMPONENTS } from "../desktop/apps/markdownComponents";

interface Props {
  file: "soul.md" | "memory.md";
  text: string;
  saving: boolean;
  error: string;
  saveLabel?: string;
  onChange: (text: string) => void;
  onCancel: () => void;
  onSave: () => void;
}

const buttonClass = "cursor-pointer rounded-lg px-3 py-1.5 text-sm hover:bg-white/12 focus-visible:outline-2 focus-visible:outline-white disabled:cursor-default disabled:opacity-40";
const toolClass = "grid size-7 cursor-pointer place-items-center rounded-md text-neutral-300 hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-white disabled:cursor-default disabled:opacity-30 sm:size-8";
const markdownLanguage = markdown();
const headingMarker = /^#{1,6}[ \t]+/;
const listMarker = /^(?:[-+*]|\d+[.)])[ \t]+/;
const formatting = [
  { label: "Negrito", icon: Bold, run: (view: EditorView) => wrapSelection(view, "**") },
  { label: "Itálico", icon: Italic, run: (view: EditorView) => wrapSelection(view, "_") },
  { label: "Título 1", icon: Heading1, run: (view: EditorView) => prefixLines(view, "# ", headingMarker) },
  { label: "Título 2", icon: Heading2, run: (view: EditorView) => prefixLines(view, "## ", headingMarker) },
  { label: "Título 3", icon: Heading3, run: (view: EditorView) => prefixLines(view, "### ", headingMarker) },
  { label: "Lista", icon: List, run: (view: EditorView) => prefixLines(view, "- ", listMarker) },
  { label: "Lista numerada", icon: ListOrdered, run: (view: EditorView) => prefixLines(view, (index) => `${index + 1}. `, listMarker) },
];

export function AgentDocumentEditor({ file, text, saving, error, saveLabel = "Salvar", onChange, onCancel, onSave }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const editor = useRef<EditorView>(null);
  const [preview, setPreview] = useState(false);
  const overLimit = text.length > AGENT_DOCUMENT_LIMIT;
  const isSoul = file === "soul.md";

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  useEffect(() => {
    if (!preview) editor.current?.focus();
  }, [preview]);

  function replaceWith(template: string) {
    const view = editor.current;
    if (!view) {
      onChange(template);
      return;
    }
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: template },
      selection: { anchor: 0 },
      scrollIntoView: true,
      annotations: isolateHistory.of("full"),
    });
  }

  function randomizeSoul() {
    const options = soulTemplates.filter((template) => template !== text.trim());
    replaceWith(options[Math.floor(Math.random() * options.length)]);
  }

  return (
    <dialog
      ref={dialog}
      aria-labelledby="agent-document-title"
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (!saving) onCancel();
      }}
      className="fixed inset-0 m-auto h-[calc(100dvh-1.5rem)] w-[calc(100%-1.5rem)] max-w-[88rem] overflow-hidden rounded-2xl border border-white/12 bg-[#18181b] font-hud text-neutral-100 shadow-2xl backdrop:bg-black/70"
    >
      <form
        aria-busy={saving}
        onSubmit={(event) => { event.preventDefault(); if (!saving && !overLimit) onSave(); }}
        onKeyDown={(event) => {
          if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "s") {
            event.preventDefault();
            if (!saving && !overLimit) onSave();
          }
        }}
        className="flex h-full min-h-0 flex-col"
      >
        <header className="grid shrink-0 grid-cols-[auto_1fr] items-center gap-x-4 gap-y-2 border-b border-white/10 bg-[#202024] px-3 py-2 min-[900px]:grid-cols-[1fr_auto_1fr] min-[900px]:px-5">
          <h2 id="agent-document-title" className="font-mono text-sm font-semibold">{file}</h2>
          <div role="group" aria-label="Formatação Markdown" className="order-3 col-span-2 flex justify-center gap-0.5 min-[900px]:order-none min-[900px]:col-span-1">
            {formatting.map(({ label, icon: Icon, run }) => (
              <button
                key={label}
                type="button"
                aria-label={label}
                title={label}
                disabled={preview || saving}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => { if (editor.current) run(editor.current); }}
                className={toolClass}
              >
                <Icon aria-hidden size={16} strokeWidth={1.8} />
              </button>
            ))}
            <span aria-hidden className="mx-0.5 my-1 w-px bg-white/12" />
            <button type="button" aria-label="Restaurar padrão" title="Restaurar padrão" disabled={saving}
              className={toolClass} onClick={() => replaceWith(isSoul ? baseAgentDocuments.soul : baseAgentDocuments.memory)}>
              <RotateCcw aria-hidden size={16} strokeWidth={1.8} />
            </button>
            {isSoul && (
              <button type="button" aria-label="Sortear Soul" title="Sortear Soul" disabled={saving}
                className={toolClass} onClick={randomizeSoul}>
                <Dices aria-hidden size={17} strokeWidth={1.8} />
              </button>
            )}
          </div>
          <div className="flex items-center justify-end gap-1 sm:gap-2">
            <div role="group" aria-label="Visualização do documento" className="flex gap-0.5 rounded-lg bg-black/20 p-0.5">
              <button type="button" aria-label="Markdown" aria-pressed={!preview} disabled={saving} onClick={() => setPreview(false)} className={`${buttonClass} px-2 sm:px-3 aria-pressed:bg-white/12`}>
                <Code aria-hidden size={16} className="sm:hidden" /><span className="hidden sm:inline">Markdown</span>
              </button>
              <button type="button" aria-label="Prévia" aria-pressed={preview} disabled={saving} onClick={() => setPreview(true)} className={`${buttonClass} px-2 sm:px-3 aria-pressed:bg-white/12`}>
                <Eye aria-hidden size={16} className="sm:hidden" /><span className="hidden sm:inline">Prévia</span>
              </button>
            </div>
            <button type="submit" disabled={saving || overLimit} className={`${buttonClass} bg-[#0a84ff] font-semibold text-[#061c32] hover:bg-[#4ba5ff]`}>
              {saving ? "Salvando…" : saveLabel}
            </button>
            <button type="button" aria-label="Cancelar" title="Fechar sem salvar" disabled={saving} onClick={onCancel} className={`${buttonClass} px-1.5 text-neutral-400 hover:text-white`}>
              <X aria-hidden size={18} />
            </button>
          </div>
        </header>
        <div hidden={preview} inert={saving} className="agent-document-source min-h-0 flex-1 overflow-hidden">
          <CodeMirror doc={text} onChange={onChange} language={markdownLanguage} wrap ariaLabel={file} editorRef={editor} />
        </div>
        {preview && (
          <div aria-label="Prévia do Markdown" role="region" tabIndex={0} className="hud-scroll min-h-0 flex-1 overflow-auto">
            <article className="agent-document-page mx-auto w-full max-w-3xl px-6 py-10 text-[16px] leading-relaxed sm:px-10 sm:py-14">
              {text.trim() ? (
                <Markdown remarkPlugins={[remarkGfm]} components={MARKDOWN_COMPONENTS} skipHtml>
                  {text}
                </Markdown>
              ) : <p className="text-neutral-400">Documento vazio.</p>}
            </article>
          </div>
        )}
        {(overLimit || error) && (
          <p role="alert" className="border-t border-white/10 px-5 py-2 text-sm text-red-300">
            {overLimit ? `O limite do documento é de ${AGENT_DOCUMENT_LIMIT.toLocaleString("pt-BR")} caracteres.` : error}
          </p>
        )}
      </form>
    </dialog>
  );
}
