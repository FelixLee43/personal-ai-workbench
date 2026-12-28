fn main() {
    tauri_build::build();
    // A Node native module is a DLL, so Windows reads its activation context at resource 2.
    println!("cargo:rustc-cdylib-link-arg=/MANIFEST:EMBED,ID=2");
    println!("cargo:rerun-if-changed=dll.manifest");
    println!(
        "cargo:rustc-cdylib-link-arg=/MANIFESTINPUT:{}/dll.manifest",
        env!("CARGO_MANIFEST_DIR")
    );
}
