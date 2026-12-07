//! The Markdown files the Codex MCP client can access.
use std::path::{Path, PathBuf};

use serde_json::{Value, json};

use crate::assistant::Folder;
use crate::workspace::{
    self, FileContent,
    paths::{self, Root},
    text::{Encoding, Eol},
};

pub const TOOLS: [&str; 3] = [
    "jarvis_list_markdown",
    "jarvis_read_markdown",
    "jarvis_write_markdown",
];
const MAX_MARKDOWN: usize = 128 * 1024;

pub fn definitions() -> Vec<Value> {
    let path = json!({"type": "string", "description": "Caminho relativo a Documentos/JARVIS"});
    vec![
        json!({"name": TOOLS[0], "description": "Lista arquivos Markdown em Notas ou Agentes.",
            "inputSchema": {"type": "object", "properties": {"folder": {"type": "string", "enum": ["Notas", "Agentes"]}}, "required": ["folder"]}}),
        json!({"name": TOOLS[1], "description": "Lê um Markdown em Notas, Agentes ou Memória.md.",
            "inputSchema": {"type": "object", "properties": {"path": path}, "required": ["path"]}}),
        json!({"name": TOOLS[2], "description": "Cria ou atualiza um Markdown em Notas, Agentes ou Memória.md. Envie o conteúdo completo.",
            "inputSchema": {"type": "object", "properties": {"path": path, "content": {"type": "string"}}, "required": ["path", "content"]}}),
    ]
}

fn check_plain(path: &Path) -> Result<(), String> {
    let metadata = std::fs::symlink_metadata(path).map_err(|error| error.to_string())?;
    #[cfg(windows)]
    let reparse = {
        use std::os::windows::fs::MetadataExt;
        metadata.file_attributes() & 0x400 != 0
    };
    #[cfg(not(windows))]
    let reparse = false;
    if reparse || metadata.file_type().is_symlink() {
        return Err("Links não são permitidos nas ferramentas de arquivos do JARVIS.".into());
    }
    Ok(())
}

fn root(folder: &Folder) -> Result<Root, String> {
    check_plain(&folder.root)?;
    Root::new(&folder.root.to_string_lossy())
}

pub fn prepare(folder: &Folder) -> Result<(), String> {
    for path in [&folder.root, &folder.notes, &folder.agents] {
        match std::fs::create_dir(path) {
            Ok(()) => {}
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {}
            Err(error) => return Err(format!("Não consegui preparar a pasta do JARVIS: {error}")),
        }
        check_plain(path)?;
        if !path.is_dir() {
            return Err("A pasta de trabalho do JARVIS é inválida.".into());
        }
    }
    Ok(())
}

fn allowed_file(rel: &str) -> Result<Vec<&str>, String> {
    let parts = paths::split_rel(rel)?;
    for part in &parts {
        paths::validate_name(part)?;
    }
    let allowed = match parts.as_slice() {
        [file] => *file == "Memória.md",
        [first, .., file] => {
            matches!(*first, "Notas" | "Agentes")
                && Path::new(file)
                    .extension()
                    .is_some_and(|extension| extension.eq_ignore_ascii_case("md"))
        }
        _ => false,
    };
    if !allowed {
        return Err("Escolha um Markdown em Notas, Agentes ou Memória.md.".into());
    }
    Ok(parts)
}

pub fn path(folder: &Folder, rel: &str, create: bool) -> Result<PathBuf, String> {
    let parts = allowed_file(rel)?;
    let root = root(folder)?;
    let mut candidate = folder.root.clone();
    for (index, part) in parts.iter().enumerate() {
        candidate.push(part);
        match std::fs::symlink_metadata(&candidate) {
            Ok(_) => check_plain(&candidate)?,
            Err(error)
                if create
                    && index + 1 == parts.len()
                    && error.kind() == std::io::ErrorKind::NotFound =>
            {
                return paths::resolve_new(&root, rel).map(|path| paths::plain(&path));
            }
            Err(error) => return Err(error.to_string()),
        }
    }
    paths::resolve(&root, rel).map(|path| paths::plain(&path))
}

pub fn call(folder: &Folder, tool: &str, args: Value) -> Result<String, String> {
    let root = root(folder)?;
    if tool == TOOLS[0] {
        let name = args["folder"]
            .as_str()
            .filter(|name| matches!(*name, "Notas" | "Agentes"))
            .ok_or("Escolha Notas ou Agentes.")?;
        check_plain(&folder.root.join(name))?;
        let listing = workspace::list(&root, name)?;
        let files: Vec<_> = listing
            .entries
            .into_iter()
            .filter(|entry| {
                entry.kind == workspace::EntryKind::File
                    && !entry.link
                    && allowed_file(&entry.path).is_ok()
            })
            .map(|entry| entry.path)
            .collect();
        return Ok(json!({"files": files, "truncated": listing.truncated}).to_string());
    }
    let rel = args["path"]
        .as_str()
        .ok_or("Informe um caminho relativo.")?;
    let writing = tool == TOOLS[2];
    let resolved = path(folder, rel, writing)?;
    if !writing {
        return match workspace::read(&root, rel)? {
            FileContent::Text { contents, .. } if contents.len() <= MAX_MARKDOWN => Ok(contents),
            _ => Err("Arquivo Markdown grande demais ou em formato incompatível.".into()),
        };
    }
    let content = args["content"]
        .as_str()
        .filter(|text| text.len() <= MAX_MARKDOWN)
        .ok_or("Informe Markdown de até 128 KiB.")?;
    let (encoding, eol, expected) = if resolved.exists() {
        match workspace::read(&root, rel)? {
            FileContent::Text {
                encoding,
                eol,
                stamp,
                ..
            } => (encoding, eol, Some(stamp)),
            _ => return Err("Arquivo Markdown grande demais ou em formato incompatível.".into()),
        }
    } else {
        (Encoding::Utf8, Eol::Lf, None)
    };
    workspace::write(&root, rel, content, encoding, eol, expected)?;
    Ok(format!("Markdown salvo em {rel}."))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn allows_jarvis_markdown_paths_only() {
        for allowed in [
            "Notas/Hoje.md",
            "Agentes\\Revisor.md",
            "Memória.md",
            "Notas/a/b.MD",
        ] {
            assert!(allowed_file(allowed).is_ok(), "{allowed}");
        }
        for refused in [
            "../Notas/a.md",
            "Notas/../a.md",
            "C:\\Notas\\a.md",
            "Notas/a.exe",
            "Notas2/a.md",
            "Notas/a.md:stream",
        ] {
            assert!(allowed_file(refused).is_err(), "{refused}");
        }
    }
}
