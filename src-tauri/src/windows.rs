use serde::{Deserialize, Serialize};
use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};
use std::sync::atomic::{AtomicU64, Ordering};
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

// Window arguments can only describe a local calendar position or a task in this database.
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Position {
    day: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    rolling_week: Option<bool>,
    scroll: f64,
    left: f64,
    task: Option<String>,
    original: Option<String>,
    selected: Option<String>,
}
fn label_for(target: &Position) -> Result<String, String> {
    static SEQUENCE: AtomicU64 = AtomicU64::new(1);
    let date = |s: &str| {
        s.len() == 10
            && s.bytes().enumerate().all(|(index, c)| match index {
                4 | 7 => c == b'-',
                _ => c.is_ascii_digit(),
            })
    };
    if !date(&target.day)
        || target.original.as_deref().is_some_and(|d| !date(d))
        || target.selected.as_ref().is_some_and(|v| v.len() > 640)
        || ![target.scroll, target.left]
            .into_iter()
            .all(|v| (0.0..=50000.0).contains(&v))
    {
        return Err("invalid-position".into());
    }
    if let Some(task) = target.task.as_deref() {
        if task.is_empty() || task.len() > 512 {
            return Err("invalid-task".into());
        }
        let mut h = DefaultHasher::new();
        task.hash(&mut h);
        target.original.hash(&mut h);
        return Ok(format!("task-{:x}", h.finish()));
    }
    Ok(format!(
        "calendar-{}",
        SEQUENCE.fetch_add(1, Ordering::Relaxed)
    ))
}
#[tauri::command]
pub async fn open_workspace_window(app: tauri::AppHandle, target: Position) -> Result<(), String> {
    let label = label_for(&target)?;
    let fail = |_: tauri::Error| "window-unavailable".to_owned();
    if let Some(existing) = app.get_webview_window(&label) {
        existing.show().map_err(fail)?;
        existing.unminimize().map_err(fail)?;
        return existing.set_focus().map_err(fail);
    }
    let script = format!(
        "window.__MELLORIN_POSITION__ = {};",
        serde_json::to_string(&target).map_err(|_| "invalid-window")?
    );
    let (width, height) = if target.task.is_some() {
        (600., 760.)
    } else {
        (1300., 850.)
    };
    #[cfg(target_os = "macos")]
    let builder = if target.task.is_none() {
        let config = crate::window_chrome::calendar_config(label);
        WebviewWindowBuilder::from_config(&app, &config).map_err(fail)?
    } else {
        WebviewWindowBuilder::new(&app, label, WebviewUrl::App("index.html".into()))
    };
    #[cfg(not(target_os = "macos"))]
    let builder = WebviewWindowBuilder::new(&app, label, WebviewUrl::App("index.html".into()));
    builder
        .title("Mellorin")
        .inner_size(width, height)
        .min_inner_size(360., 480.)
        .initialization_script(script)
        .disable_drag_drop_handler()
        .center()
        .build()
        .map_err(fail)?;
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    fn position() -> Position {
        Position {
            day: "2030-04-15".into(),
            rolling_week: None,
            scroll: 405.0,
            left: 0.,
            task: None,
            original: None,
            selected: None,
        }
    }
    #[test]
    fn calendar_windows_are_independent_and_task_windows_are_reused() {
        let mut target = position();
        assert_ne!(label_for(&target), label_for(&target));
        target.task = Some("synthetic/task".into());
        let first = label_for(&target).unwrap();
        assert!(first.starts_with("task-"));
        assert!(!first.contains("synthetic"));
        assert_eq!(first, label_for(&target).unwrap());
        target.original = Some("2030-07-12".into());
        assert_ne!(first, label_for(&target).unwrap());
        target.original = None;
        target.task = Some("another".into());
        assert_ne!(first, label_for(&target).unwrap());
        target.day = "not-a-date".into();
        assert!(label_for(&target).is_err());
    }
}
