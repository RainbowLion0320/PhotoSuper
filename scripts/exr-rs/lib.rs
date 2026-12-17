//! Codec for a single already-indexed block. JavaScript owns all file
//! headers, window arithmetic, tile selection, channel packing and offsets.
//! No host calls, paths or streams are imported into the Wasm instance.
use exr::io::PeekRead;
use exr::math::RoundingMode;
use exr::meta::attribute::{ChannelList, LevelMode};
use exr::meta::{BlockDescription, header::Header};
use exr::prelude::*;
use std::cell::RefCell;

thread_local! {
    static BYTES: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
}

const LIMIT: usize = 96 * 1024 * 1024;

#[unsafe(no_mangle)]
pub extern "C" fn reserve_bytes(len: usize) -> *mut u8 {
    assert!(len > 0 && len <= LIMIT);
    BYTES.with_borrow_mut(|b| {
        b.resize(len, 0);
        b.as_mut_ptr()
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn result_bytes() -> *const u8 {
    BYTES.with_borrow(|b| b.as_ptr())
}

fn method(code: u32, level: f32) -> Option<Compression> {
    use Compression::*;
    Some(match code {
        1 => RLE,
        2 => ZIP1,
        3 => ZIP16,
        4 => PIZ,
        5 => PXR24,
        6 => B44,
        7 => B44A,
        8 => DWAA(Some(level)),
        9 => DWAB(Some(level)),
        _ => return None,
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn exr_block(
    code: u32,
    encode: bool,
    quality: f32,
    width: usize,
    height: usize,
    top: i32,
    list_size: usize,
    raw_size: usize,
) -> usize {
    let Some(codec) = method(code, quality) else {
        return 0;
    };
    if width == 0 || height == 0 || width > 16384 || height > 16384 || raw_size > LIMIT {
        return 0;
    }
    BYTES.with_borrow_mut(|storage| {
        if list_size >= storage.len() || list_size > 65536 {
            return 0;
        }
        let Ok(channels) = ChannelList::read(&mut PeekRead::new(&storage[..list_size])) else {
            return 0;
        };
        if channels.list.is_empty()
            || channels.list.len() > 256
            || channels
                .list
                .iter()
                .any(|c| c.sampling.0 == 0 || c.sampling.1 == 0)
        {
            return 0;
        }
        let size = Vec2(width, height);
        let mut header = Header::new(Text::from("photo"), size, channels.list).with_encoding(
            codec,
            BlockDescription::Tiles(TileDescription {
                tile_size: size,
                level_mode: LevelMode::Singular,
                rounding_mode: RoundingMode::Down,
            }),
            LineOrder::Increasing,
        );
        // A sampled Y/RY/BY block stores only 1/4 as many chroma values.
        // The exr block API derives the unpacked byte count from this rate.
        if raw_size % size.area() != 0
            || raw_size > size.area().saturating_mul(header.channels.bytes_per_pixel)
        {
            return 0;
        }
        header.channels.bytes_per_pixel = raw_size / size.area();
        let section = IntegerBounds::new((0, top), size);
        let bytes = storage.split_off(list_size);
        let result = if encode {
            if bytes.len() != raw_size {
                return 0;
            }
            codec.compress_image_section_to_le(&header, bytes, section)
        } else {
            codec.decompress_image_section_from_le(&header, bytes, section, false)
        };
        match result {
            Ok(output) if !output.is_empty() && output.len() <= LIMIT => {
                *storage = output;
                storage.len()
            }
            _ => 0,
        }
    })
}
