use std::io::Cursor;
use std::time::Duration;

use base64::{Engine, engine::general_purpose::STANDARD};
use image::{
    AnimationDecoder, Frame, ImageDecoder,
    codecs::gif::{GifDecoder, GifEncoder, Repeat},
    imageops::{FilterType, resize},
    metadata::LoopCount,
};
use sha2::{Digest, Sha256};

const MAX_BYTES: usize = 6 * 1024 * 1024;
const MAX_GIF_INPUT: usize = 16 * 1024 * 1024;
const AVATAR_EDGE: u32 = 160;
const MAX_GIF_PIXELS: u64 = 128_000_000;
const MAX_GIF_FRAMES: usize = 1_000;
pub const MAX_DATA_URI: usize = MAX_BYTES.div_ceil(3) * 4 + 64;
const INVALID_IMAGE: &str = "Use uma imagem JPEG, PNG, WebP ou GIF.";

pub fn validate(data_uri: &str) -> Result<String, String> {
    let (prefix, encoded) = data_uri.split_once(',').ok_or(INVALID_IMAGE)?;
    let mime = prefix
        .strip_prefix("data:")
        .and_then(|value| value.strip_suffix(";base64"))
        .ok_or(INVALID_IMAGE)?;
    if encoded.len() > MAX_BYTES.div_ceil(3) * 4 {
        return Err("O avatar deve ter até 6 MB.".into());
    }
    let bytes = STANDARD.decode(encoded).map_err(|_| INVALID_IMAGE)?;
    if bytes.len() > MAX_BYTES {
        return Err("O avatar deve ter até 6 MB.".into());
    }
    if crate::agent_artifacts::image_type(&bytes) != Some(mime) {
        return Err(INVALID_IMAGE.into());
    }
    Ok(format!("{:x}", Sha256::digest(&bytes)))
}

pub fn gif(url: &str) -> Result<String, String> {
    let uri: ureq::http::Uri = url
        .parse()
        .map_err(|_| "Informe um link HTTPS direto para o GIF.")?;
    if uri.scheme_str() != Some("https")
        || uri.host().is_none()
        || uri
            .authority()
            .is_some_and(|authority| authority.as_str().contains('@'))
    {
        return Err("Informe um link HTTPS direto para o GIF.".into());
    }
    let client: ureq::Agent = ureq::Agent::config_builder()
        .https_only(true)
        .timeout_global(Some(Duration::from_secs(15)))
        .max_redirects(4)
        .build()
        .into();
    let mut reply = client
        .get(uri)
        .call()
        .map_err(|_| "Não consegui carregar o GIF desse link.")?;
    let bytes = reply
        .body_mut()
        .with_config()
        .limit(MAX_GIF_INPUT as u64)
        .read_to_vec()
        .map_err(|_| "Não consegui ler o GIF. O limite para baixar é de 16 MB.")?;
    if crate::agent_artifacts::image_type(&bytes) != Some("image/gif") {
        return Err("O link precisa apontar diretamente para um GIF.".into());
    }
    compact_gif(bytes)
}

pub fn compact_gif_data(data: &str) -> Result<String, String> {
    let encoded = data
        .strip_prefix("data:image/gif;base64,")
        .ok_or(INVALID_IMAGE)?;
    if encoded.len() > MAX_GIF_INPUT.div_ceil(3) * 4 {
        return Err("O arquivo GIF pode ter até 16 MB.".into());
    }
    let bytes = STANDARD.decode(encoded).map_err(|_| INVALID_IMAGE)?;
    compact_gif(bytes)
}

fn compact_gif(bytes: Vec<u8>) -> Result<String, String> {
    const INVALID_GIF: &str = "Não consegui abrir a animação do GIF.";
    const TOO_LARGE: &str = "O GIF é grande demais para usar como avatar.";
    if bytes.len() > MAX_GIF_INPUT {
        return Err(TOO_LARGE.into());
    }
    let decoder = GifDecoder::new(Cursor::new(&bytes)).map_err(|_| INVALID_GIF)?;
    let (width, height) = decoder.dimensions();
    let longest = width.max(height);
    if width == 0 || height == 0 || longest > 2_048 {
        return Err(TOO_LARGE.into());
    }
    let frame_budget = (MAX_GIF_PIXELS / (u64::from(width) * u64::from(height))) as usize;
    let bound = longest.min(AVATAR_EDGE);
    let target_width = (width * bound / longest).max(1);
    let target_height = (height * bound / longest).max(1);
    let repeat = decoder.loop_count();
    let mut frames = decoder.into_frames().peekable();
    if frames.peek().is_none() {
        return Err(INVALID_GIF.into());
    }
    let mut compact = Vec::new();
    {
        let mut encoder = GifEncoder::new_with_speed(&mut compact, 10);
        let repeat = match repeat {
            LoopCount::Infinite => Repeat::Infinite,
            LoopCount::Finite(count) => Repeat::Finite(count.get() as u16),
        };
        encoder.set_repeat(repeat).map_err(|_| INVALID_GIF)?;
        for (index, frame) in frames.enumerate() {
            if index >= frame_budget.min(MAX_GIF_FRAMES) {
                return Err(TOO_LARGE.into());
            }
            let frame = frame.map_err(|_| INVALID_GIF)?;
            let delay = frame.delay();
            let pixels = resize(
                frame.buffer(),
                target_width,
                target_height,
                FilterType::Triangle,
            );
            encoder
                .encode_frame(Frame::from_parts(pixels, 0, 0, delay))
                .map_err(|_| INVALID_GIF)?;
        }
    }
    let image = if longest <= AVATAR_EDGE && bytes.len() <= compact.len() {
        bytes
    } else {
        compact
    };
    if image.len() > MAX_BYTES {
        return Err(TOO_LARGE.into());
    }
    Ok(format!("data:image/gif;base64,{}", STANDARD.encode(image)))
}
