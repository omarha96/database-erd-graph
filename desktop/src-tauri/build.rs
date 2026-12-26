// Packs desktop/payload (see desktop/build.js) into one compressed archive
// that main.rs embeds, so the app is a single file.
use std::hash::{DefaultHasher, Hash, Hasher};
use std::{env, fs, path::Path};

fn main() {
    let payload = Path::new("../payload");
    println!("cargo:rerun-if-changed=../payload");
    assert!(payload.is_dir(), "desktop/payload is missing: build with `npm run desktop`");

    let mut encoder = zstd::Encoder::new(Vec::new(), 15).unwrap();
    encoder.multithread(std::thread::available_parallelism().map_or(1, |n| n.get() as u32)).unwrap();
    let mut tar = tar::Builder::new(encoder);
    tar.append_dir_all("", payload).unwrap();
    let archive = tar.into_inner().unwrap().finish().unwrap();

    let mut hasher = DefaultHasher::new();
    archive.hash(&mut hasher);
    println!("cargo:rustc-env=PAYLOAD_ID={:016x}", hasher.finish());
    fs::write(Path::new(&env::var("OUT_DIR").unwrap()).join("payload.tar.zst"), archive).unwrap();

    tauri_build::build()
}
