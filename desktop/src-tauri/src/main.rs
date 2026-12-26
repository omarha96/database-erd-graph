// Desktop app: one file that carries its backend (server.js compiled into
// erd-server), esbuild and the viewer. The first launch unpacks them into the
// user's app data folder. Every launch starts the backend on a private
// localhost port and opens a window on it. The system webview is used, so no
// browser engine ships with the app.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::fs;
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use tauri::{Manager, RunEvent, WebviewUrl, WebviewWindowBuilder};

type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;

static PAYLOAD: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/payload.tar.zst"));
const RUNTIME: &str = concat!("runtime-", env!("PAYLOAD_ID"));

struct Backend(Mutex<Option<Child>>);

// Unpacks the payload unless this build already did, and returns its folder.
fn unpack(data_dir: &Path) -> Result<PathBuf> {
    let runtime = data_dir.join(RUNTIME);
    if !runtime.is_dir() {
        // Unpacked under another name, so an interrupted launch leaves no half-filled runtime.
        let partial = data_dir.join(format!("partial-{}", std::process::id()));
        let _ = fs::remove_dir_all(&partial);
        tar::Archive::new(zstd::Decoder::new(PAYLOAD)?).unpack(&partial)?;
        if let Err(err) = fs::rename(&partial, &runtime) {
            let _ = fs::remove_dir_all(&partial);
            if !runtime.is_dir() {
                return Err(err.into()); // not just another window that got there first
            }
        }
        // Runtimes of other versions. Windows refuses to delete one in use.
        for entry in fs::read_dir(data_dir)?.flatten() {
            let name = entry.file_name();
            if name.to_string_lossy().starts_with("runtime-") && name != RUNTIME {
                let _ = fs::remove_dir_all(entry.path());
            }
        }
    }
    Ok(runtime)
}

fn start_backend(app: &tauri::App) -> Result<(Child, u16)> {
    // ERD_DATA_DIR keeps the smoke test away from the user's own data.
    let data_dir = match std::env::var_os("ERD_DATA_DIR") {
        Some(dir) => PathBuf::from(dir),
        None => app.path().app_local_data_dir()?,
    };
    fs::create_dir_all(&data_dir)?;
    let runtime = unpack(&data_dir)?;
    let exe = |name: &str| runtime.join(format!("{name}{}", std::env::consts::EXE_SUFFIX));

    let mut cmd = Command::new(exe("erd-server"));
    cmd.env("PORT", "0")
        .env("HOST", "127.0.0.1") // never reachable from the LAN
        .env("ERD_PUBLIC_DIR", runtime.join("dist"))
        .env("ERD_SETTINGS_FILE", data_dir.join("settings.json"))
        .env("ESBUILD_BINARY_PATH", exe("esbuild"))
        .stdin(Stdio::piped()) // closes with this process, which stops the backend
        .stdout(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let mut child = cmd.spawn()?;

    // server.js prints "ERD viewer running at http://localhost:<port>".
    let mut lines = BufReader::new(child.stdout.take().unwrap()).lines();
    while let Some(line) = lines.next() {
        if let Some(port) = line?.split("localhost:").nth(1).and_then(|rest| {
            rest.split(|c: char| !c.is_ascii_digit()).next()?.parse().ok()
        }) {
            // Keep draining stdout so the backend never blocks on a full pipe.
            std::thread::spawn(move || lines.for_each(drop));
            return Ok((child, port));
        }
    }
    Err("the backend exited before it started listening".into())
}

fn main() {
    tauri::Builder::default()
        .setup(|app| {
            let (child, port) = start_backend(app)?;
            app.manage(Backend(Mutex::new(Some(child))));
            let url = format!("http://127.0.0.1:{port}");
            println!("ERD Viewer window: {url}"); // read by desktop/smoke-test.js
            WebviewWindowBuilder::new(app, "main", WebviewUrl::External(url.parse()?))
                .title("ERD Viewer")
                .inner_size(1440.0, 900.0)
                .build()?;
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building the app")
        .run(|app, event| {
            if let RunEvent::Exit = event {
                if let Some(mut child) = app.state::<Backend>().0.lock().unwrap().take() {
                    let _ = child.kill();
                }
            }
        });
}
