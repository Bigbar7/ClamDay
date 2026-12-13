#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(feature = "native-smoke")]
mod smoke;
mod store;
use chrono::Local;
use rusqlite::Connection;
use serde_json::Value;
use std::{io::Write, sync::Mutex};
use store::{Result, Snapshot};
use tauri::{
    menu::{Menu, MenuItem},
    tray::TrayIconBuilder,
    AppHandle, Manager, State, WindowEvent,
};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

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
    use objc2_app_kit::{NSApplicationActivationOptions, NSRunningApplication, NSWorkspace};
    pub fn current() -> Option<isize> {
        NSWorkspace::sharedWorkspace()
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
        if label == "capture" && !window.is_visible().unwrap_or(false) {
            *app.state::<Desktop>().previous.lock().unwrap() = focus::current();
        }
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}
#[tauri::command]
fn dismiss(app: AppHandle) -> Result<()> {
    let window = app.get_webview_window("capture").ok_or("找不到速记窗口")?;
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
    tauri::Builder::default()
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .setup(|app| {
            #[cfg(not(feature = "native-smoke"))]
            let dir = app.path().app_data_dir()?;
            #[cfg(feature = "native-smoke")]
            let dir = smoke::directory();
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
            let main = MenuItem::with_id(app, "main", "打开静心日程", true, None::<&str>)?;
            let capture = MenuItem::with_id(app, "capture", "快速记录", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "退出 ClamDay", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&main, &capture, &quit])?;
            TrayIconBuilder::new()
                .icon(app.default_window_icon().unwrap().clone())
                .menu(&menu)
                .on_menu_event(|app, event| menu_action(app, event.id.as_ref()))
                .build(app)?;
            #[cfg(feature = "native-smoke")]
            smoke::start(app.handle().clone());
            Ok(())
        })
        .on_window_event(|window, event| {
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
            dismiss
        ])
        .build(tauri::generate_context!())
        .expect("无法启动静心日程")
        .run(|_app, _event| {
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen { .. } = _event {
                show(_app, "main")
            }
        });
}
