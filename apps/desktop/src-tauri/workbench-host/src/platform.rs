//! Windows launch signals are scoped to this user and desktop session.
use std::{
    path::Path,
    ptr::{null, null_mut},
};
use windows_sys::Win32::{
    Foundation::{GetLastError, ERROR_ALREADY_EXISTS, WAIT_OBJECT_0},
    System::{
        Registry::*,
        Threading::{CreateEventW, CreateMutexW, WaitForMultipleObjects, INFINITE},
    },
    UI::WindowsAndMessaging::*,
};
fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(Some(0)).collect()
}
const RUN: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
const NAME: &str = "ResearchWorkbench";
fn startup(path: &Path) -> String {
    format!("\"{}\" --background", path.display())
}
pub fn configured(path: &Path) -> bool {
    let mut text = [0u16; 2048];
    let mut len = (text.len() * 2) as u32;
    // All names and values are nul-terminated UTF-16 strings.
    unsafe {
        RegGetValueW(
            HKEY_CURRENT_USER,
            wide(RUN).as_ptr(),
            wide(NAME).as_ptr(),
            RRF_RT_REG_SZ,
            null_mut(),
            text.as_mut_ptr().cast(),
            &mut len,
        ) == 0
            && String::from_utf16_lossy(&text[..(len as usize / 2).saturating_sub(1)])
                == startup(path)
    }
}
pub fn set_login(path: &Path, enable: bool) {
    let value = wide(&startup(path));
    unsafe {
        if enable {
            RegSetKeyValueW(
                HKEY_CURRENT_USER,
                wide(RUN).as_ptr(),
                wide(NAME).as_ptr(),
                REG_SZ,
                value.as_ptr().cast(),
                (value.len() * 2) as u32,
            );
        } else if configured(path) {
            RegDeleteKeyValueW(HKEY_CURRENT_USER, wide(RUN).as_ptr(), wide(NAME).as_ptr());
        }
    }
}
pub fn notice(text: &str) {
    let message = wide(text);
    std::thread::spawn(move || unsafe {
        MessageBoxW(
            null_mut(),
            message.as_ptr(),
            wide("科研工作台").as_ptr(),
            MB_OK | MB_ICONINFORMATION,
        );
    });
}
pub fn register(prefix: String) -> bool {
    // These handles deliberately live until the host exits, including while in the tray.
    unsafe {
        let mutex = CreateMutexW(null(), 1, wide(&prefix).as_ptr());
        if mutex.is_null() || GetLastError() == ERROR_ALREADY_EXISTS {
            return false;
        }
    }
    std::thread::spawn(move || unsafe {
        let methods = ["open", "new", "exit"];
        let events =
            methods.map(|n| CreateEventW(null(), 0, 0, wide(&format!("{prefix}.{n}")).as_ptr()));
        if events.iter().any(|p| p.is_null()) {
            return;
        }
        loop {
            let i =
                WaitForMultipleObjects(3, events.as_ptr(), 0, INFINITE).wrapping_sub(WAIT_OBJECT_0);
            let Some(cmd) = methods.get(i as usize) else {
                break;
            };
            super::notify(serde_json::json!({"event":cmd}));
        }
    });
    true
}
