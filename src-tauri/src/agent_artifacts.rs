use std::fs::{self, File, OpenOptions};
use std::io::{self, Read};
use std::sync::atomic::{AtomicU64, Ordering};

use base64::{Engine, engine::general_purpose::STANDARD};
use serde_json::{Value, json};

use crate::{agents, workspace};

const MAX_ATTACHMENTS: usize = 8;
const MAX_IMAGE: u64 = 5 * 1024 * 1024;
const MAX_PREVIEW: u64 = 24 * 1024 * 1024;
const MAX_INLINE_TEXT: u64 = 64 * 1024;

#[derive(Default)]
pub struct Attachments {
    context: String,
    images: Vec<(&'static str, String)>,
}

impl Attachments {
    pub fn read(paths: &[String], full_access: bool) -> Result<Self, String> {
        if paths.len() > MAX_ATTACHMENTS {
            return Err("Anexe até oito arquivos por mensagem.".into());
        }
        let mut result = Self::default();
        let mut image_bytes = 0;
        let mut text_bytes = 0;
        for name in paths {
            let mut file = open_file(name)?;
            let size = file.metadata().map_err(|error| error.to_string())?.len();
            let mut header = [0; 12];
            let length = file.read(&mut header).map_err(|error| error.to_string())?;
            let mut bytes = header[..length].to_vec();
            if let Some(mime) = image_type(&bytes) {
                let limit = MAX_IMAGE.min(4 * MAX_IMAGE - image_bytes);
                read_rest(file, &mut bytes, limit, "As imagens podem somar até 20 MB, com até 5 MB por foto.")?;
                image_bytes += bytes.len() as u64;
                result.images.push((mime, STANDARD.encode(bytes)));
            } else if !full_access {
                let limit = MAX_INLINE_TEXT - text_bytes;
                if size > limit {
                    return Err("Com acesso limitado, anexe imagens ou arquivos de texto de até 64 KB no total.".into());
                }
                read_rest(file, &mut bytes, limit, "Os anexos de texto podem somar até 64 KB.")?;
                text_bytes += bytes.len() as u64;
                match workspace::text::decode(&bytes) {
                    workspace::text::Decoded::Text { text, .. } => {
                        result.context.push_str(&json!({ "arquivo": name, "conteúdo": text }).to_string());
                        result.context.push('\n');
                    }
                    workspace::text::Decoded::Binary => return Err("Para analisar esse formato de arquivo, habilite o acesso completo do agente.".into()),
                }
            } else {
                result.context.push_str(&json!({ "arquivo": name }).to_string());
                result.context.push('\n');
            }
        }
        Ok(result)
    }

    fn text(&self, question: &str) -> String {
        if self.context.is_empty() {
            return question.to_owned();
        }
        format!("{question}\n\nArquivos anexados pelo usuário nesta mensagem. Use seus dados para atender ao pedido. Quando houver apenas um caminho, leia esse arquivo por meio das ferramentas locais.\n{}", self.context)
    }

    pub fn claude(&self, question: &str) -> Value {
        if self.images.is_empty() {
            return json!(self.text(question));
        }
        let mut content = vec![json!({"type": "text", "text": self.text(question)})];
        content.extend(self.images.iter().map(|(mime, data)| {
            json!({"type": "image", "source": {"type": "base64", "media_type": mime, "data": data}})
        }));
        json!(content)
    }

    pub fn codex(&self, question: &str) -> Value {
        let mut input = vec![json!({"type": "text", "text": self.text(question), "text_elements": []})];
        input.extend(self.images.iter().map(|(mime, data)| {
            json!({"type": "image", "url": format!("data:{mime};base64,{data}")})
        }));
        json!(input)
    }
}

pub(crate) fn image_type(bytes: &[u8]) -> Option<&'static str> {
    match bytes {
        [0x89, b'P', b'N', b'G', 13, 10, 26, 10, ..] => Some("image/png"),
        [0xff, 0xd8, 0xff, ..] => Some("image/jpeg"),
        [b'G', b'I', b'F', b'8', b'7' | b'9', b'a', ..] => Some("image/gif"),
        [b'R', b'I', b'F', b'F', _, _, _, _, b'W', b'E', b'B', b'P', ..] => Some("image/webp"),
        _ => None,
    }
}

fn open_file(path: &str) -> Result<File, String> {
    let path = agents::local_path(path)?;
    if !path.is_file() {
        return Err(format!("Arquivo não encontrado: {}", path.display()));
    }
    File::open(path).map_err(|error| format!("Não consegui abrir {}: {error}", path.display()))
}

fn read_rest(file: File, bytes: &mut Vec<u8>, limit: u64, message: &str) -> Result<(), String> {
    file.take(limit.saturating_sub(bytes.len() as u64) + 1).read_to_end(bytes).map_err(|error| error.to_string())?;
    if bytes.len() as u64 > limit { return Err(message.into()); }
    Ok(())
}

pub fn preview(path: &str) -> Result<Option<String>, String> {
    let mut file = open_file(path)?;
    let mut header = [0; 12];
    let length = file.read(&mut header).map_err(|error| error.to_string())?;
    let mut bytes = header[..length].to_vec();
    let Some(mime) = image_type(&bytes) else { return Ok(None); };
    read_rest(file, &mut bytes, MAX_PREVIEW, "Imagem grande demais para a prévia.")?;
    Ok(Some(format!("data:{mime};base64,{}", STANDARD.encode(bytes))))
}

pub fn save(source: &str, destination: &str) -> Result<(), String> {
    static NEXT_COPY: AtomicU64 = AtomicU64::new(0);
    let mut input = open_file(source)?;
    let destination = agents::local_path(destination)?;
    if let (Ok(from), Ok(to)) = (fs::canonicalize(source), fs::canonicalize(destination))
        && from == to {
        return Ok(());
    }
    let parent = destination.parent().ok_or("Destino inválido.")?;
    let temp = parent.join(format!(".jvos-anexo-{}-{}.tmp", std::process::id(), NEXT_COPY.fetch_add(1, Ordering::Relaxed)));
    let mut output = OpenOptions::new().create_new(true).write(true).open(&temp).map_err(|error| error.to_string())?;
    let copied = io::copy(&mut input, &mut output).and_then(|_| output.sync_all());
    drop(output);
    let result = copied.and_then(|()| {
        if destination.exists() && workspace::replace_file(destination, &temp) { return Ok(()); }
        fs::rename(&temp, destination)
    });
    if result.is_err() { let _ = fs::remove_file(&temp); }
    result.map_err(|error| format!("Não consegui salvar o arquivo: {error}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(windows)]
    #[test]
    fn sends_visual_input_and_keeps_shared_text_in_the_user_message() {
        let root = std::env::temp_dir().join(format!("jarvis-attachment-test-{}", std::process::id()));
        fs::create_dir_all(&root).unwrap();
        let photo = root.join("foto.png");
        let text = root.join("dados.csv");
        let copy = root.join("relatorio.csv");
        fs::write(&photo, b"\x89PNG\r\n\x1a\nimg").unwrap();
        fs::write(&text, "nome,valor\nA,10").unwrap();
        let paths = [photo.to_string_lossy().into_owned(), text.to_string_lossy().into_owned()];
        let attachments = Attachments::read(&paths, false).unwrap();
        let claude = attachments.claude("Confira estes anexos.");
        let codex = attachments.codex("Confira estes anexos.");
        assert!(claude[0]["text"].as_str().unwrap().contains("nome,valor"));
        assert_eq!(claude[1]["source"]["media_type"], "image/png");
        assert!(codex[1]["url"].as_str().unwrap().starts_with("data:image/png;base64,"));
        assert_eq!(Some(codex[1]["url"].as_str().unwrap().to_string()), preview(&paths[0]).unwrap());
        save(&paths[1], &copy.to_string_lossy()).unwrap();
        assert_eq!(fs::read(&copy).unwrap(), fs::read(text).unwrap());
        fs::remove_dir_all(root).unwrap();
    }
}
