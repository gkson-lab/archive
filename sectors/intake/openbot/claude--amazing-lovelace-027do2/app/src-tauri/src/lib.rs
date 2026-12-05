// The desktop shell: one window with the interface, and the engine running beside it as a sidecar.
//
// The shell starts the engine with a fresh token on a free port, then hands it the keys kept in the system keychain,
// one JSON line each on its standard input. It saves any key the engine asks it to keep, and tells the interface
// where the engine listens. When the shell goes away, the engine's input closes and the engine stops too.
use std::sync::mpsc::{channel, Sender};
use std::sync::Mutex;

use serde::Serialize;
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager, RunEvent, State};
use tauri_plugin_shell::process::{CommandChild, CommandEvent};
use tauri_plugin_shell::ShellExt;

/// What the interface needs to reach the engine, and whether it can yet.
#[derive(Serialize, Clone)]
struct EngineInfo {
    port: u16,
    token: String,
    ready: bool,
    error: Option<String>,
}

#[derive(Default)]
struct Engine {
    child: Option<CommandChild>,
    port: u16,
    token: String,
    ready: bool,
    error: Option<String>,
    /// Counts starts, so news from an engine that has since been replaced is ignored.
    run: u64,
}

impl Engine {
    fn info(&self) -> EngineInfo {
        EngineInfo { port: self.port, token: self.token.clone(), ready: self.ready, error: self.error.clone() }
    }
}

type Shared = Mutex<Engine>;

/// Keys in the system keychain, under the service "openbot". The keychain can't list what it holds, so one more
/// entry, "index", keeps the names.
mod keychain {
    const SERVICE: &str = "openbot";
    pub const INDEX: &str = "index";

    fn entry(name: &str) -> keyring::Result<keyring::Entry> {
        keyring::Entry::new(SERVICE, name)
    }

    pub fn names() -> Vec<String> {
        entry(INDEX)
            .and_then(|e| e.get_password())
            .ok()
            .and_then(|s| serde_json::from_str::<Vec<String>>(&s).ok())
            .unwrap_or_default()
    }

    pub fn get(name: &str) -> Option<String> {
        entry(name).and_then(|e| e.get_password()).ok()
    }

    /// Keeps a key, or forgets it when the value is None.
    pub fn set(name: &str, value: Option<&str>) -> Result<(), String> {
        let e = entry(name).map_err(|e| e.to_string())?;
        match value {
            Some(v) => e.set_password(v).map_err(|e| e.to_string())?,
            None => match e.delete_credential() {
                Ok(()) | Err(keyring::Error::NoEntry) => {}
                Err(err) => return Err(err.to_string()),
            },
        }
        let mut names = names();
        names.retain(|n| n != name);
        if value.is_some() {
            names.push(name.to_string());
        }
        let list = serde_json::to_string(&names).map_err(|e| e.to_string())?;
        entry(INDEX).and_then(|e| e.set_password(&list)).map_err(|e| e.to_string())
    }
}

/// Work for the keychain. The keychain can be slow, or wait for the user to unlock it, so one thread of its own does
/// this work, one job at a time and in order, and the window and the engine's output never wait for it.
enum Job {
    /// Hand the keys in the keychain to the engine of this run.
    Load(u64),
    /// Keep a key, or forget it when the value is None.
    Store(String, Option<String>),
}

struct Keeper(Mutex<Sender<Job>>);

impl Keeper {
    fn start(app: AppHandle) -> Self {
        let (tx, rx) = channel::<Job>();
        std::thread::spawn(move || {
            for job in rx {
                match job {
                    Job::Load(run) => {
                        let lines: Vec<String> = keychain::names()
                            .into_iter()
                            .filter_map(|name| keychain::get(&name).map(|value| format!("{}\n", json!({ "secret": name, "value": value }))))
                            .collect();
                        let state = app.state::<Shared>();
                        let mut s = state.lock().unwrap();
                        if s.run != run {
                            continue;
                        }
                        let Some(child) = s.child.as_mut() else { continue };
                        for line in lines {
                            if let Err(e) = child.write(line.as_bytes()) {
                                eprintln!("openbot: couldn't hand the engine its keys: {e}");
                                break;
                            }
                        }
                    }
                    Job::Store(name, value) => {
                        if let Err(e) = keychain::set(&name, value.as_deref()) {
                            eprintln!("openbot: couldn't keep the key {name} in the system keychain: {e}");
                        }
                    }
                }
            }
        });
        Keeper(Mutex::new(tx))
    }

    fn send(app: &AppHandle, job: Job) {
        let _ = app.state::<Keeper>().0.lock().unwrap().send(job);
    }
}

/// 32 random bytes as hex: the engine refuses any request without it.
fn new_token() -> String {
    rand::random::<[u8; 32]>().iter().map(|b| format!("{b:02x}")).collect()
}

/// Starts the engine, replacing one that is already running.
fn start(app: &AppHandle) -> Result<(), String> {
    let token = new_token();
    let (mut events, child) = app
        .shell()
        .sidecar("openbot-engine")
        .map_err(|e| e.to_string())?
        .args(["--port", "0"])
        // In the environment rather than the arguments: any account on the PC can list a program's arguments,
        // but only the same user can read its environment.
        .env("OPENBOT_TOKEN", &token)
        .spawn()
        .map_err(|e| e.to_string())?;

    let run = {
        let state = app.state::<Shared>();
        let mut s = state.lock().unwrap();
        if let Some(old) = s.child.take() {
            let _ = old.kill();
        }
        s.run += 1;
        s.child = Some(child);
        s.token = token;
        s.port = 0;
        s.ready = false;
        s.error = None;
        s.run
    };
    Keeper::send(app, Job::Load(run));

    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        while let Some(event) = events.recv().await {
            match event {
                CommandEvent::Stdout(bytes) => {
                    for line in String::from_utf8_lossy(&bytes).lines() {
                        on_line(&app, run, line.trim());
                    }
                }
                CommandEvent::Stderr(bytes) => eprint!("{}", String::from_utf8_lossy(&bytes)),
                CommandEvent::Error(e) => eprintln!("openbot: engine: {e}"),
                CommandEvent::Terminated(end) => {
                    let state = app.state::<Shared>();
                    let mut s = state.lock().unwrap();
                    if s.run != run {
                        break;
                    }
                    s.child = None;
                    s.ready = false;
                    s.error = Some(match end.code {
                        Some(code) => format!("The engine stopped (exit code {code})."),
                        None => "The engine stopped.".to_string(),
                    });
                    let info = s.info();
                    drop(s);
                    let _ = app.emit("engine-exit", info);
                    break;
                }
                _ => {}
            }
        }
    });
    Ok(())
}

/// One line from the engine. Lines starting with OPENBOT carry news for the shell; the rest is the engine's log.
fn on_line(app: &AppHandle, run: u64, line: &str) {
    let Some(msg) = line.strip_prefix("OPENBOT ").and_then(|j| serde_json::from_str::<Value>(j).ok()) else {
        if !line.is_empty() {
            println!("{line}");
        }
        return;
    };
    if msg.get("ready").and_then(Value::as_bool) == Some(true) {
        let state = app.state::<Shared>();
        let mut s = state.lock().unwrap();
        if s.run != run {
            return;
        }
        s.port = msg.get("port").and_then(Value::as_u64).and_then(|p| u16::try_from(p).ok()).unwrap_or(0);
        s.ready = s.port != 0;
        let info = s.info();
        drop(s);
        let _ = app.emit("engine-ready", info);
    } else if let Some(store) = msg.get("store") {
        // A key to keep, such as a connector's sign-in. A null value means forget it.
        let name = store.get("secret").and_then(Value::as_str).unwrap_or_default();
        if name.is_empty() || name == keychain::INDEX {
            return;
        }
        let value = store.get("value").and_then(Value::as_str).map(str::to_string);
        Keeper::send(app, Job::Store(name.to_string(), value));
    }
}

#[tauri::command]
fn engine_info(state: State<'_, Shared>) -> EngineInfo {
    state.lock().unwrap().info()
}

#[tauri::command]
fn restart_engine(app: AppHandle) -> Result<(), String> {
    start(&app)
}

/// Closes openbot, after an update: the engine has already started the start file, which rebuilds and reopens it.
#[tauri::command]
fn quit(app: AppHandle) {
    app.exit(0);
}

/// Asks where to save, then writes the file. The path never comes from the pages, so they can't write anywhere else.
#[tauri::command]
async fn save_text(app: AppHandle, name: String, contents: String) -> Result<bool, String> {
    use tauri_plugin_dialog::DialogExt;
    let Some(picked) = app.dialog().file().set_file_name(&name).blocking_save_file() else {
        return Ok(false);
    };
    let path = picked.into_path().map_err(|e| e.to_string())?;
    std::fs::write(&path, contents).map_err(|e| format!("Couldn't save {}: {e}", path.display()))?;
    Ok(true)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(Shared::default())
        .invoke_handler(tauri::generate_handler![engine_info, restart_engine, save_text, quit])
        .setup(|app| {
            app.manage(Keeper::start(app.handle().clone()));
            if let Err(e) = start(app.handle()) {
                app.state::<Shared>().lock().unwrap().error = Some(format!("The engine couldn't start: {e}"));
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("openbot couldn't open its window")
        .run(|app, event| {
            if let RunEvent::Exit = event {
                if let Some(child) = app.state::<Shared>().lock().unwrap().child.take() {
                    let _ = child.kill();
                }
            }
        });
}
