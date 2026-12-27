// Desktop app: a small control window for the bundled backend (server.js
// compiled into the erd-server sidecar). The diagram itself opens in the
// user's own browser, whose engine renders it far better than the system
// webview does on Linux. Closing the window always stops the server.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::io::{BufRead, BufReader};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use tauri::{Manager, RunEvent, State};

/// The port tried first, so bookmarks keep working between runs; a free one
/// is used when it is taken.
const PREFERRED_PORT: u16 = 4440;

#[derive(Default)]
struct Backend {
    child: Option<Child>,
    port: Option<u16>,
    error: Option<String>,
}

struct BackendState(Mutex<Backend>);

#[derive(serde::Serialize)]
struct Status {
    running: bool,
    url: Option<String>,
    error: Option<String>,
}

fn url(port: u16) -> String {
    format!("http://127.0.0.1:{port}")
}

fn spawn(app: &tauri::AppHandle, port: u16) -> Result<(Child, u16), String> {
    // Tauri installs externalBin sidecars next to the main executable.
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let name = if cfg!(windows) { "erd-server.exe" } else { "erd-server" };
    let dist = app.path().resource_dir().map_err(|e| e.to_string())?.join("dist");
    let mut cmd = Command::new(exe.with_file_name(name));
    cmd.env("PORT", port.to_string())
        .env("HOST", "127.0.0.1") // never reachable from the LAN
        .env("ERD_PUBLIC_DIR", dist)
        // stdin stays open while this app lives; the server exits when it
        // closes, even if this app crashes.
        .env("ERD_EXIT_WITH_PARENT", "1")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let mut child = cmd.spawn().map_err(|e| format!("could not start the server: {e}"))?;

    // server.js prints "ERD viewer running at http://localhost:<port>".
    let mut lines = BufReader::new(child.stdout.take().unwrap()).lines();
    while let Some(Ok(line)) = lines.next() {
        if let Some(port) = line.split("localhost:").nth(1).and_then(|rest| {
            rest.split(|c: char| !c.is_ascii_digit()).next()?.parse().ok()
        }) {
            // Keep draining stdout so the server never blocks on a full pipe.
            std::thread::spawn(move || lines.for_each(drop));
            return Ok((child, port));
        }
    }
    let _ = child.kill();
    let _ = child.wait();
    Err("the server stopped before it started listening".into())
}

fn start_backend(app: &tauri::AppHandle, backend: &mut Backend) -> Result<u16, String> {
    if let Some(port) = backend.port.filter(|_| is_running(backend)) {
        return Ok(port);
    }
    // The preferred port may be in use (another copy, another program).
    let (child, port) = spawn(app, PREFERRED_PORT).or_else(|_| spawn(app, 0))?;
    backend.child = Some(child);
    backend.port = Some(port);
    backend.error = None;
    Ok(port)
}

fn stop_backend(backend: &mut Backend) {
    if let Some(mut child) = backend.child.take() {
        drop(child.stdin.take()); // asks the server to exit
        let _ = child.kill();
        let _ = child.wait();
    }
    backend.port = None;
}

fn is_running(backend: &mut Backend) -> bool {
    match backend.child.as_mut().map(|c| c.try_wait()) {
        Some(Ok(None)) => true,
        Some(_) => {
            // It exited on its own.
            backend.child = None;
            backend.port = None;
            backend.error.get_or_insert_with(|| "The server stopped unexpectedly.".into());
            false
        }
        None => false,
    }
}

fn status_of(backend: &mut Backend) -> Status {
    let running = is_running(backend);
    Status {
        running,
        url: backend.port.filter(|_| running).map(url),
        error: backend.error.clone(),
    }
}

fn open_url(target: &str) -> Result<(), String> {
    let result = if cfg!(target_os = "macos") {
        Command::new("open").arg(target).spawn()
    } else if cfg!(windows) {
        // The empty "" is start's window title.
        Command::new("cmd").args(["/C", "start", "", target]).spawn()
    } else {
        Command::new("xdg-open").arg(target).spawn()
    };
    result.map(|_| ()).map_err(|e| format!("could not open the browser: {e}"))
}

#[tauri::command]
fn status(state: State<BackendState>) -> Status {
    status_of(&mut state.0.lock().unwrap())
}

#[tauri::command]
fn start(app: tauri::AppHandle, state: State<BackendState>) -> Status {
    let mut backend = state.0.lock().unwrap();
    if let Err(e) = start_backend(&app, &mut backend) {
        backend.error = Some(e);
    }
    status_of(&mut backend)
}

#[tauri::command]
fn stop(state: State<BackendState>) -> Status {
    let mut backend = state.0.lock().unwrap();
    stop_backend(&mut backend);
    backend.error = None;
    status_of(&mut backend)
}

#[tauri::command]
fn open_in_browser(state: State<BackendState>) -> Result<(), String> {
    let mut backend = state.0.lock().unwrap();
    match status_of(&mut backend).url {
        Some(u) => open_url(&u),
        None => Err("The server is not running.".into()),
    }
}

fn main() {
    tauri::Builder::default()
        .manage(BackendState(Mutex::new(Backend::default())))
        .invoke_handler(tauri::generate_handler![status, start, stop, open_in_browser])
        .setup(|app| {
            // Start right away and open the diagram in the browser.
            let handle = app.handle().clone();
            let state = app.state::<BackendState>();
            let mut backend = state.0.lock().unwrap();
            match start_backend(&handle, &mut backend) {
                Ok(port) => {
                    let _ = open_url(&url(port));
                }
                Err(e) => backend.error = Some(e),
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building the app")
        .run(|app, event| {
            // Closing the window ends the app; the server goes with it.
            if let RunEvent::Exit | RunEvent::ExitRequested { .. } = event {
                stop_backend(&mut app.state::<BackendState>().0.lock().unwrap());
            }
        });
}
