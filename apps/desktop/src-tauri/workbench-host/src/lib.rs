//! One Tauri event loop, tray and all WebViews in the same process as the JS service.
//! Use the window label supplied by Tauri, never an identity chosen by page content.
mod paper;
mod placement;
mod platform;
use napi::{
    bindgen_prelude::Buffer,
    threadsafe_function::{ErrorStrategy, ThreadsafeFunction, ThreadsafeFunctionCallMode},
    JsFunction,
};
use napi_derive::napi;
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    path::PathBuf,
    sync::{
        atomic::{AtomicU32, Ordering},
        mpsc, Arc, Mutex, OnceLock,
    },
};
use tauri::menu::{CheckMenuItem, Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{
    ipc::Channel, AppHandle, Manager, RunEvent, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
    WindowEvent,
};

type Callback = ThreadsafeFunction<String, ErrorStrategy::Fatal>;
static CALLBACK: OnceLock<Callback> = OnceLock::new();
static APP: OnceLock<AppHandle> = OnceLock::new();
static SEQ: AtomicU32 = AtomicU32::new(1);
struct WindowSession {
    input: Vec<u8>,
    documents: HashMap<String, Vec<u8>>,
    query: Option<Channel<String>>,
    pending: HashMap<u32, mpsc::Sender<String>>,
}
type Sessions = Arc<Mutex<HashMap<String, WindowSession>>>;
static SESSIONS: OnceLock<Sessions> = OnceLock::new();
fn sessions() -> &'static Sessions {
    SESSIONS.get().unwrap()
}
fn notify(msg: Value) {
    if let Some(cb) = CALLBACK.get() {
        cb.call(msg.to_string(), ThreadsafeFunctionCallMode::NonBlocking);
    }
}
#[tauri::command]
fn research_input(window: WebviewWindow) -> Result<tauri::ipc::Response, String> {
    let mut store = sessions().lock().unwrap();
    let ctx = store.get_mut(window.label()).ok_or("窗口已关闭")?;
    Ok(tauri::ipc::Response::new(std::mem::take(&mut ctx.input)))
}

// Keep large PDF data out of the JSON command channel. A ticket is scoped
// to the requesting window, and the host drops it on close or expiry.
#[tauri::command]
fn research_bytes(
    window: WebviewWindow,
    ticket: String,
    offset: u32,
) -> Result<tauri::ipc::Response, String> {
    let store = sessions().lock().unwrap();
    let data = store
        .get(window.label())
        .and_then(|s| s.documents.get(&ticket))
        .ok_or("原文传输已结束")?;
    let start = offset as usize;
    if start >= data.len() {
        return Err("原文偏移越界".into());
    }
    Ok(tauri::ipc::Response::new(
        data[start..data.len().min(start + 4 * 1024 * 1024)].to_vec(),
    ))
}
#[napi]
pub fn hold_document(label: String, ticket: String, bytes: Buffer) -> bool {
    if let Some(s) = sessions().lock().unwrap().get_mut(&label) {
        s.documents.insert(ticket, bytes.to_vec());
        return true;
    }
    false
}
#[napi]
pub fn drop_document(label: String, ticket: String) {
    if let Some(s) = sessions().lock().unwrap().get_mut(&label) {
        s.documents.remove(&ticket);
    }
}
#[tauri::command]
fn research_bind(window: WebviewWindow, queries: Channel<String>) -> Result<(), String> {
    let mut store = sessions().lock().unwrap();
    store.get_mut(window.label()).ok_or("窗口已关闭")?.query = Some(queries);
    Ok(())
}
#[tauri::command]
fn research_ready(window: WebviewWindow) {
    notify(json!({"event":"ready","window":window.label()}))
}
#[tauri::command]
async fn research_close(window: WebviewWindow) -> Result<(), String> {
    placement::record(&window);
    window.destroy().map_err(|e| e.to_string())
}
#[tauri::command]
async fn project_request(window: WebviewWindow, body: String) -> Result<String, String> {
    if body.len() > 4 * 1024 * 1024 || body.contains(['\r', '\n']) {
        return Err("请求格式不符或超过 4 MiB".into());
    }
    let label = window.label().to_owned();
    let seq = SEQ.fetch_add(1, Ordering::Relaxed);
    let (send, recv) = mpsc::channel();
    sessions()
        .lock()
        .unwrap()
        .get_mut(&label)
        .ok_or("窗口已关闭")?
        .pending
        .insert(seq, send);
    notify(json!({"event":"request","window":label,"id":seq,"body":body}));
    tauri::async_runtime::spawn_blocking(move || {
        let result = recv
            .recv_timeout(std::time::Duration::from_secs(120))
            .map_err(|_| "窗口请求未确认，请核对记录，未自动重发".to_string());
        if let Some(s) = sessions().lock().unwrap().get_mut(&label) {
            s.pending.remove(&seq);
        }
        result
    })
    .await
    .map_err(|e| e.to_string())?
}
fn tray(app: &AppHandle, launcher: PathBuf) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open", "打开科研工作台", true, None::<&str>)?;
    let new = MenuItem::with_id(app, "new", "新建窗口", true, None::<&str>)?;
    let auto = CheckMenuItem::with_id(
        app,
        "auto",
        "登录时在后台启动",
        true,
        platform::configured(&launcher),
        None::<&str>,
    )?;
    let quit = MenuItem::with_id(app, "exit", "退出后台", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &new, &auto, &quit])?;
    TrayIconBuilder::with_id("workbench")
        .menu(&menu)
        .icon(tauri::include_image!("./icons/tray.png"))
        .show_menu_on_left_click(false)
        .tooltip("科研工作台")
        .on_menu_event(move |_, e| {
            if e.id().as_ref() == "auto" {
                let enabled = !platform::configured(&launcher);
                platform::set_login(&launcher, enabled);
                let actual = platform::configured(&launcher);
                let _ = auto.set_checked(actual);
                if actual != enabled {
                    platform::notice("登录启动设置未修改")
                }
            } else {
                notify(json!({"event":e.id().as_ref()}))
            }
        })
        .on_tray_icon_event(|_, e| {
            if matches!(
                e,
                TrayIconEvent::Click {
                    button: MouseButton::Left,
                    button_state: MouseButtonState::Up,
                    ..
                }
            ) {
                notify(json!({"event":"open"}))
            }
        })
        .build(app)?;
    Ok(())
}
#[napi]
pub fn start_host(
    prefix: String,
    launcher: String,
    probe: bool,
    callback: JsFunction,
) -> napi::Result<()> {
    let cb: Callback = callback.create_threadsafe_function(0, |ctx| Ok(vec![ctx.value]))?;
    CALLBACK
        .set(cb)
        .map_err(|_| napi::Error::from_reason("host already active"))?;
    let _ = SESSIONS.set(Default::default());
    std::thread::spawn(move || {
        if !platform::register(prefix) {
            notify(json!({"event":"stopped","code":4}));
            return;
        }
        let result = tauri::Builder::default()
            .any_thread()
            .setup(move |app| {
                if !probe {
                    tray(app.handle(), launcher.into())?
                }
                let _ = APP.set(app.handle().clone());
                notify(json!({"event":"started"}));
                Ok(())
            })
            .invoke_handler(tauri::generate_handler![
                research_input,
                research_bytes,
                research_bind,
                research_ready,
                research_close,
                project_request
            ])
            .build(tauri::generate_context!());
        let code = match result {
            Ok(app) => app.run_return(|app, event| match event {
                RunEvent::WindowEvent {
                    label,
                    event: WindowEvent::CloseRequested { .. },
                    ..
                } => {
                    if let Some(w) = app.get_webview_window(&label) {
                        placement::record(&w);
                    }
                }
                RunEvent::ExitRequested {
                    code: None, api, ..
                } => api.prevent_exit(),
                RunEvent::WindowEvent {
                    label,
                    event: WindowEvent::Destroyed,
                    ..
                } => {
                    sessions().lock().unwrap().remove(&label);
                    notify(json!({"event":"closed","window":label}));
                }
                RunEvent::WindowEvent {
                    label,
                    event: WindowEvent::Focused(true),
                    ..
                } => notify(json!({"event":"focus","window":label})),
                _ => {}
            }),
            Err(e) => {
                if !probe {
                    platform::notice(&e.to_string())
                };
                2
            }
        };
        notify(json!({"event":"stopped","code":code}));
    });
    Ok(())
}
#[napi]
pub fn open_window(
    label: String,
    profile: String,
    probe: bool,
    input: Buffer,
    placement: String,
) -> napi::Result<()> {
    let app = APP
        .get()
        .ok_or_else(|| napi::Error::from_reason("host not ready"))?;
    if input.len() > 96 * 1024 * 1024 {
        return Err(napi::Error::from_reason("资料超过窗口容量"));
    }
    sessions().lock().unwrap().insert(
        label.clone(),
        WindowSession {
            input: input.to_vec(),
            documents: HashMap::new(),
            query: None,
            pending: HashMap::new(),
        },
    );
    let result = WebviewWindowBuilder::new(app, &label, WebviewUrl::App("index.html".into()))
        .icon(tauri::include_image!("./icons/window.png"))
        .map_err(|e| napi::Error::from_reason(e.to_string()))?
        .title("科研工作台 · Codex 项目对话")
        .data_directory(profile.into())
        .inner_size(1500., 940.)
        .min_inner_size(920., 640.)
        .visible(false)
        .on_navigation(|url| {
            matches!(url.scheme(), "http" | "https" | "tauri")
                && matches!(url.host_str(), Some("tauri.localhost" | "localhost"))
                && matches!(url.path(), "/" | "/index.html")
        })
        .build();
    if let Ok(w) = &result {
        placement::restore(w, &placement, probe);
    }
    if let Err(e) = result {
        sessions().lock().unwrap().remove(&label);
        return Err(napi::Error::from_reason(e.to_string()));
    }
    Ok(())
}
#[napi]
pub fn respond(label: String, id: u32, body: String) {
    if let Some(s) = sessions().lock().unwrap().get_mut(&label) {
        if let Some(send) = s.pending.remove(&id) {
            let _ = send.send(body);
        }
    }
}
#[napi]
pub fn deliver(label: String, body: String) -> bool {
    let channel = sessions()
        .lock()
        .unwrap()
        .get(&label)
        .and_then(|s| s.query.clone());
    channel.is_some_and(|c| c.send(body).is_ok())
}
#[napi]
pub fn focus_window(label: String) {
    if let Some(w) = APP.get().and_then(|app| app.get_webview_window(&label)) {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}
#[napi]
pub fn notice(message: String) {
    platform::notice(&message)
}
#[napi]
pub fn quit_host() {
    if let Some(app) = APP.get() {
        app.exit(0)
    }
}
