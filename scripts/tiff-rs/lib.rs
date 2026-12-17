//! Single-call Wasm adapter. Each job owns a fresh instance and no host imports.
//! Never pass a partially transcoded layer stream back as a successful result.
use craft_psd::{
    Version,
    tiff::{
        ByteOrder,
        transcode::{transcode_blocks, transcode_resources},
    },
};
use std::cell::RefCell;

thread_local! {
    static JOB: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
}

#[unsafe(no_mangle)]
pub extern "C" fn allocate(size: usize) -> *mut u8 {
    JOB.with_borrow_mut(|data| {
        if size > 256 * 1024 * 1024 || data.try_reserve_exact(size).is_err() {
            return std::ptr::null_mut();
        }
        data.resize(size, 0);
        data.as_mut_ptr()
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn length() -> usize {
    JOB.with_borrow(|data| data.len())
}

#[unsafe(no_mangle)]
pub extern "C" fn result() -> *const u8 {
    JOB.with_borrow(|data| data.as_ptr())
}

#[unsafe(no_mangle)]
pub extern "C" fn convert(resources: bool, psb: bool, to_little: bool) -> u32 {
    use ByteOrder::{Big, Little};
    let (from, to) = if to_little {
        (Big, Little)
    } else {
        (Little, Big)
    };
    JOB.with_borrow_mut(|data| {
        let r = if resources {
            transcode_resources(data, from, to)
        } else {
            transcode_blocks(
                data,
                if psb { Version::Psb } else { Version::Psd },
                from,
                to,
            )
        };
        match r {
            Ok((v, warnings)) if warnings.is_empty() && v.len() == data.len() => {
                *data = v;
                1
            }
            Ok((_, warnings)) => {
                *data = warnings
                    .into_iter()
                    .next()
                    .unwrap_or_else(|| "changed data length".into())
                    .into_bytes();
                0
            }
            Err(e) => {
                *data = e.to_string().into_bytes();
                0
            }
        }
    })
}
