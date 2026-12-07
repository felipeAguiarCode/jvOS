use std::fs::{self, OpenOptions};
use std::io::{ErrorKind, Write};
use std::path::{Path, PathBuf};

use crate::workspace::{MAX_TEXT_BYTES, paths::{self, Root}};

pub const DIRECTORY: &str = ".inbox";
const DEFAULT_TITLE: &str = "Nota do agente";

/// The first whitespace separates the command. The remaining indentation belongs to Markdown.
pub fn command(text: &str) -> Option<&str> {
    let text = text.trim_start();
    let rest = text.strip_prefix("/notas").or_else(|| text.strip_prefix("/note"))?;
    after_separator(rest)
}

fn after_separator(rest: &str) -> Option<&str> {
    match rest.chars().next() {
        None => Some(""),
        Some(ch) if ch.is_whitespace() => Some(rest.strip_prefix("\r\n").unwrap_or(&rest[ch.len_utf8()..])),
        _ => None,
    }
}

fn named_note(body: &str) -> Option<(&str, &str)> {
    let (name, rest) = body.trim_start().strip_prefix('<')?.split_once('>')?;
    if name.contains(['<', '\r', '\n']) {
        return None;
    }
    let name = name.trim();
    let name = if name.to_ascii_lowercase().ends_with(".md") { &name[..name.len() - 3] } else { name };
    Some((name, after_separator(rest)?))
}

pub fn save(notes: &Path, body: &str) -> Result<PathBuf, String> {
    let named = named_note(body);
    let markdown = named.map_or(body, |(_, markdown)| markdown);
    if markdown.trim().is_empty() {
        return Err("Escreva o conteúdo da nota depois de /notas.".into());
    }
    if markdown.len() as u64 > MAX_TEXT_BYTES {
        return Err("A nota deve ter até 5 MB.".into());
    }
    fs::create_dir_all(notes).map_err(|error| error.to_string())?;
    let root = Root::new(&notes.to_string_lossy())?;
    let folder = paths::resolve_new(&root, DIRECTORY)?;
    if let Err(error) = fs::create_dir(folder)
        && error.kind() != ErrorKind::AlreadyExists
    {
        return Err(error.to_string());
    }
    let title = if let Some((name, _)) = named {
        name.to_owned()
    } else {
        markdown.lines().map(|line| line.trim_start().trim_start_matches(['#', '*', '`', '>', '-']).trim())
            .find(|line| !line.is_empty()).unwrap_or_default()
            .split_whitespace().take(7).collect::<Vec<_>>().join(" ")
    };
    let stem = title.chars().take(120)
        .map(|ch| if ch.is_control() || "\\/:*?\"<>|".contains(ch) { ' ' } else { ch })
        .collect::<String>();
    let stem = stem.split_whitespace().collect::<Vec<_>>().join(" ");
    let stem: String = stem.chars().take(80).collect();
    let stem = stem.trim_matches(['.', ' ']);
    let stem = if paths::validate_name(&format!("{stem}.md")).is_ok() && !stem.is_empty() { stem } else { DEFAULT_TITLE };

    for index in 1..=10_000 {
        let name = if index == 1 { format!("{stem}.md") } else { format!("{stem} ({index}).md") };
        let path = paths::resolve_new(&root, &format!("{DIRECTORY}/{name}"))?;
        let mut file = match OpenOptions::new().write(true).create_new(true).open(&path) {
            Ok(file) => file,
            Err(error) if error.kind() == ErrorKind::AlreadyExists => continue,
            Err(error) => return Err(error.to_string()),
        };
        let written = file.write_all(markdown.as_bytes()).and_then(|_| file.sync_all());
        drop(file);
        if let Err(error) = written {
            let _ = fs::remove_file(&path);
            return Err(error.to_string());
        }
        return Ok(paths::plain(&path));
    }
    Err("Não encontrei um nome livre para a nota.".into())
}
