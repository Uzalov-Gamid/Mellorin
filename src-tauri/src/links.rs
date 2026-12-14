use std::{collections::VecDeque, sync::Mutex};

#[derive(Default)]
pub struct TaskLinks(Mutex<VecDeque<String>>);

#[cfg(desktop)]
const MAX_PENDING: usize = 16;

// Match taskRef in lists.ts. IDs are opaque and may contain escaped slashes or
// question marks. Never interpret a decoded ID as a path, command or URL.
#[cfg(desktop)]
fn valid_task_link(link: &str) -> bool {
    use time::{macros::format_description, Date};
    let Some(rest) = link.strip_prefix("mellorin://task/") else {
        return false;
    };
    let id = match rest.split_once('?') {
        None => rest,
        Some((id, query)) => {
            let Some(date) = query.strip_prefix("date=") else {
                return false;
            };
            if date.len() != 10
                || !("1900-01-01"..="2200-12-31").contains(&date)
                || Date::parse(date, format_description!("[year]-[month]-[day]")).is_err()
            {
                return false;
            }
            id
        }
    };
    if id.is_empty() || id.len() > 3 * 512 {
        return false;
    }
    let mut bytes = id.bytes();
    while let Some(c) = bytes.next() {
        if c == b'%' {
            if !(0..2).all(|_| bytes.next().is_some_and(|b| b.is_ascii_hexdigit())) {
                return false;
            }
        } else if !c.is_ascii_alphanumeric() && !b"-_.!~*'()".contains(&c) {
            return false;
        }
    }
    percent_encoding::percent_decode_str(id)
        .decode_utf8()
        .is_ok_and(|key| {
            key.len() <= 512
                && !matches!(
                    key.as_ref(),
                    "." | ".." | "__proto__" | "constructor" | "prototype"
                )
                && !key.chars().any(char::is_control)
        })
}

impl TaskLinks {
    #[cfg(desktop)]
    fn enqueue(&self, link: &str) -> bool {
        if !valid_task_link(link) {
            return false;
        }
        let mut pending = self.0.lock().unwrap_or_else(|e| e.into_inner());
        // get_current and on_open_url can both report the same launch.
        if pending.back().is_some_and(|last| last == link) {
            return false;
        }
        if pending.len() == MAX_PENDING {
            pending.pop_front();
        }
        pending.push_back(link.to_owned());
        true
    }

    fn take(&self, label: &str) -> Vec<String> {
        if label != "main" {
            return Vec::new();
        }
        self.0
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .drain(..)
            .collect()
    }
}

// Pull from the Rust queue after subscribing. No URL from a webview event
// payload reaches the UI, and opening another window cannot replay a link.
#[tauri::command]
pub fn take_task_links(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, TaskLinks>,
) -> Vec<String> {
    state.take(window.label())
}

#[cfg(desktop)]
pub fn show_main(app: &tauri::AppHandle) {
    use tauri::{Emitter, Manager, WebviewWindowBuilder};

    // A task popout may still be running after the main window was closed.
    // Rebuild only the bundled main window, off the OS event callback thread.
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let main = app.get_webview_window("main").or_else(|| {
            let config = app
                .config()
                .app
                .windows
                .iter()
                .find(|w| w.label == "main")?;
            WebviewWindowBuilder::from_config(&app, config)
                .ok()?
                .build()
                .ok()
        });
        if let Some(window) = main {
            let _ = window.show();
            let _ = window.unminimize();
            let _ = window.set_focus();
            let _ = window.emit_to("main", "task-links-ready", ());
        }
    });
}

#[cfg(desktop)]
fn deliver(app: &tauri::AppHandle, urls: Vec<tauri::Url>) {
    use tauri::Manager;

    let queue = app.state::<TaskLinks>();
    let mut changed = false;
    for url in urls {
        changed |= queue.enqueue(url.as_str());
    }
    if changed {
        show_main(app);
    }
}

#[cfg(desktop)]
pub fn install(app: &tauri::App) -> tauri_plugin_deep_link::Result<()> {
    use tauri_plugin_deep_link::DeepLinkExt;

    let handle = app.handle().clone();
    app.deep_link()
        .on_open_url(move |event| deliver(&handle, event.urls()));
    if let Some(urls) = app.deep_link().get_current()? {
        deliver(app.handle(), urls);
    }
    Ok(())
}

#[cfg(all(test, desktop))]
mod tests {
    use super::*;

    #[test]
    fn only_task_links_with_a_single_encoded_id_and_valid_date_are_allowed() {
        for link in [
            "mellorin://task/a",
            "mellorin://task/one%2Ftwo%3Fx%23%F0%9F%9A%80?date=2000-02-29",
            "mellorin://task/a-Z_.!~*'()?date=1900-01-01",
            "mellorin://task/123?date=2200-12-31",
        ] {
            let url = tauri::Url::parse(link).unwrap();
            assert_eq!(url.as_str(), link);
            assert!(valid_task_link(url.as_str()), "{link}");
        }
        for link in [
            "https://task/id",
            "mellorin://open/id",
            "mellorin://task@other/id",
            "mellorin://task:80/id",
            "mellorin://task/",
            "mellorin://task/abc/def",
            "mellorin://task/..",
            "mellorin://task/%2E%2e",
            "mellorin://task/%FF",
            "mellorin://task/%80",
            "mellorin://task/%2",
            "mellorin://task/%zz",
            "mellorin://task/%0A",
            "mellorin://task/%00",
            "mellorin://task/id#open",
            "mellorin://task/id?date=1900-02-29",
            "mellorin://task/id?date=2201-01-01",
            "mellorin://task/id?date=2026-04-31",
            "mellorin://task/id?date=2026-2-2",
            "mellorin://task/id?date=2026-01-01&url=https://example.com",
            "mellorin://task/id?cmd=delete",
            "mellorin://task/id?date=2026-01-01?date=2026-01-02",
        ] {
            assert!(!valid_task_link(link), "{link}");
        }
        assert!(!valid_task_link(&format!(
            "mellorin://task/{}",
            "a".repeat(513)
        )));
    }

    #[test]
    fn launch_is_delivered_once_to_main_and_can_be_reopened_later() {
        let links = TaskLinks::default();
        let launch = "mellorin://task/a";
        assert!(links.enqueue(launch));
        assert!(!links.enqueue(launch));
        assert!(!links.enqueue("file:///example"));
        assert!(links.take("task-1").is_empty());
        assert!(links.take("calendar-2").is_empty());
        assert_eq!(links.take("main"), [launch]);
        assert!(links.take("main").is_empty());
        assert!(links.enqueue(launch));
        assert_eq!(links.take("main"), [launch]);
    }

    #[test]
    fn a_burst_before_the_window_is_ready_keeps_recent_links_in_order() {
        let links = TaskLinks::default();
        for n in 0..MAX_PENDING + 2 {
            assert!(links.enqueue(&format!("mellorin://task/{n}")));
        }
        let taken = links.take("main");
        assert_eq!(taken.len(), MAX_PENDING);
        assert_eq!(taken[0], "mellorin://task/2");
        assert_eq!(
            taken[MAX_PENDING - 1],
            format!("mellorin://task/{}", MAX_PENDING + 1)
        );
    }
}
