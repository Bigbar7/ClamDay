//! Native smoke run built only by the explicit native-smoke test feature.
//! Drives our own WKWebViews through Tauri. No OS key or mouse injection.
use super::*;
use std::{sync::mpsc, thread, time::Duration};

pub fn directory() -> std::path::PathBuf {
    let name = std::env::var("CLAMDAY_SMOKE").expect("use npm run test:native");
    assert!(
        name.starts_with("clamday-smoke-")
            && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
    );
    let path = std::env::temp_dir().join(name);
    assert!(path.join(".isolated").is_file());
    path
}

fn eval(window: &tauri::WebviewWindow, script: &str) -> String {
    let (tx, rx) = mpsc::channel();
    window
        .eval_with_callback(script, move |s| {
            let _ = tx.send(s);
        })
        .unwrap();
    rx.recv_timeout(Duration::from_secs(5)).unwrap_or_default()
}

fn wait(what: &str, mut condition: impl FnMut() -> bool) {
    for _ in 0..50 {
        if condition() {
            println!("PASS {what}");
            return;
        }
        thread::sleep(Duration::from_millis(100))
    }
    panic!("timeout: {what}")
}

fn launch_capture(app: &AppHandle, tray: bool) {
    let handle = app.clone();
    app.run_on_main_thread(move || {
        if tray {
            menu_action(&handle, "capture");
        } else {
            shortcut_action(&handle, ShortcutState::Pressed);
        }
    })
    .unwrap();
}

fn upload(main: &tauri::WebviewWindow, body: &str) {
    main.eval(format!(
        r#"(()=>{{
      const f=document.querySelector('#import'),dt=new DataTransfer();
      dt.items.add(new File([{}],"fixture.json",{{type:"application/json"}}));
      f.files=dt.files;
      f.dispatchEvent(new Event("change"));
    }})()"#,
        serde_json::to_string(body).unwrap()
    ))
    .unwrap();
    wait("file preview before confirmation", || {
        eval(
            main,
            "document.querySelector('dialog').innerText.includes('导入预览')",
        ) == "true"
    });
}

fn exercise(app: &AppHandle) {
    thread::sleep(Duration::from_millis(700));
    let main = app.get_webview_window("main").unwrap();
    let popup = app.get_webview_window("capture").unwrap();
    let state = app.state::<Desktop>();
    let snapshot = || state.access(|db| store::read(db)).unwrap();
    assert!(!state.shortcut);
    println!("PASS isolated handlers only, no tray, global shortcut or system focus");
    assert!(drag_capture(main.clone()).is_err());
    println!("PASS reject drag originating in main");
    let location = || {
        popup
            .outer_position()
            .unwrap()
            .to_logical::<i32>(popup.scale_factor().unwrap())
    };
    let expected = directory().join("expected.json");
    wait("main WebView rendered", || {
        eval(&main, "!!document.querySelector('.focus')") == "true"
    });
    if std::env::var_os("CLAMDAY_SECOND_RUN").is_some() {
        launch_capture(app, true);
        wait("tray handler after restart", || popup.is_visible().unwrap());
        let point: [i32; 2] = serde_json::from_slice(&std::fs::read(&expected).unwrap()).unwrap();
        assert_eq!(location(), tauri::LogicalPosition::from(point));
        println!("PASS restarted capture at {point:?}");
        let stage = std::env::var("CLAMDAY_SECOND_RUN").unwrap();
        let snapshot = snapshot();
        let text = if stage == "verify" {
            "明天继续"
        } else {
            "隔离速记"
        };
        assert_eq!(snapshot.rev, if stage == "verify" { 8 } else { 7 });
        assert_eq!(snapshot.data["inbox"][0]["text"], text);
        println!(
            "PASS restart stage {stage} rev {} inbox {text}",
            snapshot.rev
        );
        if stage == "verify" {
            let screen = popup.primary_monitor().unwrap().unwrap();
            let area = screen.work_area();
            let top = area.position.to_logical::<i32>(screen.scale_factor());
            let width = area.size.to_logical::<i32>(screen.scale_factor()).width;
            let outside = tauri::LogicalPosition::new(top.x + width - 280, point[1]);
            let edge = tauri::LogicalPosition::new(top.x + width - 490, point[1]);
            popup.set_position(outside).unwrap();
            assert_eq!(location(), outside);
            popup.close().unwrap();
            wait("native close hides capture", || {
                !popup.is_visible().unwrap()
            });
            launch_capture(app, false);
            wait("reopened clamped inside work area", || {
                popup.is_visible().unwrap() && location() == edge
            });
            println!("PASS clipping {outside:?} -> {edge:?}");
            return;
        }
        assert_eq!(
            eval(
                &main,
                "document.querySelector('#inbox').textContent.includes('隔离速记')"
            ),
            "true"
        );
        let cancel = stage == "cancel";
        let next = tauri::LogicalPosition::new(point[0] - 23, point[1] + 17);
        std::fs::write(&expected, serde_json::to_vec(&[next.x, next.y]).unwrap()).unwrap();
        popup.eval("const field=document.querySelector('input'); field.value='明天整理'; field.setSelectionRange(2,4)").unwrap();
        let details = || {
            eval(&popup, "[field===document.activeElement, field.value, field.selectionStart, field.selectionEnd]")
        };
        let before = details();
        assert_eq!(before, r#"[true,"明天整理",2,4]"#);
        let start = std::time::Instant::now();
        popup.set_position(next).unwrap();
        assert_eq!(location(), next);
        let after = details();
        assert_eq!(after, before);
        println!("PASS native set_position {point:?} -> {next:?}, focus/text/selection {before} -> {after}");
        popup
            .eval("field.setRangeText('继续',field.selectionStart,field.selectionEnd,'end')")
            .unwrap();
        let edited = details();
        assert_eq!(edited, r#"[true,"明天继续",4,4]"#);
        println!("PASS continuation {edited}");
        if cancel {
            popup
                .eval("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))")
                .unwrap();
        } else {
            // Untrusted keydown cannot trigger the browser's implicit submit.
            popup.eval("field.form.requestSubmit()").unwrap();
        }
        while popup.is_visible().unwrap() {
            assert!(start.elapsed() < Duration::from_secs(4));
            thread::sleep(Duration::from_millis(2));
        }
        println!(
            "PASS {stage} hidden, quit now at {:?} after move",
            start.elapsed()
        );
        return;
    }
    assert_eq!(snapshot().rev, 0);
    assert_eq!(
        eval(&main, "document.querySelectorAll('.entry').length"),
        "0"
    );
    main.eval("document.querySelector('#entry').value='测试行动'; document.querySelector('#quick .primary').click()").unwrap();
    wait("main WebView to SQLite", || snapshot().rev == 1);
    assert_eq!(snapshot().data["items"][0]["title"], "测试行动");
    main.close().unwrap();
    wait("main close hides window", || !main.is_visible().unwrap());
    launch_capture(app, false);
    wait("capture shown without main", || {
        popup.is_visible().unwrap() && !main.is_visible().unwrap()
    });
    wait("capture DOM autofocus", || {
        eval(
            &popup,
            "document.activeElement===document.querySelector('input')",
        ) == "true"
    });
    let center = location();
    let monitor = popup.primary_monitor().unwrap().unwrap();
    let work = monitor.work_area();
    let scale = monitor.scale_factor();
    let origin = work.position.to_logical::<i32>(scale);
    let size = work.size.to_logical::<i32>(scale);
    println!("work {origin:?} {size:?}, scale {scale}, center {center:?}");
    assert!((center.x - origin.x - (size.width - 490) / 2).abs() <= 1);
    assert!((center.y - origin.y - (size.height - 108) / 2).abs() <= 1);
    let origin = monitor.position().to_logical::<i32>(scale);
    let moved = tauri::LogicalPosition::new(center.x - 61, center.y + 33);
    popup.set_position(moved).unwrap();
    wait("native set_position, not OS mouse", || location() == moved);
    let pref = directory().join("capture-position.json");
    wait("debounced move persisted", || {
        std::fs::read(&pref)
            .ok()
            .and_then(|v| serde_json::from_slice::<Value>(&v).ok())
            .is_some_and(|v| {
                v["offset"]
                    == serde_json::json!([
                        f64::from(moved.x - origin.x),
                        f64::from(moved.y - origin.y)
                    ])
            })
    });
    let last = tauri::LogicalPosition::new(center.x + 41, center.y - 22);
    popup.set_position(last).unwrap();
    wait("last move", || location() == last);
    launch_capture(app, false);
    assert_eq!(location(), last);
    println!("PASS native positions {center:?} -> {moved:?} -> {last:?}");
    std::fs::write(&expected, serde_json::to_vec(&[last.x, last.y]).unwrap()).unwrap();
    popup.eval("document.querySelector('input').value='隔离速记';document.querySelector('button').click()").unwrap();
    wait("capture saves then hides", || {
        snapshot().rev == 2 && !popup.is_visible().unwrap()
    });
    assert_eq!(snapshot().data["inbox"][0]["text"], "隔离速记");
    assert!(!main.is_visible().unwrap());
    launch_capture(app, true);
    wait("tray handler reopens at final position", || {
        popup.is_visible().unwrap() && location() == last
    });
    launch_capture(app, false);
    thread::sleep(Duration::from_millis(450));
    assert_eq!(location(), last);
    println!(
        "PASS repeated shortcut preserves position. {}",
        std::fs::read_to_string(&pref).unwrap()
    );
    popup.eval("document.querySelector('input').value='取消';document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))").unwrap();
    wait("synthetic Esc hides capture", || {
        !popup.is_visible().unwrap()
    });
    assert_eq!(snapshot().rev, 2);
    assert!(!main.is_visible().unwrap());
    menu_action(app, "main");
    wait("reopen through menu handler", || main.is_visible().unwrap());
    main.eval("window.dispatchEvent(new Event('focus'))")
        .unwrap();
    wait("refresh reads new badge", || {
        eval(&main, "!!document.querySelector('#inbox .badge')") == "true"
    });
    let mut db = store::open(&directory()).unwrap();
    let mut external = store::read(&db).unwrap().data;
    external["capacity"] = serde_json::json!(360);
    let now = Local::now();
    store::save(
        &mut db,
        2,
        external.clone(),
        false,
        &now.date_naive().to_string(),
        &now.to_rfc3339(),
    )
    .unwrap();
    main.eval("document.querySelector('.tick').click()")
        .unwrap();
    wait("SQLite conflict renders only failure", || {
        eval(&main,"document.querySelector('#alert').textContent.includes('未写入')&&!document.querySelector('#toast').textContent")=="true"
    });
    assert_eq!(snapshot().rev, 3);
    assert_eq!(snapshot().data, external);
    main.eval("document.querySelector('[data-act=reload]').click()")
        .unwrap();
    wait("refresh shows competing change", || {
        eval(
            &main,
            "document.querySelector('#axis').innerText.includes('6小时')",
        ) == "true"
    });
    main.eval("document.querySelector('[data-act=data]').click()")
        .unwrap();
    wait("backup settings", || {
        eval(&main, "!!document.querySelector('[data-act=export]')") == "true"
    });
    main.eval("document.querySelector('[data-act=export]').click()")
        .unwrap();
    wait("native export to test folder", || {
        eval(
            &main,
            "document.querySelector('#toast').textContent.includes('已导出')",
        ) == "true"
    });
    let file =
        std::fs::read_to_string(directory().join(format!("ClamDay-{}.json", now.date_naive())))
            .unwrap();
    assert_eq!(serde_json::from_str::<Value>(&file).unwrap(), external);
    upload(&main, include_str!("../../tests/legacy.json"));
    assert_eq!(snapshot().rev, 3);
    main.eval("document.querySelector('dialog .primary').click()")
        .unwrap();
    wait("legacy import committed", || snapshot().rev == 4);
    let imported = snapshot().data;
    assert_eq!(imported["tasks"][0]["title"], "整理画册");
    main.eval("document.querySelector('[data-act=data]').click()")
        .unwrap();
    wait("pre-restore copy listed", || {
        eval(&main, "!!document.querySelector('[data-act=preview]')") == "true"
    });
    main.eval("[...document.querySelectorAll('dialog article')].find(e=>e.textContent.includes('替换前保护')).querySelector('button').click()")
        .unwrap();
    wait("restore confirmation visible", || {
        eval(
            &main,
            "document.querySelector('dialog').innerText.includes('恢复预览')",
        ) == "true"
    });
    assert_eq!(snapshot().rev, 4);
    main.eval("document.querySelector('dialog .primary').click()")
        .unwrap();
    wait("restore old data via protection copy", || {
        snapshot().rev == 5
    });
    assert_eq!(snapshot().data, external);
    // Load our exported file after distinct intervening data.
    let mut modified = external.clone();
    modified["capacity"] = serde_json::json!(375);
    store::save(
        &mut db,
        5,
        modified,
        false,
        &now.date_naive().to_string(),
        &now.to_rfc3339(),
    )
    .unwrap();
    main.eval("window.dispatchEvent(new Event('focus'))")
        .unwrap();
    wait("external change before reimport", || {
        eval(
            &main,
            "document.querySelector('#axis').innerText.includes('6小时15分')",
        ) == "true"
    });
    upload(&main, &file);
    assert_eq!(snapshot().rev, 6);
    main.eval("document.querySelector('dialog .primary').click()")
        .unwrap();
    wait("reimport exported JSON", || snapshot().rev == 7);
    assert_eq!(snapshot().data, external);
    println!("PASS export round trip and protection, triggering quit handler");
}

pub fn start(app: &tauri::App) {
    #[cfg(target_os = "macos")]
    for window in app.webview_windows().values() {
        assert!(!window.is_visible().unwrap());
        // SAFETY: setup runs on the main thread and owns both live NSWindows.
        let native = unsafe {
            &*window
                .ns_window()
                .unwrap()
                .cast::<objc2_app_kit::NSWindow>()
        };
        native.setAlphaValue(0.0);
        native.setIgnoresMouseEvents(true);
    }
    app.get_webview_window("main").unwrap().show().unwrap();
    let app = app.handle().clone();
    thread::spawn(move || {
        if std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| exercise(&app))).is_err() {
            app.exit(1);
        } else {
            menu_action(&app, "quit");
        }
    });
}
