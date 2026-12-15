//! Capture-only preference. Never apply a saved position from a move event.
use serde::{Deserialize, Serialize};
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    sync::{mpsc, Mutex},
    time::Duration,
};
use tauri::{AppHandle, Manager, Monitor, WebviewWindow};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
struct Saved {
    display: String,
    origin: [i32; 2],
    // Offset in logical units from the monitor origin, independent of taskbar changes.
    offset: [f64; 2],
}

#[derive(Debug)]
struct Screen {
    display: String,
    origin: [i32; 2],
    work: [i32; 2],
    size: [u32; 2],
    scale: f64,
}

// AppKit has one global coordinate space in points. Tao multiplies each
// origin by *that screen's* backing scale, including on secondary screens.
// Windows instead has one virtual desktop in physical pixels.
fn units(scale: f64) -> f64 {
    if cfg!(target_os = "macos") {
        scale
    } else {
        1.0
    }
}

impl Screen {
    fn from(m: &Monitor) -> Option<Self> {
        let scale = m.scale_factor();
        let area = m.work_area();
        if !scale.is_finite() || scale <= 0.0 || area.size.width == 0 || area.size.height == 0 {
            return None;
        }
        let divisor = units(scale);
        Some(Self {
            display: m.name().cloned().unwrap_or_default(),
            origin: m.position().to_logical::<i32>(divisor).into(),
            work: area.position.to_logical::<i32>(divisor).into(),
            size: area.size.to_logical::<u32>(divisor).into(),
            scale: scale / divisor,
        })
    }

    fn save(&self, point: [i32; 2]) -> Saved {
        Saved {
            display: self.display.clone(),
            origin: self.origin,
            offset: std::array::from_fn(|i| {
                (f64::from(point[i]) - f64::from(self.origin[i])) / self.scale
            }),
        }
    }

    fn place(&self, offset: Option<[f64; 2]>, logical_size: [f64; 2]) -> [i32; 2] {
        std::array::from_fn(|i| {
            let lo = f64::from(self.work[i]);
            let room = (f64::from(self.size[i]) - (logical_size[i] * self.scale).round()).max(0.0);
            let target = offset.map_or(lo + room / 2.0, |p| {
                f64::from(self.origin[i]) + p[i] * self.scale
            });
            target.round().clamp(lo, lo + room) as i32
        })
    }
}

fn restore(screens: &[Screen], saved: Option<&Saved>, size: [f64; 2]) -> [i32; 2] {
    if let Some(saved) = saved {
        let mut matches = screens.iter().filter(|s| s.display == saved.display);
        // Model names may be identical on a pair of Mac displays.
        if let Some(screen) = matches.clone().find(|s| s.origin == saved.origin) {
            return screen.place(Some(saved.offset), size);
        }
        if let Some(screen) = matches.next() {
            if matches.next().is_none() && !saved.display.is_empty() && screen.origin != [0, 0] {
                return screen.place(Some(saved.offset), size);
            }
        }
    }
    screens[0].place(None, size)
}

fn read(path: &Path) -> Option<Saved> {
    let meta = fs::metadata(path).ok()?;
    if !meta.is_file() || meta.len() > 4096 {
        return None;
    }
    let saved: Saved = serde_json::from_slice(&fs::read(path).ok()?).ok()?;
    saved
        .offset
        .iter()
        .all(|v| v.abs() < 1_000_000.0)
        .then_some(saved)
}

fn write(path: &Path, saved: &Saved) -> std::io::Result<()> {
    let dir = path.parent().unwrap();
    fs::create_dir_all(dir)?;
    let mut tmp = tempfile::NamedTempFile::new_in(dir)?;
    tmp.write_all(&serde_json::to_vec(saved)?)?;
    tmp.persist(path)?;
    Ok(())
}

pub struct Placement {
    path: PathBuf,
    saved: Mutex<Option<Saved>>,
    moved: mpsc::SyncSender<AppHandle>,
}

impl Placement {
    pub fn new(dir: &Path) -> Self {
        let path = dir.join("capture-position.json");
        let (moved, events) = mpsc::sync_channel::<AppHandle>(1);
        // One timer for all move events. Query the actual window on the UI
        // thread after settling, never persist coordinates from a queued event.
        let _ = std::thread::Builder::new()
            .name("capture-position".into())
            .spawn(move || {
                while let Ok(app) = events.recv() {
                    while events.recv_timeout(Duration::from_millis(350)).is_ok() {}
                    let handle = app.clone();
                    if app.run_on_main_thread(move || flush(&handle)).is_err() {
                        break;
                    }
                }
            });
        Self {
            saved: Mutex::new(read(&path)),
            path,
            moved,
        }
    }

    pub fn moved(&self, app: &AppHandle) {
        let _ = self.moved.try_send(app.clone());
    }

    pub fn prepare(&self, window: &WebviewWindow, visible: bool) -> tauri::Result<()> {
        let mut screens: Vec<_> = window
            .available_monitors()?
            .iter()
            .filter_map(Screen::from)
            .collect();
        if screens.is_empty() {
            return window.center();
        }
        if let Some(primary) = window.primary_monitor()?.as_ref().and_then(Screen::from) {
            if let Some(i) = screens.iter().position(|m| m.origin == primary.origin) {
                screens.swap(0, i);
            }
        }
        let size = window
            .outer_size()?
            .to_logical::<f64>(window.scale_factor()?);
        // A repeated shortcut can precede the pending save. Only clamp the
        // live position in that case, never replay the earlier preference.
        let saved = if visible {
            current(window)
        } else {
            self.saved.lock().unwrap().clone()
        };
        let [x, y] = restore(&screens, saved.as_ref(), size.into());
        if visible && position(window) == Some([x, y]) {
            return Ok(());
        }
        #[cfg(target_os = "macos")]
        window.set_position(tauri::LogicalPosition::new(x, y))?;
        #[cfg(not(target_os = "macos"))]
        window.set_position(tauri::PhysicalPosition::new(x, y))?;
        Ok(())
    }

    fn remember(&self, next: Saved) {
        let mut saved = self.saved.lock().unwrap();
        if saved.as_ref() != Some(&next) {
            let _ = write(&self.path, &next);
            *saved = Some(next);
        }
    }
}

fn position(w: &WebviewWindow) -> Option<[i32; 2]> {
    Some(
        w.outer_position()
            .ok()?
            .to_logical::<i32>(units(w.scale_factor().ok()?))
            .into(),
    )
}

fn current(w: &WebviewWindow) -> Option<Saved> {
    let monitor = w.current_monitor().ok()??;
    Some(Screen::from(&monitor)?.save(position(w)?))
}

pub fn flush(app: &AppHandle) {
    let Some(w) = app.get_webview_window("capture") else {
        return;
    };
    if w.is_visible().unwrap_or(false) && !w.is_minimized().unwrap_or(true) {
        if let Some(saved) = current(&w) {
            app.state::<Placement>().remember(saved);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const POPUP: [f64; 2] = [490., 108.];

    fn primary() -> Screen {
        Screen {
            display: "A".into(),
            origin: [0, 0],
            work: [0, 30],
            size: [1440, 820],
            scale: 1.,
        }
    }
    fn left() -> Screen {
        Screen {
            display: "B".into(),
            origin: [-1920, -240],
            work: [-1920, -200],
            size: [1920, 1040],
            scale: 1.5,
        }
    }

    #[test]
    fn first_show_disconnect_and_ambiguous_name() {
        assert_eq!(restore(&[primary()], None, POPUP), [475, 386]);
        let saved = left().save([-1349, -142]);
        assert_eq!(restore(&[primary()], Some(&saved), POPUP), [475, 386]);
        let twin = || Screen {
            display: "B".into(),
            ..primary()
        };
        assert_eq!(
            restore(&[twin(), left()], Some(&saved), POPUP),
            [-1349, -142]
        );
        assert_eq!(restore(&[twin()], Some(&saved), POPUP), [475, 386]);
    }

    #[test]
    fn negative_secondary_dpi_change_and_no_drift() {
        let saved = left().save([-1620, -60]);
        let changed = Screen {
            origin: [-2560, -240],
            work: [-2560, -200],
            size: [2560, 1400],
            scale: 2.,
            ..left()
        };
        assert_eq!(
            restore(&[primary(), changed], Some(&saved), POPUP),
            [-2160, 0]
        );
        for scale in [1., 1.25, 1.5, 1.75, 2.] {
            let s = Screen { scale, ..left() };
            for x in -1920..-980 {
                let p = [x, -129];
                assert_eq!(s.place(Some(s.save(p).offset), POPUP), p);
            }
        }
    }

    #[test]
    fn menu_taskbar_and_edges() {
        let saved = primary().save([942, 740]);
        let changed = Screen {
            work: [40, 70],
            size: [1260, 640],
            ..primary()
        };
        assert_eq!(changed.place(Some(saved.offset), POPUP), [810, 602]);
        assert_eq!(changed.place(Some([-20., 5.]), POPUP), [40, 70]);
        assert_eq!(left().place(Some([1919., 1200.]), POPUP), [-735, 678]);
        let tiny = Screen {
            size: [320, 90],
            ..primary()
        };
        assert_eq!(tiny.place(None, POPUP), [0, 30]);
    }

    #[test]
    fn bad_preferences_and_failed_write_still_keep_session_position() {
        let dir = tempfile::tempdir().unwrap();
        let p = Placement::new(dir.path());
        for bad in [
            "",
            "null",
            "{broken",
            r#"{"display":"A","origin":[0,0],"offset":[1e17,1]}"#,
        ] {
            fs::write(&p.path, bad).unwrap();
            assert_eq!(read(&p.path), None);
        }
        let saved = primary().save([12, 34]);
        p.remember(saved.clone());
        assert_eq!(read(&p.path), Some(saved.clone()));
        fs::remove_file(&p.path).unwrap();
        p.remember(saved);
        assert!(!p.path.exists(), "unchanged position must not rewrite");
        fs::create_dir(&p.path).unwrap();
        let final_frame = left().save([-1357, 33]);
        assert!(write(&p.path, &final_frame).is_err());
        p.remember(final_frame.clone());
        assert_eq!(*p.saved.lock().unwrap(), Some(final_frame));
        assert!(p.path.is_dir());
    }
}
