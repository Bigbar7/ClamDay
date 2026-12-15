fn main() {
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        println!("cargo:rerun-if-changed=src/capture_drag.m");
        cc::Build::new()
            .file("src/capture_drag.m")
            .flag("-fobjc-arc")
            .flag("-fblocks")
            .compile("capture_drag");
    }
    tauri_build::build()
}
