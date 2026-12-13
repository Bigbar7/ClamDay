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

fn launch_capture(app: &AppHandle) {
    let handle = app.clone();
    app.run_on_main_thread(move || {
        shortcut_action(&handle, ShortcutState::Pressed);
        // Keep the test entirely within ClamDay.
        let state = handle.state::<Desktop>();
        let mut previous = state.previous.lock().unwrap();
        #[cfg(target_os = "macos")]
        if *previous == Some(std::process::id() as isize) {
            return;
        }
        *previous = None;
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
    assert!(state.shortcut, "global shortcut unavailable");
    println!("PASS tray created and global shortcut registered");
    wait("main WebView rendered", || {
        eval(&main, "!!document.querySelector('.focus')") == "true"
    });
    if std::env::var_os("CLAMDAY_SECOND_RUN").is_some() {
        assert_eq!(snapshot().rev, 7);
        assert_eq!(snapshot().data["inbox"][0]["text"], "隔离速记");
        assert_eq!(
            eval(
                &main,
                "document.querySelector('#inbox').textContent.includes('隔离速记')"
            ),
            "true"
        );
        println!("PASS process restart and persisted first-run actions");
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
    launch_capture(app);
    wait("capture shown without main", || {
        popup.is_visible().unwrap() && !main.is_visible().unwrap()
    });
    println!(
        "Capture input selected: {}",
        eval(
            &popup,
            "document.activeElement===document.querySelector('input')"
        )
    );
    popup.eval("document.querySelector('input').value='隔离速记';document.querySelector('button').click()").unwrap();
    wait("capture saves then hides", || {
        snapshot().rev == 2 && !popup.is_visible().unwrap()
    });
    assert_eq!(snapshot().data["inbox"][0]["text"], "隔离速记");
    assert!(!main.is_visible().unwrap());
    launch_capture(app);
    wait("second capture", || popup.is_visible().unwrap());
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

pub fn start(app: AppHandle) {
    thread::spawn(move || {
        if std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| exercise(&app))).is_err() {
            app.exit(1);
        } else {
            menu_action(&app, "quit");
        }
    });
}
