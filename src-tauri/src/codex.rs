//! Headless Codex App Server, shared by the conversations and the startup picker.
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, mpsc};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tauri::ipc::Channel;

use crate::agents::AgentTools;
use crate::assistant::{AssistantEvent, Folder, MAX_ANSWERING, Sleep};
use crate::mcp;

const RPC_TIMEOUT: Duration = Duration::from_secs(30);
const TURN_IDLE_TIMEOUT: Duration = Duration::from_secs(180);

#[derive(Clone, Deserialize)]
#[serde(tag = "provider", rename_all = "lowercase")]
pub enum Choice {
    Claude,
    Codex { model: String },
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Provider {
    Claude,
    Codex,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    signed_in: bool,
    models: Vec<Model>,
    #[serde(skip_serializing_if = "Option::is_none")]
    login_error: Option<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Model {
    id: String,
    label: String,
    recommended: bool,
    reasoning_efforts: Vec<String>,
    default_reasoning: Option<String>,
}

#[derive(Default)]
struct Routes {
    closed: bool,
    replies: HashMap<u64, mpsc::Sender<Value>>,
    turns: HashMap<String, mpsc::Sender<Value>>,
    login_id: Option<String>,
    login_error: Option<String>,
}

struct Rpc {
    child: Mutex<Child>,
    stdin: Mutex<ChildStdin>,
    routes: Arc<Mutex<Routes>>,
    next: AtomicU64,
}

impl Rpc {
    fn spawn(home: &Path, server: Option<&mcp::Server>, scoped: Option<AgentTools>) -> Result<Arc<Self>, String> {
        let exe = executable()
            .ok_or("Codex CLI não encontrado. Instale o Codex para Windows e tente novamente.")?;
        std::fs::create_dir_all(home).map_err(|error| format!("Perfil do Codex: {error}"))?;
        let mut command = Command::new(exe);
        command
            .args(["app-server", "--listen", "stdio://"])
            .args([if scoped.is_some() { "--disable" } else { "--enable" }, "shell_tool"])
            .args([
                "--disable",
                "shell_snapshot",
                "--disable",
                "apps",
                "--disable",
                "plugins",
                "--disable",
                "hooks",
                "--disable",
                "multi_agent",
                "--disable",
                "goals",
            ])
            .args([
                "-c",
                "project_doc_max_bytes=0",
                "-c",
                "features.code_mode.enabled=false",
                "-c",
                "cli_auth_credentials_store=\"file\"",
            ])
            .env("CODEX_HOME", home)
            .env_remove("OPENAI_API_KEY")
            .env_remove("CODEX_API_KEY")
            .env_remove("CODEX_ACCESS_TOKEN")
            .current_dir(home)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        if scoped.is_some_and(|tools| !tools.browser) {
            command.args(["-c", "web_search=\"disabled\""]);
        }
        if let Some(server) = server {
            command
                .arg("-c")
                .arg(format!("mcp_servers.jarvis.url={}", json!(server.url)))
                .args([
                    "-c",
                    "mcp_servers.jarvis.bearer_token_env_var=\"JARVIS_MCP_TOKEN\"",
                    "-c",
                    "mcp_servers.jarvis.required=true",
                ])
                .env("JARVIS_MCP_TOKEN", &server.token);
        }
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(crate::launcher::CREATE_NO_WINDOW);
        }
        let mut child = command
            .spawn()
            .map_err(|error| format!("Não consegui iniciar o Codex: {error}"))?;
        let stdin = child.stdin.take().expect("piped stdin");
        let stdout = child.stdout.take().expect("piped stdout");
        let rpc = Arc::new(Self {
            child: Mutex::new(child),
            stdin: Mutex::new(stdin),
            routes: Arc::default(),
            next: AtomicU64::new(1),
        });
        let routes = rpc.routes.clone();
        let weak_rpc = Arc::downgrade(&rpc);
        std::thread::spawn(move || {
            for line in BufReader::new(stdout).lines().map_while(Result::ok) {
                let Ok(message) = serde_json::from_str::<Value>(&line) else {
                    continue;
                };
                if message.get("method").is_some() && message.get("id").is_some() {
                    if let Some(rpc) = weak_rpc.upgrade() {
                        let _ = rpc.send(&json!({"id": message["id"], "error": {"code": -32601, "message": "Solicitação não disponível no JARVIS"}}));
                    }
                    continue;
                }
                let mut state = routes.lock().unwrap();
                if let Some(id) = message["id"].as_u64() {
                    if let Some(tx) = state.replies.remove(&id) {
                        let _ = tx.send(message);
                    }
                    continue;
                }
                let params = &message["params"];
                if message["method"] == "account/login/completed"
                    && params["loginId"].as_str() == state.login_id.as_deref()
                {
                    state.login_id = None;
                    if params["success"] != true {
                        state.login_error = Some(
                            params["error"]
                                .as_str()
                                .unwrap_or("O login do Codex falhou.")
                                .to_owned(),
                        );
                    }
                }
                if let Some(tx) = params["threadId"]
                    .as_str()
                    .and_then(|id| state.turns.get(id))
                {
                    let _ = tx.send(message);
                }
            }
            let mut state = routes.lock().unwrap();
            state.closed = true;
            state.replies.clear();
            state.turns.clear();
        });
        let info = rpc.call("initialize", json!({
            "clientInfo": {"name": "jvos", "title": "JARVIS OS", "version": env!("CARGO_PKG_VERSION")},
            "capabilities": {"experimentalApi": true}
        })).map_err(|error| format!("Não consegui iniciar o Codex App Server. Confira a instalação do Codex CLI. {error}"))?;
        if !compatible(info["userAgent"].as_str().unwrap_or_default()) {
            return Err("Atualize o Codex CLI para a versão 0.174.0 ou posterior.".into());
        }
        rpc.send(&json!({"method": "initialized"}))?;
        Ok(rpc)
    }

    fn send(&self, message: &Value) -> Result<(), String> {
        let mut stdin = self.stdin.lock().unwrap();
        writeln!(stdin, "{message}")
            .and_then(|()| stdin.flush())
            .map_err(|error| format!("Falha ao comunicar com o Codex: {error}"))
    }

    fn call(&self, method: &str, params: Value) -> Result<Value, String> {
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = mpsc::channel();
        {
            let mut routes = self.routes.lock().unwrap();
            if routes.closed {
                return Err("O Codex encerrou a conexão.".into());
            }
            routes.replies.insert(id, tx);
        }
        let response = self
            .send(&json!({"id": id, "method": method, "params": params}))
            .and_then(|()| {
                rx.recv_timeout(RPC_TIMEOUT).map_err(|error| match error {
                    mpsc::RecvTimeoutError::Timeout => {
                        format!("O Codex demorou para responder ({method}).")
                    }
                    mpsc::RecvTimeoutError::Disconnected => "O Codex encerrou a conexão.".into(),
                })
            });
        self.routes.lock().unwrap().replies.remove(&id);
        let message = response?;
        if let Some(error) = message.get("error") {
            return Err(error["message"]
                .as_str()
                .unwrap_or("O Codex recusou a solicitação.")
                .to_owned());
        }
        message
            .get("result")
            .cloned()
            .ok_or_else(|| format!("Resposta inválida do Codex ({method})."))
    }

    fn stop(&self) {
        let mut child = self.child.lock().unwrap();
        if matches!(child.try_wait(), Ok(None)) {
            crate::git::kill_tree(&mut child);
        }
        let _ = child.wait();
    }
}

impl Drop for Rpc {
    fn drop(&mut self) {
        self.stop();
    }
}

fn executable() -> Option<PathBuf> {
    let candidates = std::env::var_os("PATH")
        .into_iter()
        .flat_map(|value| std::env::split_paths(&value).collect::<Vec<_>>())
        .map(|path| path.join("codex.exe"))
        .chain(std::env::var_os("LOCALAPPDATA").map(|path| {
            PathBuf::from(path)
                .join("Programs")
                .join("OpenAI")
                .join("Codex")
                .join("bin")
                .join("codex.exe")
        }));
    candidates
        .into_iter()
        .find(|path| path.is_absolute() && path.is_file())
}

fn compatible(user_agent: &str) -> bool {
    let Some(version) = user_agent
        .split_whitespace()
        .next()
        .and_then(|part| part.split_once('/'))
        .map(|(_, version)| version)
    else {
        return false;
    };
    let mut numbers = version.split(['.', '-', '+']).map(str::parse::<u32>);
    matches!((numbers.next(), numbers.next(), numbers.next()),
        (Some(Ok(major)), Some(Ok(minor)), Some(Ok(patch))) if (major, minor, patch) >= (0, 174, 0))
}

#[derive(Default)]
struct ActiveTurn {
    ids: Option<(String, String)>,
    cancelled: bool,
    rpc: Option<Arc<Rpc>>,
}

pub struct Codex {
    home: PathBuf,
    folder: Folder,
    server: Option<mcp::Server>,
    rpc: Mutex<Option<Arc<Rpc>>>,
    active: Mutex<HashMap<String, ActiveTurn>>,
    selection: Mutex<Option<Choice>>,
    models: Mutex<Vec<Model>>,
}

impl Codex {
    pub fn new(home: PathBuf, folder: Folder, server: Option<mcp::Server>) -> Self {
        Self {
            home,
            folder,
            server,
            rpc: Mutex::default(),
            active: Mutex::default(),
            selection: Mutex::default(),
            models: Mutex::default(),
        }
    }

    pub fn choice(&self) -> Option<Choice> {
        self.selection.lock().unwrap().clone()
    }

    pub(crate) fn model_metadata(&self, id: &str) -> (String, Option<String>) {
        self.models.lock().unwrap().iter().find(|model| model.id == id)
            .map_or_else(|| (id.to_owned(), None), |model| (model.label.clone(), model.default_reasoning.clone()))
    }

    pub fn choose(&self, choice: Choice) -> Result<(), String> {
        match &choice {
            Choice::Claude => self.close(),
            Choice::Codex { model } => {
                if self.server.is_none() {
                    return Err("As ferramentas do JARVIS não iniciaram. Reabra o app ou escolha Claude Code.".into());
                }
                let status = self.status()?;
                if !status.signed_in || !status.models.iter().any(|item| item.id == *model) {
                    return Err("Entre no Codex e escolha um modelo disponível.".into());
                }
            }
        }
        *self.selection.lock().unwrap() = Some(choice);
        Ok(())
    }

    fn connect(&self) -> Result<Arc<Rpc>, String> {
        let mut slot = self.rpc.lock().unwrap();
        if let Some(rpc) = slot.as_ref() {
            if !rpc.routes.lock().unwrap().closed {
                return Ok(rpc.clone());
            }
        }
        let rpc = Rpc::spawn(&self.home, self.server.as_ref(), None)?;
        *slot = Some(rpc.clone());
        Ok(rpc)
    }

    pub fn warm(&self) -> Result<(), String> {
        self.connect().map(|_| ())
    }

    pub fn status(&self) -> Result<Status, String> {
        let rpc = self.connect()?;
        let account = rpc.call("account/read", json!({"refreshToken": false}))?;
        let signed_in = account["account"]["type"] == "chatgpt";
        let login_error = rpc.routes.lock().unwrap().login_error.take();
        let mut models = Vec::new();
        let mut cursor = Value::Null;
        if signed_in {
            loop {
                let page = rpc.call(
                    "model/list",
                    json!({"limit": 100, "includeHidden": false, "cursor": cursor}),
                )?;
                models.extend(
                    page["data"]
                        .as_array()
                        .into_iter()
                        .flatten()
                        .filter_map(|item| {
                            if item["hidden"] == true
                                || item["inputModalities"]
                                    .as_array()
                                    .is_some_and(|modes| !modes.iter().any(|mode| mode == "text"))
                            {
                                return None;
                            }
                            let id = item["model"].as_str()?;
                            Some(Model {
                                id: id.into(),
                                label: item["displayName"].as_str().unwrap_or(id).into(),
                                recommended: item["isDefault"] == true,
                                reasoning_efforts: item["supportedReasoningEfforts"].as_array().into_iter().flatten()
                                    .filter_map(|entry| entry["reasoningEffort"].as_str().map(str::to_owned)).collect(),
                                default_reasoning: item["defaultReasoningEffort"].as_str().map(str::to_owned),
                            })
                        }),
                );
                let next = &page["nextCursor"];
                if next.is_null() || *next == cursor {
                    break;
                }
                cursor = next.clone();
            }
        }
        *self.models.lock().unwrap() = models.clone();
        Ok(Status {
            signed_in,
            models,
            login_error,
        })
    }

    pub fn login(&self) -> Result<(), String> {
        self.cancel_login()?;
        let rpc = self.connect()?;
        let login = rpc.call(
            "account/login/start",
            json!({"type": "chatgpt", "useHostedLoginSuccessPage": true}),
        )?;
        let url = login["authUrl"]
            .as_str()
            .ok_or("O Codex não retornou um endereço de login.")?;
        if !(url.starts_with("https://auth.openai.com/") || url.starts_with("https://chatgpt.com/"))
        {
            return Err("O Codex retornou um endereço de login inválido.".into());
        }
        rpc.routes.lock().unwrap().login_id = login["loginId"].as_str().map(str::to_owned);
        if let Err(error) = crate::launcher::open_url(url) {
            let _ = self.cancel_login();
            return Err(error);
        }
        Ok(())
    }

    pub fn cancel_login(&self) -> Result<(), String> {
        let Some(rpc) = self.rpc.lock().unwrap().clone() else {
            return Ok(());
        };
        let login_id = {
            let mut routes = rpc.routes.lock().unwrap();
            routes.login_error = None;
            routes.login_id.take()
        };
        if let Some(login_id) = login_id {
            rpc.call("account/login/cancel", json!({"loginId": login_id}))?;
        }
        Ok(())
    }

    pub fn ask(
        &self,
        conversation: &str,
        text: &str,
        session: Option<String>,
        model: &str,
        reasoning: Option<&str>,
        prompt: &str,
        agent_tools: Option<AgentTools>,
        attachments: &crate::agent_artifacts::Attachments,
        channel: Channel<AssistantEvent>,
    ) -> Result<(), String> {
        if text.trim().is_empty() {
            return Err("Pergunta vazia".into());
        }
        {
            let mut active = self.active.lock().unwrap();
            if active.contains_key(conversation) {
                return Err("Ainda estou respondendo.".into());
            }
            if active.len() >= MAX_ANSWERING {
                return Err("Já estou respondendo em 5 conversas. Espere uma terminar.".into());
            }
            active.insert(conversation.into(), ActiveTurn::default());
        }
        let reasoning = reasoning.map(str::to_owned).or_else(|| {
            agent_tools?;
            self.model_metadata(model).1
        });
        let result = self.run_turn(conversation, attachments.codex(text.trim()), session, model, reasoning.as_deref(), prompt, agent_tools, &channel);
        let cancelled = self
            .active
            .lock()
            .unwrap()
            .remove(conversation)
            .is_some_and(|turn| turn.cancelled);
        let (text, error, interrupted) = match result {
            Ok(outcome) => outcome,
            Err(error) => (String::new(), Some(error), false),
        };
        let cancelled = cancelled || interrupted;
        let _ = channel.send(AssistantEvent::Done {
            text,
            error: if cancelled { None } else { error },
            cancelled,
        });
        Ok(())
    }

    fn run_turn(
        &self,
        conversation: &str,
        input: Value,
        session: Option<String>,
        model: &str,
        reasoning: Option<&str>,
        prompt: &str,
        agent_tools: Option<AgentTools>,
        channel: &Channel<AssistantEvent>,
    ) -> Result<(String, Option<String>, bool), String> {
        crate::codex_files::prepare(&self.folder)?;
        let rpc = if let Some(tools) = agent_tools.filter(|tools| !tools.full_access()) {
            let server = self.server.as_ref().ok_or("As ferramentas deste agente não estão disponíveis.")?;
            Rpc::spawn(&self.home, Some(&server.scoped(tools)), Some(tools))?
        } else {
            self.connect()?
        };
        let full_access = agent_tools.is_some_and(AgentTools::full_access);
        let cwd = if full_access { &self.folder.root } else { &self.home };
        let (environments, sandbox, policy) = access(full_access, cwd);
        let mut params = json!({
            "model": model, "cwd": cwd, "approvalPolicy": "never", "sandbox": sandbox,
            "developerInstructions": prompt, "serviceName": "jvos"
        });
        let mut thread = None;
        if let Some(id) = session.filter(|id| valid_thread_id(id)) {
            params["threadId"] = json!(id);
            params["excludeTurns"] = json!(true);
            match rpc.call("thread/resume", params.clone()) {
                Ok(result) => thread = Some(result),
                Err(error) if missing_thread(&error) => {}
                Err(error) => return Err(error),
            }
            params.as_object_mut().unwrap().remove("threadId");
            params.as_object_mut().unwrap().remove("excludeTurns");
        }
        let thread = match thread {
            Some(thread) => thread,
            None => {
                params["environments"] = environments.clone();
                rpc.call("thread/start", params)?
            }
        };
        let thread_id = thread["thread"]["id"]
            .as_str()
            .ok_or("O Codex não retornou a conversa.")?;
        let _ = channel.send(AssistantEvent::Session {
            id: thread_id.to_owned(),
        });
        let (tx, rx) = mpsc::channel();
        rpc.routes
            .lock()
            .unwrap()
            .turns
            .insert(thread_id.into(), tx);
        let result = (|| {
            if self.active.lock().unwrap()[conversation].cancelled {
                return Ok((String::new(), None, true));
            }
            let mut turn_params = json!({
                "threadId": thread_id, "model": model, "environments": environments,
                "approvalPolicy": "never", "sandboxPolicy": policy,
                "input": input
            });
            if agent_tools.is_some() {
                // A loaded session can ignore new instructions passed to thread/resume.
                turn_params["collaborationMode"] = json!({
                    "mode": "default",
                    "settings": {"model": model, "reasoning_effort": reasoning, "developer_instructions": prompt}
                });
            }
            let result = rpc.call("turn/start", turn_params)?;
            let turn_id = result["turn"]["id"]
                .as_str()
                .ok_or("O Codex não retornou o identificador da resposta.")?;
            let cancelled = {
                let mut active = self.active.lock().unwrap();
                let turn = active.get_mut(conversation).expect("admitted turn");
                turn.ids = Some((thread_id.into(), turn_id.into()));
                turn.rpc = Some(rpc.clone());
                turn.cancelled
            };
            if cancelled {
                interrupt(&rpc, thread_id, turn_id)?;
            }
            let mut answer = Answer { full_access, ..Answer::default() };
            loop {
                match rx.recv_timeout(TURN_IDLE_TIMEOUT) {
                    Ok(event) => {
                        if let Some(finished) = answer.event(&event, turn_id, &self.folder, channel)
                        {
                            return Ok(finished);
                        }
                    }
                    Err(mpsc::RecvTimeoutError::Disconnected) => {
                        return Err("O Codex encerrou antes de concluir a resposta.".into());
                    }
                    Err(mpsc::RecvTimeoutError::Timeout) => {
                        let _ = interrupt(&rpc, thread_id, turn_id);
                        return Err("O Codex demorou para concluir a resposta.".into());
                    }
                }
            }
        })();
        rpc.routes.lock().unwrap().turns.remove(thread_id);
        let _ = rpc.call("thread/unsubscribe", json!({"threadId": thread_id}));
        result
    }

    pub fn cancel(&self, conversation: &str) -> Result<(), String> {
        let (ids, rpc) = {
            let mut active = self.active.lock().unwrap();
            let Some(turn) = active.get_mut(conversation) else {
                return Ok(());
            };
            turn.cancelled = true;
            (turn.ids.clone(), turn.rpc.clone())
        };
        if let (Some((thread, turn)), Some(rpc)) = (ids, rpc) {
            interrupt(&rpc, &thread, &turn)?;
        }
        Ok(())
    }

    pub fn forget(&self, id: &str) -> Result<bool, String> {
        if !valid_thread_id(id) {
            return Err("Sessão do Codex inválida.".into());
        }
        match self
            .connect()?
            .call("thread/archive", json!({"threadId": id}))
        {
            Ok(_) => Ok(true),
            Err(error) if missing_thread(&error) => Ok(false),
            Err(error) => Err(error),
        }
    }

    pub fn sleep(&self) -> Sleep {
        let active = self.active.lock().unwrap();
        if !active.is_empty() {
            return Sleep::Busy;
        }
        let Some(rpc) = self.rpc.lock().unwrap().take() else {
            return Sleep::Idle;
        };
        let freed = crate::system::process_memory(rpc.child.lock().unwrap().id()).unwrap_or(0);
        rpc.stop();
        Sleep::Stopped { freed }
    }

    pub fn close(&self) {
        let running: Vec<_> = self.active.lock().unwrap().values().filter_map(|turn| turn.rpc.clone()).collect();
        for rpc in running {
            rpc.stop();
        }
        if let Some(rpc) = self.rpc.lock().unwrap().take() {
            rpc.stop();
        }
    }
}

fn access(full_access: bool, cwd: &Path) -> (Value, &'static str, Value) {
    if full_access {
        (json!([{"environmentId": "local", "cwd": cwd}]), "danger-full-access", json!({"type": "dangerFullAccess"}))
    } else {
        (json!([]), "read-only", json!({"type": "readOnly", "networkAccess": false}))
    }
}

fn valid_thread_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 80
        && id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
}

fn missing_thread(error: &str) -> bool {
    let error = error.to_ascii_lowercase();
    error.contains("no rollout found")
        || error.contains("thread not found")
        || error.contains("no thread found")
}

fn interrupt(rpc: &Rpc, thread: &str, turn: &str) -> Result<(), String> {
    rpc.call(
        "turn/interrupt",
        json!({"threadId": thread, "turnId": turn}),
    )
    .map(|_| ())
}

#[derive(Default)]
struct Answer {
    text: String,
    commentary: std::collections::HashSet<String>,
    full_access: bool,
}

impl Answer {
    fn event(
        &mut self,
        event: &Value,
        turn_id: &str,
        folder: &Folder,
        channel: &Channel<AssistantEvent>,
    ) -> Option<(String, Option<String>, bool)> {
        let params = &event["params"];
        if params["turnId"].as_str().is_some_and(|id| id != turn_id) {
            return None;
        }
        let item = &params["item"];
        let output = match event["method"].as_str()? {
            "item/agentMessage/delta" => {
                if params["itemId"]
                    .as_str()
                    .is_some_and(|id| self.commentary.contains(id))
                {
                    return None;
                }
                let text = params["delta"].as_str()?.to_owned();
                self.text.push_str(&text);
                AssistantEvent::Delta { text }
            }
            "item/started" if item["type"] == "agentMessage" && item["phase"] == "commentary" => {
                self.commentary.insert(item["id"].as_str()?.to_owned());
                return None;
            }
            "item/started"
                if item["type"] == "mcpToolCall" && item["server"] == mcp::SERVER_NAME =>
            {
                AssistantEvent::Tool {
                    name: format!("mcp__jarvis__{}", item["tool"].as_str()?),
                }
            }
            "item/started" if item["type"] == "webSearch" => AssistantEvent::Tool {
                name: "WebSearch".into(),
            },
            "item/started" if self.full_access && item["type"] == "commandExecution" => AssistantEvent::Tool {
                name: "Bash".into(),
            },
            "item/started" if self.full_access && item["type"] == "fileChange" => AssistantEvent::Tool {
                name: "Edit".into(),
            },
            "item/completed" if self.full_access && item["type"] == "agentMessage" && item["phase"] == "commentary" => {
                let text = item["text"].as_str()?.trim();
                if text.is_empty() { return None; }
                AssistantEvent::Tool { name: format!("activity:{}", text.chars().take(480).collect::<String>()) }
            }
            "item/completed" if self.full_access && item["type"] == "fileChange" && item["status"] == "completed" => {
                for change in item["changes"].as_array().into_iter().flatten() {
                    if let Some(path) = change["path"].as_str().and_then(|path| local_event_path(&folder.root, path)) {
                        let _ = channel.send(AssistantEvent::File { path, content: None, done: true });
                    }
                }
                return None;
            }
            "item/completed" if self.full_access && item["type"] == "commandExecution" && item["status"] == "completed" => {
                let cwd = item["cwd"].as_str().map(Path::new).unwrap_or(&folder.root);
                for action in item["commandActions"].as_array().into_iter().flatten().filter(|action| action["type"] == "read") {
                    if let Some(path) = action["path"].as_str().and_then(|path| local_event_path(cwd, path)) {
                        let _ = channel.send(AssistantEvent::Source { path });
                    }
                }
                return None;
            }
            "item/completed"
                if item["type"] == "agentMessage" && item["phase"] == "final_answer" =>
            {
                self.text = item["text"].as_str()?.to_string();
                return None;
            }
            "item/completed"
                if item["type"] == "mcpToolCall"
                    && item["server"] == mcp::SERVER_NAME
                    && item["status"] == "completed"
                    && item["result"]["isError"] != true =>
            {
                if item["tool"] == "show_file" {
                    if !self.full_access { return None; }
                    let path = crate::agents::local_path(item["arguments"]["path"].as_str()?).ok()?;
                    let _ = channel.send(AssistantEvent::File { path: path.display().to_string(), content: None, done: true });
                    return None;
                }
                let path =
                    crate::codex_files::path(folder, item["arguments"]["path"].as_str()?, false)
                        .ok()?
                        .display()
                        .to_string();
                match item["tool"].as_str()? {
                    "jarvis_read_markdown" => AssistantEvent::Source { path },
                    "jarvis_write_markdown" => AssistantEvent::File {
                        path,
                        content: None,
                        done: true,
                    },
                    _ => return None,
                }
            }
            "turn/completed" => {
                let turn = &params["turn"];
                if turn["id"] != turn_id {
                    return None;
                }
                let interrupted = turn["status"] == "interrupted";
                let error = (turn["status"] != "completed" && !interrupted).then(|| {
                    turn["error"]["message"]
                        .as_str()
                        .unwrap_or("O Codex não concluiu a resposta.")
                        .to_owned()
                });
                return Some((std::mem::take(&mut self.text), error, interrupted));
            }
            _ => return None,
        };
        let _ = channel.send(output);
        None
    }
}

fn local_event_path(cwd: &Path, path: &str) -> Option<String> {
    let absolute = cwd.join(path);
    let normalized = crate::workspace::paths::plain(&absolute);
    let text = normalized.to_str()?;
    crate::agents::local_path(text).ok().map(|path| path.display().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn checks_the_app_server_protocol_version() {
        assert!(compatible("jvos/0.174.0 (Windows)"));
        assert!(compatible("jvos/0.180.1"));
        assert!(!compatible("jvos/0.173.2"));
        assert!(!compatible("unknown"));
    }

    #[test]
    fn codex_access_uses_an_explicit_environment_for_contacts_only() {
        let cwd = Path::new("C:\\JARVIS");
        let (environments, sandbox, policy) = access(true, cwd);
        assert_eq!(environments[0]["environmentId"], "local");
        assert_eq!(sandbox, "danger-full-access");
        assert_eq!(policy["type"], "dangerFullAccess");
        let (environments, sandbox, policy) = access(false, cwd);
        assert_eq!(environments, json!([]));
        assert_eq!(sandbox, "read-only");
        assert_eq!(policy["type"], "readOnly");
    }

    #[cfg(windows)]
    #[test]
    fn full_access_streams_activity_and_file_cards() {
        let (sent, events) = mpsc::channel();
        let channel = Channel::new(move |body| {
            let _ = sent.send(body.deserialize::<Value>().unwrap());
            Ok(())
        });
        let folder = Folder::new(PathBuf::from(r"C:\JARVIS"));
        let mut answer = Answer { full_access: true, ..Answer::default() };
        for message in [
            json!({"method":"item/completed","params":{"turnId":"c","item":{"type":"agentMessage","phase":"commentary","text":"Vou preparar o relatório."}}}),
            json!({"method":"item/started","params":{"turnId":"c","item":{"type":"commandExecution"}}}),
            json!({"method":"item/completed","params":{"turnId":"c","item":{"type":"fileChange","status":"completed","changes":[{"path":r"D:\Projetos\relatorio.md"}]}}}),
            json!({"method":"item/completed","params":{"turnId":"c","item":{"type":"mcpToolCall","server":"jarvis","tool":"show_file","status":"completed","arguments":{"path":r"D:\Projetos\figura.png"}}}}),
        ] {
            assert!(answer.event(&message, "c", &folder, &channel).is_none());
        }
        assert_eq!(events.try_iter().collect::<Vec<_>>(), [
            json!({"event":"tool","name":"activity:Vou preparar o relatório."}),
            json!({"event":"tool","name":"Bash"}),
            json!({"event":"file","path":r"D:\Projetos\relatorio.md","content":null,"done":true}),
            json!({"event":"file","path":r"D:\Projetos\figura.png","content":null,"done":true}),
        ]);
    }

    #[test]
    fn streams_only_the_current_turn_and_uses_the_final_message() {
        let (sent, events) = mpsc::channel();
        let channel = Channel::new(move |body| {
            let _ = sent.send(body.deserialize::<Value>().unwrap());
            Ok(())
        });
        let folder = Folder::new(PathBuf::new());
        let mut answer = Answer::default();
        for message in [
            json!({"method":"item/agentMessage/delta","params":{"turnId":"old","delta":"Velho"}}),
            json!({"method":"item/started","params":{"turnId":"current","item":{"type":"agentMessage","phase":"commentary","id":"a"}}}),
            json!({"method":"item/agentMessage/delta","params":{"turnId":"current","itemId":"a","delta":"Comentário"}}),
            json!({"method":"item/agentMessage/delta","params":{"turnId":"current","itemId":"b","delta":"Olá"}}),
            json!({"method":"item/completed","params":{"turnId":"current","item":{"type":"agentMessage","phase":"final_answer","text":"Olá, JARVIS."}}}),
        ] {
            assert!(
                answer
                    .event(&message, "current", &folder, &channel)
                    .is_none()
            );
        }
        assert_eq!(
            events.try_iter().collect::<Vec<_>>(),
            [json!({"event":"delta","text":"Olá"})]
        );
        let complete = json!({"method":"turn/completed","params":{"turn":{"id":"current","status":"completed"}}});
        assert_eq!(
            answer.event(&complete, "current", &folder, &channel),
            Some(("Olá, JARVIS.".into(), None, false))
        );
    }

    #[test]
    fn keeps_interruptions_and_errors_distinct() {
        let channel = Channel::new(|_| Ok(()));
        let folder = Folder::new(PathBuf::new());
        let mut answer = Answer::default();
        let interrupted =
            json!({"method":"turn/completed","params":{"turn":{"id":"a","status":"interrupted"}}});
        assert_eq!(
            answer.event(&interrupted, "a", &folder, &channel),
            Some((String::new(), None, true))
        );
        let failed = json!({"method":"turn/completed","params":{"turn":{"id":"b","status":"failed","error":{"message":"Sem conexão"}}}});
        assert_eq!(
            answer.event(&failed, "b", &folder, &channel),
            Some((String::new(), Some("Sem conexão".into()), false))
        );
    }
}
