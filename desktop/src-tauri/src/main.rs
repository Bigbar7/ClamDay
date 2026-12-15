#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod placement;
#[cfg(feature = "native-smoke")]
mod smoke;
mod store;
use chrono::Local;
use rusqlite::Connection;
use serde_json::Value;
use std::{io::Write, sync::Mutex};
use store::{Result, Snapshot};
#[cfg(not(feature = "native-smoke"))]
use tauri::{
    menu::{Menu, MenuItem},
    tray::TrayIconBuilder,
};
use tauri::{AppHandle, Manager, State, WindowEvent};
#[cfg(not(feature = "native-smoke"))]
use tauri_plugin_global_shortcut::GlobalShortcutExt;
use tauri_plugin_global_shortcut::ShortcutState;

struct Desktop {
    db: Mutex<Result<Connection>>,
    shortcut: bool,
    previous: Mutex<Option<isize>>,
}
impl Desktop {
    fn access<T>(&self, run: impl FnOnce(&mut Connection) -> Result<T>) -> Result<T> {
        let mut guard = self.db.lock().map_err(|_| "请重启应用")?;
        run(guard.as_mut().map_err(|e| e.clone())?)
    }
}

#[tauri::command]
fn load(state: State<Desktop>) -> Result<Snapshot> {
    state.access(|db| store::read(db))
}
#[tauri::command]
fn shortcut_ready(state: State<Desktop>) -> bool {
    state.shortcut
}
#[tauri::command]
fn save(
    state: State<Desktop>,
    expected: i64,
    data: Value,
    restore: bool,
    date: String,
) -> Result<i64> {
    state.access(|db| {
        let now = Local::now();
        if date != now.date_naive().to_string() {
            return Err("DATE_CHANGED".into());
        }
        store::save(db, expected, data, restore, &date, &now.to_rfc3339())
    })
}
#[tauri::command]
fn backups(state: State<Desktop>) -> Result<Vec<Value>> {
    state.access(|db| store::list(db))
}
#[tauri::command]
fn preview(state: State<Desktop>, kind: String, key: String, stamp: String) -> Result<Value> {
    state.access(|db| store::preview(db, &kind, &key, &stamp))
}

#[tauri::command]
async fn export_json(state: State<'_, Desktop>) -> Result<bool> {
    let data = state.access(|db| store::read(db))?.data;
    let name = format!("ClamDay-{}.json", Local::now().format("%Y-%m-%d"));
    #[cfg(feature = "native-smoke")]
    let path = smoke::directory().join(name);
    #[cfg(not(feature = "native-smoke"))]
    let path = {
        let Some(file) = rfd::AsyncFileDialog::new()
            .set_file_name(name)
            .add_filter("JSON", &["json"])
            .save_file()
            .await
        else {
            return Ok(false);
        };
        file.path().to_owned()
    };
    if !path
        .extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("json"))
    {
        return Err("请选择 .json 文件".into());
    }
    let mut tmp = tempfile::NamedTempFile::new_in(path.parent().ok_or("导出路径无效")?)
        .map_err(|e| e.to_string())?;
    tmp.write_all(data.to_string().as_bytes())
        .map_err(|e| e.to_string())?;
    tmp.as_file().sync_all().map_err(|e| e.to_string())?;
    tmp.persist(path).map_err(|e| e.to_string())?;
    Ok(true)
}

#[cfg(target_os = "macos")]
mod focus {
    use objc2_app_kit::{NSApplicationActivationOptions, NSRunningApplication};
    #[cfg(not(feature = "native-smoke"))]
    pub fn current() -> Option<isize> {
        objc2_app_kit::NSWorkspace::sharedWorkspace()
            .frontmostApplication()
            .map(|a| a.processIdentifier() as isize)
    }
    pub fn restore(pid: isize) {
        if let Some(app) = NSRunningApplication::runningApplicationWithProcessIdentifier(pid as i32)
        {
            app.activateWithOptions(NSApplicationActivationOptions::empty());
        }
    }
}
#[cfg(windows)]
mod focus {
    use windows_sys::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, SetForegroundWindow};
    pub fn current() -> Option<isize> {
        Some(unsafe { GetForegroundWindow() } as isize)
    }
    pub fn restore(hwnd: isize) {
        unsafe {
            SetForegroundWindow(hwnd as _);
        }
    }
}
#[cfg(not(any(windows, target_os = "macos")))]
mod focus {
    pub fn current() -> Option<isize> {
        None
    }
    pub fn restore(_: isize) {}
}

fn show(app: &AppHandle, label: &str) {
    if let Some(window) = app.get_webview_window(label) {
        if label == "capture" {
            let visible = window.is_visible().unwrap_or(false);
            #[cfg(not(feature = "native-smoke"))]
            if !visible {
                *app.state::<Desktop>().previous.lock().unwrap() = focus::current();
            }
            let _ = app
                .state::<placement::Placement>()
                .prepare(&window, visible);
        }
        let _ = window.unminimize();
        let _ = window.show();
        #[cfg(not(feature = "native-smoke"))]
        let _ = window.set_focus();
    }
}

#[cfg(target_os = "macos")]
unsafe extern "C" {
    fn capture_drag_install(window: *mut std::ffi::c_void);
    fn capture_drag_start();
    fn capture_drag_clear();
    fn capture_drag_uninstall();
}

#[tauri::command]
fn drag_capture(window: tauri::WebviewWindow) -> Result<()> {
    if window.label() != "capture" {
        return Err("仅允许移动速记窗口".into());
    }
    #[cfg(target_os = "macos")]
    let result = window.run_on_main_thread(|| unsafe { capture_drag_start() });
    #[cfg(not(target_os = "macos"))]
    let result = window.start_dragging();
    result.map_err(|e| e.to_string())
}

#[tauri::command]
fn dismiss(app: AppHandle) -> Result<()> {
    let window = app.get_webview_window("capture").ok_or("找不到速记窗口")?;
    #[cfg(target_os = "macos")]
    let _ = window.run_on_main_thread(|| unsafe { capture_drag_clear() });
    placement::flush(&app);
    window.hide().map_err(|e| e.to_string())?;
    if let Some(previous) = app.state::<Desktop>().previous.lock().unwrap().take() {
        focus::restore(previous);
    }
    Ok(())
}

fn shortcut_action(app: &AppHandle, state: ShortcutState) {
    if state == ShortcutState::Pressed {
        show(app, "capture")
    }
}

fn menu_action(app: &AppHandle, id: &str) {
    match id {
        "main" => show(app, "main"),
        "capture" => show(app, "capture"),
        "quit" => app.exit(0),
        _ => {}
    }
}

fn main() {
    let builder = tauri::Builder::default();
    #[cfg(all(feature = "native-smoke", target_os = "macos"))]
    let builder = builder.activate_ignoring_other_apps(false);
    let application = builder
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .setup(|app| {
            #[cfg(target_os = "macos")]
            if let Some(window) = app.get_webview_window("capture") {
                // Setup and exit run on the AppKit thread. The monitor borrows
                // this NSWindow weakly and never moves events across threads.
                unsafe { capture_drag_install(window.ns_window()?) };
            }
            #[cfg(not(feature = "native-smoke"))]
            let dir = app.path().app_data_dir()?;
            #[cfg(feature = "native-smoke")]
            let dir = smoke::directory();
            #[cfg(not(feature = "native-smoke"))]
            let preferences = app
                .path()
                .app_local_data_dir()
                .unwrap_or_else(|_| dir.clone());
            #[cfg(feature = "native-smoke")]
            let preferences = dir.clone();
            app.manage(placement::Placement::new(&preferences));
            #[cfg(feature = "native-smoke")]
            let shortcut = false;
            #[cfg(not(feature = "native-smoke"))]
            let shortcut = app
                .global_shortcut()
                .on_shortcut("CommandOrControl+Shift+K", |app, _, event| {
                    shortcut_action(app, event.state)
                })
                .is_ok();
            app.manage(Desktop {
                db: Mutex::new(store::open(&dir)),
                shortcut,
                previous: Mutex::new(None),
            });
            #[cfg(not(feature = "native-smoke"))]
            {
                let main = MenuItem::with_id(app, "main", "打开静心日程", true, None::<&str>)?;
                let capture = MenuItem::with_id(app, "capture", "快速记录", true, None::<&str>)?;
                let quit = MenuItem::with_id(app, "quit", "退出 ClamDay", true, None::<&str>)?;
                let menu = Menu::with_items(app, &[&main, &capture, &quit])?;
                TrayIconBuilder::new()
                    .icon(app.default_window_icon().unwrap().clone())
                    .menu(&menu)
                    .on_menu_event(|app, event| menu_action(app, event.id.as_ref()))
                    .build(app)?;
            }
            #[cfg(feature = "native-smoke")]
            smoke::start(app);
            Ok(())
        })
        .on_window_event(|window, event| {
            #[cfg(target_os = "macos")]
            if window.label() == "capture" && matches!(event, WindowEvent::Focused(false)) {
                let _ = window.run_on_main_thread(|| unsafe { capture_drag_clear() });
            }
            if window.label() == "capture"
                && matches!(
                    event,
                    WindowEvent::Moved(_) | WindowEvent::ScaleFactorChanged { .. }
                )
            {
                if let Some(position) = window.try_state::<placement::Placement>() {
                    position.moved(window.app_handle());
                }
            }
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                if window.label() == "capture" {
                    let _ = dismiss(window.app_handle().clone());
                } else {
                    let _ = window.hide();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            load,
            save,
            shortcut_ready,
            backups,
            preview,
            export_json,
            drag_capture,
            dismiss
        ])
        .build(tauri::generate_context!())
        .expect("无法启动静心日程");
    #[cfg(all(feature = "native-smoke", target_os = "macos"))]
    let application = {
        let mut app = application;
        app.set_activation_policy(tauri::ActivationPolicy::Prohibited);
        app
    };
    application.run(|_app, _event| {
        #[cfg(target_os = "macos")]
        if matches!(_event, tauri::RunEvent::Exit) {
            unsafe { capture_drag_uninstall() };
        }
        if matches!(_event, tauri::RunEvent::ExitRequested { .. }) {
            placement::flush(_app);
        }
        #[cfg(target_os = "macos")]
        if let tauri::RunEvent::Reopen { .. } = _event {
            show(_app, "main")
        }
    });
}
