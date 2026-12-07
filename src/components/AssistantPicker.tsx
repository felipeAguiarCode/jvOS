import { useCallback, useEffect, useRef, useState } from "react";
import { chooseAssistant, codexCancelLogin, codexLogin, codexStatus, readAssistantChoice, type AssistantChoice, type CodexStatus, type Provider } from "../lib/assistantChoice";

export function AssistantPicker({ onChoose }: { onChoose: (choice: AssistantChoice) => void }) {
  const [previous] = useState(readAssistantChoice);
  const [provider, setProvider] = useState<Provider>(previous?.provider ?? "claude");
  const [model, setModel] = useState(previous?.provider === "codex" ? previous.model : "");
  const [status, setStatus] = useState<CodexStatus>();
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [login, setLogin] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const request = useRef(0);
  const submitting = useRef(false);

  useEffect(() => {
    const modal = dialog.current;
    modal?.showModal();
    modal?.querySelector<HTMLInputElement>("input:checked")?.focus();
    return () => modal?.close();
  }, []);

  const refresh = useCallback(async () => {
    const id = ++request.current;
    setPending(true);
    setError("");
    try {
      const result = await codexStatus();
      if (id !== request.current) return;
      setStatus(result);
      if (result.signedIn || result.loginError) setLogin(false);
      if (result.loginError) setError(result.loginError);
      setModel((current) => result.models.some(({ id }) => id === current)
        ? current
        : result.models.find(({ recommended }) => recommended)?.id ?? result.models[0]?.id ?? "");
    } catch (cause) {
      if (id !== request.current) return;
      setError(String(cause));
      setStatus(undefined);
      setLogin(false);
    } finally {
      if (id === request.current) setPending(false);
    }
  }, []);

  useEffect(() => {
    if (provider !== "codex") return;
    void refresh();
    return () => { request.current++; };
  }, [provider, refresh]);

  useEffect(() => {
    if (!login || provider !== "codex" || pending) return;
    const timer = window.setTimeout(() => void refresh(), 1200);
    return () => window.clearTimeout(timer);
  }, [login, provider, pending, refresh]);

  function select(next: Provider) {
    if (next === provider) return;
    setError("");
    if (login) void codexCancelLogin().catch(() => undefined);
    setLogin(false);
    setProvider(next);
  }

  const canContinue = provider === "claude" || (!!status?.signedIn && !!model && !pending);

  async function confirm() {
    if (!canContinue || submitting.current) return;
    submitting.current = true;
    setConfirming(true);
    setError("");
    const choice: AssistantChoice = provider === "codex" ? { provider, model } : { provider };
    try {
      await chooseAssistant(choice);
      onChoose(choice);
    } catch (cause) {
      setError(String(cause));
      setConfirming(false);
      submitting.current = false;
    }
  }

  async function signIn() {
    setError("");
    setLogin(true);
    try {
      await codexLogin();
    } catch (cause) {
      setLogin(false);
      setError(String(cause));
    }
  }

  return (
    <dialog ref={dialog} aria-labelledby="assistant-picker-title" data-assistant-picker
      onCancel={(event) => event.preventDefault()}
      className="m-0 h-dvh max-h-none w-screen max-w-none bg-black p-0 font-bios text-xl leading-tight text-slate-200 backdrop:bg-black">
      <form className="mx-auto mt-[12vh] w-[min(88vw,38rem)] border border-slate-500 px-5 py-5 sm:px-9"
        onKeyDown={(event) => {
          if (event.key === "Enter" && event.target instanceof HTMLInputElement && event.target.type === "radio") {
            event.preventDefault();
            void confirm();
          }
        }}
        onSubmit={(event) => { event.preventDefault(); void confirm(); }}>
        <h1 id="assistant-picker-title" className="mb-6 border-b border-slate-500 pb-3 text-2xl">Gerenciador de inicialização · JARVIS OS</h1>
        <fieldset disabled={confirming} className="grid gap-1">
          <legend className="mb-3">Selecione o assistente para esta sessão</legend>
          {(["claude", "codex"] as const).map((id) => (
            <label key={id} className="flex cursor-pointer items-center gap-3 px-3 py-2 outline-offset-2 has-checked:bg-slate-200 has-checked:text-black has-focus-visible:outline has-focus-visible:outline-slate-200">
              <input type="radio" name="provider" className="sr-only" checked={provider === id} onChange={() => select(id)} />
              <span aria-hidden="true" className="w-3">{provider === id ? "▶" : ""}</span>
              {id === "claude" ? "Claude Code" : "Codex"}
            </label>
          ))}
        </fieldset>
        {provider === "codex" && (
          <div className="mt-4 space-y-3">
            {pending && !status && <p role="status">Consultando o Codex…</p>}
            {status?.signedIn && status.models.length > 0 && (
              <label className="grid gap-2">Modelo do Codex
                <select className="border border-slate-500 bg-black p-2" value={model} disabled={confirming}
                  onChange={(event) => setModel(event.target.value)}>
                  {status.models.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
                </select>
              </label>
            )}
            {status?.signedIn && !status.models.length && <p>O Codex não retornou modelos de texto.</p>}
            {status && !status.signedIn && (login
              ? <div className="space-y-2"><p role="status">Conclua o login no navegador.</p>
                  <button type="button" className="underline" onClick={() => {
                    setLogin(false);
                    void codexCancelLogin().catch((cause: unknown) => setError(String(cause)));
                  }}>Cancelar login</button></div>
              : <button type="button" className="border border-slate-500 px-3 py-2" onClick={() => void signIn()}>Entrar com ChatGPT</button>)}
            {(error || (status?.signedIn && !status.models.length)) && !pending &&
              <button type="button" className="block underline" onClick={() => void refresh()}>Tentar novamente</button>}
          </div>
        )}
        {error && <p className="mt-3" role="alert">{error}</p>}
        <button type="submit" disabled={!canContinue || confirming} className="mt-5 border border-slate-500 px-4 py-2 disabled:opacity-50">
          {confirming ? "Iniciando…" : "Continuar"}
        </button>
        <p className="mt-6 border-t border-slate-500 pt-3 text-slate-400">↑ ↓ Selecionar · Enter Confirmar</p>
      </form>
    </dialog>
  );
}
