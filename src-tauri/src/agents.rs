//! The agents JARVIS writes with the user — `Documentos\JARVIS\Agentes\<name>.md`, in Claude
//! Code's subagent format (YAML frontmatter, then the prompt) — installed as the user's own
//! Claude Code subagents (`~/.claude/agents/`) to run them in a jv_sh tab.

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::assistant::Folder;
use crate::workspace::{self, FileContent, paths::{self, Root}, text::{Encoding, Eol}};

/// Windows local filesystem paths that can be passed to the Explorer file selector.
pub fn local_path(text: &str) -> Result<&Path, String> {
    let path = Path::new(text);
    let mut parts = path.components();
    let disk = matches!(parts.next(), Some(std::path::Component::Prefix(prefix))
        if matches!(prefix.kind(), std::path::Prefix::Disk(_)));
    if !disk || !matches!(parts.next(), Some(std::path::Component::RootDir))
        || !parts.all(|part| matches!(part, std::path::Component::Normal(name)
            if name.to_str().is_some_and(|name| !name.contains([':', '"']) && !name.chars().any(char::is_control))))
        || path.file_name().is_none()
    {
        return Err("Informe o caminho absoluto de um arquivo local.".into());
    }
    Ok(path)
}

/// Which agents JARVIS installed: only those it may replace.
const RECORD: &str = ".instalados.json";
const CONTACT_FILE: &str = ".contato.json";
const IDENTITY_FILE: &str = ".identidade.json";
const TOOLS_FILE: &str = ".ferramentas.json";
const MODEL_FILE: &str = ".modelo.json";
const ARCHIVE: &str = ".excluidos";
static AGENT_CREATION: std::sync::Mutex<()> = std::sync::Mutex::new(());

/// A name Claude Code takes for a subagent (and a safe file name).
pub fn valid_name(name: &str) -> bool {
    (1..=64).contains(&name.len()) && name.starts_with(|c: char| c.is_ascii_lowercase() || c.is_ascii_digit()) && name.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
}

/// The frontmatter's `key: value` lines (a value may be quoted); None without a frontmatter.
pub fn frontmatter(text: &str) -> Option<Vec<(String, String)>> {
    let mut lines = text.trim_start_matches('\u{feff}').lines();
    if lines.next()?.trim() != "---" {
        return None;
    }
    let mut fields = Vec::new();
    for line in lines {
        if line.trim() == "---" {
            return Some(fields);
        }
        if let Some((key, value)) = line.split_once(':')
            && !key.starts_with([' ', '\t', '-'])
        {
            let value = value.trim().trim_matches(|c| c == '"' || c == '\'').to_string();
            fields.push((key.trim().to_string(), value));
        }
    }
    None
}

/// What keeps a draft from being installed, in the user's words (empty: ready).
pub fn problems(name: &str, text: &str) -> Vec<String> {
    let mut found = Vec::new();
    if !valid_name(name) {
        found.push(format!("O nome \"{name}\" deve ter só letras minúsculas, números e hífens"));
    }
    let Some(fields) = frontmatter(text) else {
        found.push("Falta o cabeçalho (frontmatter) entre linhas ---".into());
        return found;
    };
    let field = |key: &str| fields.iter().find(|(name, _)| name == key).map(|(_, value)| value.as_str());
    match field("name") {
        Some(value) if value == name => {}
        Some(value) => found.push(format!("O cabeçalho diz name: {value}, mas o arquivo é {name}.md")),
        None => found.push("Falta o campo name no cabeçalho".into()),
    }
    if field("description").is_none_or(str::is_empty) {
        found.push("Falta a descrição (description) no cabeçalho".into());
    }
    let prompt = text.splitn(3, "---").nth(2).unwrap_or_default();
    if prompt.trim().is_empty() {
        found.push("Falta o prompt do agente depois do cabeçalho".into());
    }
    found
}

/// The user's Claude Code subagents folder.
pub fn user_agents_dir() -> Option<PathBuf> {
    let config = std::env::var_os("CLAUDE_CONFIG_DIR")
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("USERPROFILE").map(|home| Path::new(&home).join(".claude")))?;
    Some(config.join("agents"))
}

pub fn draft_path(folder: &Folder, name: &str) -> PathBuf {
    folder.agents.join(format!("{name}.md"))
}

/// The drafts in Agentes, by name.
pub fn drafts(folder: &Folder) -> Vec<String> {
    let mut names: Vec<String> = std::fs::read_dir(&folder.agents)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|entry| entry.file_name().to_str()?.strip_suffix(".md").map(str::to_string))
        .filter(|name| valid_name(name))
        .collect();
    names.sort();
    names
}

fn read_record(folder: &Folder) -> BTreeSet<String> {
    std::fs::read_to_string(folder.agents.join(RECORD)).ok().and_then(|text| serde_json::from_str(&text).ok()).unwrap_or_default()
}

fn archived(folder: &Folder, name: &str) -> bool {
    valid_name(name) && std::fs::symlink_metadata(folder.agents.join(ARCHIVE).join(name)).is_ok()
}

/// Copies the draft to the user's subagents; an agent of the same name that JARVIS did not
/// install is never replaced. Returns where it went.
pub fn install(folder: &Folder, name: &str) -> Result<PathBuf, String> {
    install_into(folder, name, &user_agents_dir().ok_or("Pasta do Claude Code não encontrada")?)
}

fn install_into(folder: &Folder, name: &str, agents: &Path) -> Result<PathBuf, String> {
    let _creation = AGENT_CREATION.lock().map_err(|error| error.to_string())?;
    if archived(folder, name) {
        return Err("Esse identificador está reservado para um agente excluído.".into());
    }
    if local_definition(folder, name).is_some() {
        return Err("Já existe um contato com esse identificador. Escolha outro nome.".into());
    }
    let text = std::fs::read_to_string(draft_path(folder, name)).map_err(|_| format!("Não achei Agentes\\{name}.md"))?;
    if let Some(problem) = problems(name, &text).into_iter().next() {
        return Err(problem);
    }
    let target = agents.join(format!("{name}.md"));
    let mut record = read_record(folder);
    if target.exists() && !record.contains(name) {
        return Err(format!("Você já tem um agente \"{name}\" no Claude Code: escolha outro nome"));
    }
    std::fs::create_dir_all(agents).map_err(|error| error.to_string())?;
    std::fs::write(&target, text).map_err(|error| format!("Falha ao instalar o agente: {error}"))?;
    record.insert(name.to_string());
    let _ = std::fs::write(folder.agents.join(RECORD), serde_json::to_string_pretty(&record).unwrap_or_default());
    Ok(target)
}

/// An agent the user can talk to in the chat.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Contact {
    pub name: String,
    pub description: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub display_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub terminal_available: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub avatar: Option<u8>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub avatar_image: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContactInput {
    id: String,
    display_name: String,
    description: String,
    soul: String,
    memory: String,
    #[serde(default)]
    avatar: u8,
    avatar_image: Option<String>,
}

#[derive(Deserialize, Serialize)]
struct LocalDefinition {
    description: String,
    #[serde(default)]
    avatar: u8,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    avatar_image: Option<String>,
}

fn local_definition(folder: &Folder, name: &str) -> Option<LocalDefinition> {
    definition(folder, name, CONTACT_FILE)
}

fn definition(folder: &Folder, name: &str, file: &str) -> Option<LocalDefinition> {
    let (root, rel, exists) = contact_file(folder, name, file).ok()?;
    if !exists { return None; }
    let path = paths::resolve(&root, &rel).ok()?;
    serde_json::from_slice(&std::fs::read(path).ok()?).ok()
}

pub fn create_contact(folder: &Folder, input: ContactInput) -> Result<Contact, String> {
    use std::fs;
    let display_name = checked_profile_text(ProfileField::Name, &input.display_name)?;
    let soul = checked_profile_text(ProfileField::Soul, &input.soul)?;
    let memory = checked_profile_text(ProfileField::Memory, &input.memory)?;
    if soul.trim().is_empty() {
        return Err("Escreva as instruções iniciais em Soul.".into());
    }
    let definition = checked_definition(&input)?;
    if !valid_name(&input.id) || input.id.len() > 48 {
        return Err("Identificador de agente inválido.".into());
    }
    let definition_json = serde_json::to_string_pretty(&definition).map_err(|error| error.to_string())?;
    let _creation = AGENT_CREATION.lock().map_err(|error| error.to_string())?;
    fs::create_dir_all(&folder.agents).map_err(|error| error.to_string())?;
    let root = Root::new(&folder.agents.to_string_lossy())?;
    let installed = read_record(folder);
    let (name, dir) = (1..=10000).find_map(|number| {
        let name = if number == 1 { input.id.clone() } else { format!("{}-{number}", input.id) };
        if paths::validate_name(&name).is_err() || installed.contains(&name) || archived(folder, &name) {
            return None;
        }
        match fs::symlink_metadata(draft_path(folder, &name)) {
            Ok(_) => return None,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => (),
            Err(error) => return Some(Err(error.to_string())),
        }
        let dir = root.canonical.join(&name);
        match fs::create_dir(&dir) {
            Ok(()) => Some(Ok((name, dir))),
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => None,
            Err(error) => Some(Err(error.to_string())),
        }
    }).ok_or("Não encontrei um identificador disponível para o agente.")??;

    let mut files = vec![
        (ProfileField::Name.file(), display_name),
        (ProfileField::Soul.file(), soul),
        (ProfileField::Memory.file(), memory),
        (".contato.tmp", definition_json.as_str()),
    ];
    let avatar_file = definition.avatar_image.as_deref().map(avatar_file);
    if let (Some(file), Some(image)) = (avatar_file.as_deref(), input.avatar_image.as_deref()) {
        files.push((file, image));
    }
    // Publish only after all profile files exist.
    let mut created = Vec::new();
    let written = (|| -> std::io::Result<()> {
        use std::io::Write;
        for (file, contents) in files {
            let path = dir.join(file);
            let mut handle = fs::File::create_new(&path)?;
            created.push(path);
            handle.write_all(contents.as_bytes())?;
        }
        fs::rename(dir.join(".contato.tmp"), dir.join(CONTACT_FILE))
    })();
    if let Err(error) = written {
        for file in created { let _ = fs::remove_file(file); }
        let _ = fs::remove_dir(&dir);
        return Err(format!("Não consegui criar o agente: {error}"));
    }
    Ok(Contact { name, description: definition.description, display_name: Some(display_name.into()), terminal_available: Some(false), avatar: avatar_variant(definition.avatar), avatar_image: definition.avatar_image })
}

fn avatar_variant(value: u8) -> Option<u8> {
    (1..=5).contains(&value).then_some(value)
}

fn checked_definition(input: &ContactInput) -> Result<LocalDefinition, String> {
    let description = input.description.trim();
    if description.encode_utf16().count() > 240 || description.chars().any(char::is_control) {
        return Err("Informe uma descrição de até 240 caracteres em uma linha.".into());
    }
    if input.avatar > 5 {
        return Err("Avatar inválido.".into());
    }
    let avatar_image = input.avatar_image.as_deref().filter(|image| !image.is_empty()).map(crate::agent_avatar::validate).transpose()?;
    Ok(LocalDefinition { description: description.into(), avatar: input.avatar, avatar_image })
}

fn avatar_file(revision: &str) -> String {
    format!(".avatar-{revision}.txt")
}

fn valid_avatar_revision(value: &str) -> bool {
    value.len() == 64 && value.bytes().all(|byte| byte.is_ascii_hexdigit())
}

pub fn read_avatar(folder: &Folder, name: &str, revision: &str) -> Result<String, String> {
    use std::io::Read;
    if !valid_avatar_revision(revision) || archived(folder, name) {
        return Err("Avatar indisponível.".into());
    }
    let (root, rel, _) = contact_file(folder, name, &avatar_file(revision))?;
    let path = paths::resolve(&root, &rel)?;
    let mut contents = String::new();
    std::fs::File::open(path).map_err(|error| error.to_string())?
        .take(crate::agent_avatar::MAX_DATA_URI as u64 + 1)
        .read_to_string(&mut contents).map_err(|error| error.to_string())?;
    if contents.len() <= crate::agent_avatar::MAX_DATA_URI
        && crate::agent_avatar::validate(&contents).is_ok_and(|actual| actual == revision)
    {
        Ok(contents)
    } else {
        Err("Avatar indisponível.".into())
    }
}

fn remove_avatar(folder: &Folder, name: &str, revision: &str) {
    if valid_avatar_revision(revision)
        && let Ok((root, rel, true)) = contact_file(folder, name, &avatar_file(revision))
        && let Ok(path) = paths::resolve(&root, &rel)
    {
        let _ = std::fs::remove_file(path);
    }
}

pub fn edit_contact(folder: &Folder, input: ContactInput) -> Result<Contact, String> {
    let _creation = AGENT_CREATION.lock().map_err(|error| error.to_string())?;
    let name = &input.id;
    let existing = profile(folder, name)?;
    let display_name = checked_profile_text(ProfileField::Name, &input.display_name)?;
    let soul = checked_profile_text(ProfileField::Soul, &input.soul)?;
    let memory = checked_profile_text(ProfileField::Memory, &input.memory)?;
    let mut metadata = checked_definition(&input)?;
    let local = local_definition(folder, name).is_some();
    let file = if local { CONTACT_FILE } else { IDENTITY_FILE };
    let old_avatar = definition(folder, name, file).and_then(|old| old.avatar_image);
    if input.avatar_image.is_none() {
        metadata.avatar_image = old_avatar.clone();
    }
    let (root, rel, exists) = contact_file(folder, name, file)?;
    let stamp = if exists {
        match workspace::read(&root, &rel)? {
            FileContent::Text { stamp, .. } => Some(stamp),
            _ => return Err("Não consegui ler os dados de identidade do agente.".into()),
        }
    } else { None };
    let value = serde_json::to_string_pretty(&metadata).map_err(|error| error.to_string())?;
    let mut applied = Vec::new();
    let new_avatar = metadata.avatar_image.as_deref().filter(|revision| Some(*revision) != old_avatar.as_deref());
    let result = (|| -> Result<(), String> {
        if let (Some(revision), Some(image)) = (new_avatar, input.avatar_image.as_deref()) {
            let (root, rel, _) = contact_file(folder, name, &avatar_file(revision))?;
            workspace::write(&root, &rel, image, Encoding::Utf8, Eol::Lf, None)?;
        }
        for (field, before, after) in [
            (ProfileField::Name, existing.display_name.as_str(), display_name),
            (ProfileField::Soul, existing.soul.as_str(), soul),
            (ProfileField::Memory, existing.memory.as_str(), memory),
        ] {
            if before != after {
                save_profile(folder, name, field, after)?;
                applied.push((field, before));
            }
        }
        workspace::write(&root, &rel, &value, Encoding::Utf8, Eol::Lf, stamp)?;
        Ok(())
    })();
    if let Err(error) = result {
        if let Some(revision) = new_avatar { remove_avatar(folder, name, revision); }
        let mut recovery_failed = false;
        for (field, before) in applied.into_iter().rev() {
            recovery_failed |= save_profile(folder, name, field, before).is_err();
        }
        return Err(if recovery_failed {
            format!("{error} Parte das alterações foi gravada. Reabra o perfil para ver o estado atual.")
        } else { error });
    }
    if let Some(previous) = old_avatar.as_deref().filter(|revision| Some(*revision) != metadata.avatar_image.as_deref()) {
        remove_avatar(folder, name, previous);
    }
    let terminal_available = if local || !tools(folder, name).is_ok_and(AgentTools::full_access) { Some(false) } else { None };
    Ok(Contact { name: name.to_owned(), description: metadata.description, display_name: Some(display_name.into()), terminal_available, avatar: avatar_variant(metadata.avatar), avatar_image: metadata.avatar_image })
}

pub fn archive_contact(folder: &Folder, name: &str) -> Result<(), String> {
    use std::fs;
    let _creation = AGENT_CREATION.lock().map_err(|error| error.to_string())?;
    if archived(folder, name) {
        return Ok(());
    }
    contact_instructions(folder, name)?;
    let (root, _, _) = contact_file(folder, name, CONTACT_FILE)?;
    let archive = root.canonical.join(ARCHIVE);
    fs::create_dir_all(&archive).map_err(|error| error.to_string())?;
    if paths::resolve(&root, ARCHIVE)? != archive {
        return Err("A pasta de agentes excluídos é inválida.".into());
    }
    let from = root.canonical.join(name);
    let target = archive.join(name);
    if from.is_dir() {
        fs::rename(from, target)
    } else {
        fs::create_dir(target)
    }.map_err(|error| format!("Não consegui arquivar o agente: {error}"))
}

/// Local contacts and installed Claude agents with valid drafts.
pub fn contacts(folder: &Folder) -> Vec<Contact> {
    let installed = read_record(folder);
    let mut contacts: Vec<_> = installed.iter()
        .filter_map(|name| {
            if archived(folder, name) { return None; }
            let text = std::fs::read_to_string(draft_path(folder, name)).ok()?;
            if !problems(name, &text).is_empty() {
                return None;
            }
            let mut description = frontmatter(&text)?.into_iter().find(|(key, _)| key == "description")?.1;
            let mut avatar = None;
            let mut avatar_image = None;
            if let Some(identity) = definition(folder, name, IDENTITY_FILE) {
                description = identity.description;
                avatar = avatar_variant(identity.avatar);
                avatar_image = identity.avatar_image;
            }
            let display_name = read_profile_file(folder, name, ProfileField::Name).ok().flatten()
                .filter(|label| !label.trim().is_empty());
            let terminal_available = if tools(folder, name).is_ok_and(AgentTools::full_access) { None } else { Some(false) };
            Some(Contact { name: name.clone(), description, display_name, terminal_available, avatar, avatar_image })
        })
        .collect();
    let local = std::fs::read_dir(&folder.agents).into_iter().flatten().flatten().filter_map(|entry| {
        if !entry.file_type().ok()?.is_dir() { return None; }
        let name = entry.file_name().into_string().ok()?;
        if installed.contains(&name) || archived(folder, &name) { return None; }
        let definition = local_definition(folder, &name)?;
        let display_name = read_profile_file(folder, &name, ProfileField::Name).ok().flatten()
            .filter(|label| !label.trim().is_empty());
        Some(Contact { name, description: definition.description, display_name, terminal_available: Some(false), avatar: avatar_variant(definition.avatar), avatar_image: definition.avatar_image })
    });
    contacts.extend(local);
    contacts.sort_by(|left, right| left.name.cmp(&right.name));
    contacts
}

/// A contact's instructions: its draft, without the header. Its `tools` and `model` are not
/// used: in the chat an agent works with JARVIS's (ADR-0028).
fn contact_instructions(folder: &Folder, name: &str) -> Result<String, String> {
    let unavailable = || format!("O agente \"{name}\" não está disponível");
    if !valid_name(name) || archived(folder, name) {
        return Err(unavailable());
    }
    if !read_record(folder).contains(name) {
        return local_definition(folder, name)
            .map(|_| "Ajude o usuário com as tarefas deste perfil.".into())
            .ok_or_else(unavailable);
    }
    let text = std::fs::read_to_string(draft_path(folder, name)).map_err(|_| unavailable())?;
    if !problems(name, &text).is_empty() {
        return Err(unavailable());
    }
    Ok(text.splitn(3, "---").nth(2).unwrap_or_default().trim().to_string())
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ProfileField { Name, Soul, Memory }

impl ProfileField {
    fn file(self) -> &'static str {
        match self {
            Self::Name => "display-name.txt",
            Self::Soul => "soul.md",
            Self::Memory => "memory.md",
        }
    }

    fn limit(self) -> usize {
        match self { Self::Name => 80, _ => 6000 }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentProfile {
    display_name: String,
    soul: String,
    memory: String,
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentTools {
    pub browser: bool,
    pub read_files: bool,
    pub write_files: bool,
    pub system_status: bool,
    pub productivity: bool,
    pub terminal: bool,
    #[serde(default = "default_grill_me")]
    pub grill_me: bool,
}

fn default_grill_me() -> bool { true }

impl Default for AgentTools {
    fn default() -> Self {
        Self::from_scope(31, true)
    }
}

impl AgentTools {
    pub fn from_scope(mask: u8, terminal: bool) -> Self {
        Self {
            browser: mask & 1 != 0,
            read_files: mask & 2 != 0,
            write_files: mask & 4 != 0,
            system_status: mask & 8 != 0,
            productivity: mask & 16 != 0,
            terminal,
            grill_me: true,
        }
    }

    pub fn scope(self) -> u8 {
        u8::from(self.browser) | u8::from(self.read_files) << 1 | u8::from(self.write_files) << 2
            | u8::from(self.system_status) << 3 | u8::from(self.productivity) << 4
    }

    pub fn full_access(self) -> bool {
        self.terminal && self.scope() == 31
    }

    pub fn allows_mcp(self, tool: &str) -> bool {
        match tool {
            "open_url" | "browser_headless" | "weather" | "stocks_quote" => self.browser,
            "jarvis_list_markdown" | "jarvis_read_markdown" => self.read_files,
            "jarvis_write_markdown" => self.write_files,
            "system_status" => self.system_status,
            "reminder_set" | "agenda_add" | "agenda_list" | "agenda_remove" |
            "tasks_add" | "tasks_list" | "tasks_done" | "tasks_remove" => self.productivity,
            _ => false,
        }
    }
}

pub fn tools(folder: &Folder, name: &str) -> Result<AgentTools, String> {
    contact_instructions(folder, name)?;
    let (root, rel, exists) = contact_file(folder, name, TOOLS_FILE)?;
    if !exists {
        if root.canonical.join(&rel).exists() {
            return Err("O caminho das permissões do agente não é um arquivo.".into());
        }
        return Ok(AgentTools::default());
    }
    let path = paths::resolve(&root, &rel)?;
    let value = std::fs::read(path).map_err(|error| error.to_string())?;
    serde_json::from_slice(&value).map_err(|_| "As permissões do agente estão inválidas.".into())
}

pub fn terminal_allowed(folder: &Folder, name: &str) -> Result<bool, String> {
    if archived(folder, name) {
        return Ok(false);
    }
    if contact_instructions(folder, name).is_ok() {
        return tools(folder, name).map(AgentTools::full_access);
    }
    Ok(true)
}

pub fn save_tools(folder: &Folder, name: &str, mut tools: AgentTools) -> Result<AgentTools, String> {
    contact_instructions(folder, name)?;
    tools.terminal = tools.full_access();
    let (root, rel, exists) = contact_file(folder, name, TOOLS_FILE)?;
    let stamp = if exists {
        match workspace::read(&root, &rel)? {
            FileContent::Text { stamp, .. } => Some(stamp),
            _ => return Err("Não consegui ler as permissões do agente.".into()),
        }
    } else { None };
    let value = serde_json::to_string_pretty(&tools).map_err(|error| error.to_string())?;
    workspace::write(&root, &rel, &value, Encoding::Utf8, Eol::Lf, stamp)?;
    Ok(tools)
}

#[derive(Clone, Debug, Default, Deserialize, Eq, PartialEq, Serialize)]
pub struct ModelPreference {
    pub model: Option<String>,
    pub reasoning: Option<String>,
}

#[derive(Clone, Debug, Default, Deserialize, Eq, PartialEq, Serialize)]
pub struct AgentModelSettings {
    pub claude: ModelPreference,
    pub codex: ModelPreference,
}

fn valid_choice(value: &Option<String>, predicate: impl FnOnce(&str) -> bool) -> bool {
    value.as_deref().is_none_or(predicate)
}

impl AgentModelSettings {
    fn validate(&self) -> Result<(), String> {
        let model_id = |id: &str| !id.is_empty() && id.len() <= 120 && id.bytes().all(|byte|
            byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b':'));
        let reasoning_id = |id: &str| !id.is_empty() && id.len() <= 20 && id.bytes().all(|byte|
            byte.is_ascii_lowercase() || matches!(byte, b'-' | b'_'));
        if !valid_choice(&self.claude.model, |id| crate::settings::ASSISTANT_MODELS.contains(&id))
            || !valid_choice(&self.claude.reasoning, |level| matches!(level, "low" | "medium" | "high" | "xhigh" | "max"))
            || !valid_choice(&self.codex.model, model_id)
            || !valid_choice(&self.codex.reasoning, reasoning_id) {
            return Err("Modelo ou nível de raciocínio inválido.".into());
        }
        Ok(())
    }
}

pub fn model_settings(folder: &Folder, name: &str) -> Result<AgentModelSettings, String> {
    contact_instructions(folder, name)?;
    let (root, rel, exists) = contact_file(folder, name, MODEL_FILE)?;
    if !exists {
        return Ok(AgentModelSettings::default());
    }
    let path = paths::resolve(&root, &rel)?;
    let value = std::fs::read(path).map_err(|error| error.to_string())?;
    let settings: AgentModelSettings = serde_json::from_slice(&value).map_err(|_| "As configurações de modelo do agente estão inválidas.")?;
    settings.validate()?;
    Ok(settings)
}

pub fn save_model_settings(folder: &Folder, name: &str, settings: AgentModelSettings) -> Result<AgentModelSettings, String> {
    contact_instructions(folder, name)?;
    settings.validate()?;
    let (root, rel, exists) = contact_file(folder, name, MODEL_FILE)?;
    let stamp = if exists {
        match workspace::read(&root, &rel)? {
            FileContent::Text { stamp, .. } => Some(stamp),
            _ => return Err("Não consegui ler as configurações de modelo.".into()),
        }
    } else { None };
    let value = serde_json::to_string_pretty(&settings).map_err(|error| error.to_string())?;
    workspace::write(&root, &rel, &value, Encoding::Utf8, Eol::Lf, stamp)?;
    Ok(settings)
}

fn contact_file(folder: &Folder, name: &str, file: &str) -> Result<(Root, String, bool), String> {
    if !valid_name(name) { return Err("Agente inválido.".into()); }
    paths::validate_name(name)?;
    let root = Root::new(&folder.agents.to_string_lossy())?;
    let rel = format!("{name}/{file}");
    let dir = root.canonical.join(name);
    let target = dir.join(file);
    for entry in [&dir, &target] {
        match std::fs::symlink_metadata(entry) {
            Ok(metadata) => {
                #[cfg(windows)]
                let is_link = {
                    use std::os::windows::fs::MetadataExt;
                    metadata.file_attributes() & 0x400 != 0
                };
                #[cfg(not(windows))]
                let is_link = metadata.file_type().is_symlink();
                if is_link { return Err("O perfil do agente não pode ser um link.".into()); }
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => (),
            Err(error) => return Err(error.to_string()),
        }
    }
    let exists = target.is_file();
    Ok((root, rel, exists))
}

fn read_profile_file(folder: &Folder, name: &str, field: ProfileField) -> Result<Option<String>, String> {
    let (root, rel, exists) = contact_file(folder, name, field.file())?;
    if !exists { return Ok(None); }
    match workspace::read(&root, &rel)? {
        FileContent::Text { contents, .. } => Ok(Some(contents)),
        _ => Err(format!("Não consegui ler {} como texto.", field.file())),
    }
}

pub fn profile(folder: &Folder, name: &str) -> Result<AgentProfile, String> {
    let instructions = contact_instructions(folder, name)?;
    Ok(AgentProfile {
        display_name: read_profile_file(folder, name, ProfileField::Name)?.filter(|label| !label.trim().is_empty()).unwrap_or_else(|| name.into()),
        soul: read_profile_file(folder, name, ProfileField::Soul)?.unwrap_or(instructions),
        memory: read_profile_file(folder, name, ProfileField::Memory)?.unwrap_or_default(),
    })
}

fn checked_profile_text(field: ProfileField, text: &str) -> Result<&str, String> {
    let text = if matches!(field, ProfileField::Name) { text.trim() } else { text };
    if text.encode_utf16().count() > field.limit() {
        return Err(format!("O limite de {} é {} caracteres.", field.file(), field.limit()));
    }
    if matches!(field, ProfileField::Name) && (text.is_empty() || text.chars().any(char::is_control)) {
        return Err("Informe um nome de exibição em uma linha.".into());
    }
    Ok(text)
}

pub fn save_profile(folder: &Folder, name: &str, field: ProfileField, text: &str) -> Result<String, String> {
    contact_instructions(folder, name)?;
    let text = checked_profile_text(field, text)?;
    let (root, rel, exists) = contact_file(folder, name, field.file())?;
    let (encoding, eol, stamp) = if exists {
        match workspace::read(&root, &rel)? {
            FileContent::Text { encoding, eol, stamp, .. } => (encoding, eol, Some(stamp)),
            _ => return Err(format!("Não consegui gravar {} como texto.", field.file())),
        }
    } else { (Encoding::Utf8, Eol::Lf, None) };
    workspace::write(&root, &rel, text, encoding, eol, stamp)?;
    Ok(text.into())
}

pub fn prompt(folder: &Folder, name: &str) -> Result<String, String> {
    let profile = profile(folder, name)?;
    let soul = if profile.soul.trim().is_empty() { "(Sem instruções personalizadas.)" } else { &profile.soul };
    let mut instructions = format!("## Soul (soul.md)\n{soul}");
    if profile.display_name != name {
        let label: String = profile.display_name.chars().take(80).collect();
        instructions.push_str(&format!("\n\nSeu nome de exibição é {label}."));
    }
    let memory = if profile.memory.trim().is_empty() {
        "(Sem registros nesta versão.)".to_owned()
    } else {
        profile.memory.chars().take(ProfileField::Memory.limit()).collect()
    };
    instructions.push_str(&format!("\n\n## Memória (memory.md)\n{memory}"));
    Ok(instructions)
}

/// Whether the user's Claude Code has the subagent.
pub fn installed(name: &str) -> bool {
    valid_name(name) && user_agents_dir().is_some_and(|dir| dir.join(format!("{name}.md")).is_file())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(windows)]
    #[test]
    fn explorer_file_cards_accept_local_absolute_paths() {
        assert_eq!(local_path(r"C:\Work\Relatório.md"), Ok(Path::new(r"C:\Work\Relatório.md")));
        for invalid in [r"C:arquivo.md", r"..\arquivo.md", r"\\server\share\relatorio.md", r"C:\dir\..\arquivo.md", r"C:\dir\arquivo.md:stream"] {
            assert!(local_path(invalid).is_err(), "{invalid}");
        }
    }

    #[test]
    fn creates_independent_contacts_with_their_own_profiles() {
        let root = std::env::temp_dir().join(format!("jarvis-new-contact-test-{}", std::process::id()));
        let folder = Folder::new(root.clone());
        std::fs::create_dir_all(&folder.agents).unwrap();
        std::fs::write(draft_path(&folder, "analista"), "Rascunho existente").unwrap();

        let input = |soul: &str, memory: &str| ContactInput {
            id: "analista".into(),
            display_name: " Análista ".into(),
            description: "Analisa relatórios".into(),
            soul: soul.into(),
            memory: memory.into(),
            avatar: 0,
            avatar_image: None,
        };
        assert!(create_contact(&folder, input("  ", "")).is_err());
        assert!(contacts(&folder).is_empty());
        let first = create_contact(&folder, input("Analise os dados.", "Use tabela.")).unwrap();
        let second = create_contact(&folder, input("Resuma os dados.", "")).unwrap();
        assert_eq!(first.name, "analista-2");
        assert_eq!(second.name, "analista-3");
        assert_eq!(first.display_name.as_deref(), Some("Análista"));
        assert_eq!(first.terminal_available, Some(false));
        assert!(read_record(&folder).is_empty());
        assert_eq!(contacts(&folder), [first.clone(), second.clone()]);
        assert!(prompt(&folder, &first.name).unwrap().contains("Use tabela."));
        assert!(profile(&folder, &second.name).unwrap().memory.is_empty());

        save_profile(&folder, &first.name, ProfileField::Soul, "Compare os dados.").unwrap();
        assert!(prompt(&folder, &first.name).unwrap().starts_with("## Soul (soul.md)\nCompare os dados."));
        assert!(prompt(&folder, &second.name).unwrap().starts_with("## Soul (soul.md)\nResuma os dados."));
        let updated = edit_contact(&folder, ContactInput {
            id: first.name.clone(),
            description: "Revisa gráficos".into(),
            display_name: "Gráficos".into(),
            avatar: 2,
            ..input("Organize os gráficos.", "Use tabelas.")
        }).unwrap();
        assert_eq!(updated.avatar, Some(2));
        assert_eq!(contacts(&folder)[0], updated);

        let gif = "data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==";
        let update_avatar = |avatar_image| edit_contact(&folder, ContactInput {
            id: first.name.clone(),
            avatar: 2,
            avatar_image,
            ..input("Organize os gráficos.", "Use tabelas.")
        });
        let custom = update_avatar(Some(gif.into())).unwrap();
        let revision = custom.avatar_image.as_deref().unwrap();
        assert_eq!(contacts(&folder)[0].avatar_image.as_deref(), Some(revision));
        assert_eq!(read_avatar(&folder, &first.name, revision).unwrap(), gif);
        assert_eq!(update_avatar(None).unwrap().avatar_image, custom.avatar_image);
        assert!(update_avatar(Some("data:image/svg+xml;base64,PHN2Zy8+".into())).is_err());
        assert!(update_avatar(Some(String::new())).unwrap().avatar_image.is_none());
        assert!(read_avatar(&folder, &first.name, revision).is_err());

        assert!(tools(&folder, &first.name).unwrap().full_access());
        let skill_off = save_tools(&folder, &first.name, AgentTools { grill_me: false, ..AgentTools::default() }).unwrap();
        assert!(!tools(&folder, &first.name).unwrap().grill_me);
        assert!(skill_off.full_access());
        let filtered = save_tools(&folder, &first.name, AgentTools { write_files: false, ..AgentTools::default() }).unwrap();
        assert!(filtered.read_files);
        assert!(!filtered.terminal);
        assert!(!terminal_allowed(&folder, &first.name).unwrap());
        assert_eq!(tools(&folder, &first.name).unwrap(), filtered);
        assert!(tools(&folder, &second.name).unwrap().full_access());
        let preferences = AgentModelSettings {
            claude: ModelPreference { model: Some("opus".into()), reasoning: Some("high".into()) },
            codex: ModelPreference { model: Some("gpt-5.4".into()), reasoning: Some("medium".into()) },
        };
        save_model_settings(&folder, &first.name, preferences.clone()).unwrap();
        assert_eq!(model_settings(&folder, &first.name).unwrap(), preferences);
        assert_eq!(model_settings(&folder, &second.name).unwrap(), AgentModelSettings::default());
        archive_contact(&folder, &first.name).unwrap();
        assert_eq!(contacts(&folder), [second]);
        assert!(prompt(&folder, &first.name).is_err());
        assert_eq!(std::fs::read_to_string(folder.agents.join(ARCHIVE).join(&first.name).join("soul.md")).unwrap(), "Organize os gráficos.");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn contacts_are_the_installed_agents_with_a_valid_draft() {
        let root = std::env::temp_dir().join(format!("jarvis-contacts-test-{}", std::process::id()));
        let folder = Folder::new(root.clone());
        std::fs::create_dir_all(&folder.agents).unwrap();
        let draft = |name: &str, description: &str| format!("---\nname: {name}\ndescription: {description}\n---\nInstruções de {name}.\n");
        std::fs::write(draft_path(&folder, "revisor-pr"), draft("revisor-pr", "Revisa PRs")).unwrap();
        std::fs::write(draft_path(&folder, "analista"), draft("analista", "\"Analisa planilhas\"")).unwrap();
        // Installed but its draft is broken, installed but gone, and a draft never installed.
        std::fs::write(draft_path(&folder, "quebrado"), "sem cabeçalho").unwrap();
        std::fs::write(draft_path(&folder, "rascunho"), draft("rascunho", "Só um rascunho")).unwrap();
        std::fs::write(folder.agents.join(RECORD), r#"["revisor-pr", "quebrado", "sumiu", "analista"]"#).unwrap();

        assert_eq!(
            contacts(&folder),
            [Contact { name: "analista".into(), description: "Analisa planilhas".into(), display_name: None, terminal_available: None, avatar: None, avatar_image: None }, Contact { name: "revisor-pr".into(), description: "Revisa PRs".into(), display_name: None, terminal_available: None, avatar: None, avatar_image: None }]
        );
        assert_eq!(serde_json::to_value(&contacts(&folder)[0]).unwrap(), serde_json::json!({ "name": "analista", "description": "Analisa planilhas" }));
        assert_eq!(prompt(&folder, "revisor-pr"), Ok("## Soul (soul.md)\nInstruções de revisor-pr.\n\n## Memória (memory.md)\n(Sem registros nesta versão.)".into()));
        let legacy = profile(&folder, "revisor-pr").unwrap();
        assert_eq!(legacy.display_name, "revisor-pr");
        assert_eq!(legacy.soul, "Instruções de revisor-pr.");
        assert!(legacy.memory.is_empty());
        save_profile(&folder, "revisor-pr", ProfileField::Name, " Revisora ").unwrap();
        save_profile(&folder, "revisor-pr", ProfileField::Soul, "Revise a documentação.").unwrap();
        save_profile(&folder, "revisor-pr", ProfileField::Memory, "Prefere respostas curtas.").unwrap();
        assert_eq!(std::fs::read_to_string(folder.agents.join("revisor-pr/soul.md")).unwrap(), "Revise a documentação.");
        assert_eq!(std::fs::read_to_string(folder.agents.join("revisor-pr/memory.md")).unwrap(), "Prefere respostas curtas.");
        assert_eq!(contacts(&folder)[1].display_name.as_deref(), Some("Revisora"));
        assert!(prompt(&folder, "revisor-pr").unwrap().contains("Prefere respostas curtas."));
        assert!(prompt(&folder, "revisor-pr").unwrap().starts_with("## Soul (soul.md)\nRevise a documentação."));
        assert_eq!(profile(&folder, "analista").unwrap().soul, "Instruções de analista.");
        assert!(save_profile(&folder, "../x", ProfileField::Soul, "Inacessível").is_err());
        for name in ["quebrado", "sumiu", "rascunho", "Revisor", "../x", ""] {
            assert_eq!(prompt(&folder, name), Err(format!("O agente \"{name}\" não está disponível")), "{name}");
        }
        std::fs::remove_dir_all(root).unwrap();
    }

    const GOOD: &str = "---\nname: revisor-pr\ndescription: \"Revisa pull requests\"\ntools: Read, Grep\nmodel: sonnet\n---\nVocê revisa PRs com cuidado.\n";

    #[test]
    fn names_follow_claude_code() {
        assert!(valid_name("revisor-pr") && valid_name("a1"));
        for bad in ["", "Revisor", "-x", "a b", "a_b", "../x", "ç"] {
            assert!(!valid_name(bad), "{bad}");
        }
    }

    #[test]
    fn reads_the_frontmatter() {
        let fields = frontmatter(GOOD).unwrap();
        assert!(fields.contains(&("description".into(), "Revisa pull requests".into())));
        assert!(fields.contains(&("tools".into(), "Read, Grep".into())));
        assert_eq!(frontmatter("sem cabeçalho"), None);
        assert_eq!(frontmatter("---\nname: x\n"), None);
    }

    #[test]
    fn says_what_is_missing() {
        assert!(problems("revisor-pr", GOOD).is_empty());
        assert_eq!(problems("outro", GOOD).len(), 1);
        let bare = problems("x", "---\nname: x\n---\n");
        assert_eq!(bare.len(), 2, "{bare:?}");
        assert_eq!(problems("x", "só texto").len(), 1);
    }

    #[test]
    fn installs_but_never_replaces_an_agent_of_the_user() {
        let root = std::env::temp_dir().join(format!("jarvis-agents-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let folder = Folder::new(root.join("JARVIS"));
        let agents = root.join("claude").join("agents");
        std::fs::create_dir_all(&folder.agents).unwrap();
        std::fs::write(draft_path(&folder, "revisor-pr"), GOOD).unwrap();

        let target = install_into(&folder, "revisor-pr", &agents).unwrap();
        assert_eq!(std::fs::read_to_string(&target).unwrap(), GOOD);
        // JARVIS's own: updated again.
        assert!(install_into(&folder, "revisor-pr", &agents).is_ok());

        std::fs::write(agents.join("meu.md"), "do usuário").unwrap();
        std::fs::write(draft_path(&folder, "meu"), GOOD.replace("revisor-pr", "meu")).unwrap();
        assert!(install_into(&folder, "meu", &agents).is_err());
        assert_eq!(std::fs::read_to_string(agents.join("meu.md")).unwrap(), "do usuário");
        assert!(install_into(&folder, "nenhum", &agents).is_err());
        let _ = std::fs::remove_dir_all(&root);
    }
}
