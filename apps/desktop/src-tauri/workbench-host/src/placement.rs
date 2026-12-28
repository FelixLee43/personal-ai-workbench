use super::{notify, APP};
use napi_derive::napi;
use serde_json::{json, Value};
use tauri::{Manager, PhysicalPosition, PhysicalSize, WebviewWindow};
use windows_sys::Win32::{
    Foundation::POINT,
    UI::WindowsAndMessaging::{GetAncestor, GetCursorPos, WindowFromPoint, GA_ROOT},
};

pub fn record(w: &WebviewWindow) {
    if w.is_minimized().unwrap_or(true) {
        return;
    }
    if let (Ok(p), Ok(s), Ok(Some(mon))) = (w.outer_position(), w.inner_size(), w.current_monitor())
    {
        let m = mon.position();
        let scale = mon.scale_factor();
        notify(json!({"event":"placement","window":w.label(),"body":{
          "name":mon.name(),"mx":m.x,"my":m.y,
          "left":(p.x-m.x) as f64/scale,"top":(p.y-m.y) as f64/scale,
          "width":s.width as f64/scale,"height":s.height as f64/scale,
          "max":w.is_maximized().unwrap_or(false)
        }}));
    }
}
pub fn restore(w: &WebviewWindow, raw: &str, probe: bool) {
    let v: Value = serde_json::from_str(raw).unwrap_or_default();
    let monitors = w.available_monitors().unwrap_or_default();
    let primary = w.primary_monitor().ok().flatten();
    let primary = primary.as_ref().or_else(|| monitors.first());
    let secondary = v["slot"].as_u64() == Some(2);
    let chosen = monitors
        .iter()
        .find(|m| m.name().is_some() && m.name().map(String::as_str) == v["name"].as_str())
        .or_else(|| {
            monitors.iter().find(|m| {
                Some(i64::from(m.position().x)) == v["mx"].as_i64()
                    && Some(i64::from(m.position().y)) == v["my"].as_i64()
            })
        })
        .or_else(|| {
            if secondary {
                monitors
                    .iter()
                    .find(|m| Some(m.position()) != primary.map(|p| p.position()))
            } else {
                None
            }
        })
        .or(primary);
    if let Some(m) = chosen {
        let scale = m.scale_factor();
        let area = m.work_area();
        let width = area.size.width as i32;
        let height = area.size.height as i32;
        let px = |key: &str, d: f64| (v[key].as_f64().unwrap_or(d) * scale).round() as i32;
        let cw = px("width", 1500.).max(500).min((width - 20).max(1));
        let ch = px("height", 940.)
            .max(350)
            .min((height - (52. * scale) as i32).max(1));
        let x = px("left", (width - cw) as f64 / (2. * scale)).clamp(0, (width - cw).max(0));
        let y = px("top", 8.).clamp(0, (height - ch - 32).max(0));
        let _ = w.set_position(PhysicalPosition::new(
            area.position.x + x,
            area.position.y + y,
        ));
        let _ = w.set_size(PhysicalSize::new(cw as u32, ch as u32));
        if !probe && v["max"].as_bool().unwrap_or(secondary) {
            let _ = w.maximize();
        }
    }
    if !probe {
        let _ = w.show();
        let _ = w.set_focus();
    }
}

// Resolve only a sibling belonging to this host. The OS owns cursor routing
// across displays with different DPI. Do not pass another app's handle or data.
#[napi]
pub fn cursor_window(source: String) -> String {
    let Some(app) = APP.get() else {
        return "{}".into();
    };
    let mut pt = POINT { x: 0, y: 0 };
    let root = unsafe {
        if GetCursorPos(&mut pt) == 0 {
            return "{}".into();
        }
        GetAncestor(WindowFromPoint(pt), GA_ROOT)
    };
    for (label, w) in app.webview_windows() {
        if label == source || w.hwnd().ok().map(|h| h.0) != Some(root) {
            continue;
        }
        if let (Ok(origin), Ok(scale)) = (w.inner_position(), w.scale_factor()) {
            return json!({"label":label,"x":(pt.x-origin.x) as f64/scale,"y":(pt.y-origin.y) as f64/scale}).to_string();
        }
    }
    "{}".into()
}
