// Links from a letter never navigate the WebView. Confirm the normalized
// destination separately from all sender-controlled text and images.
#[cfg(desktop)]
fn mail_url(value: &str) -> Option<tauri::Url> {
    if value.len() > 8192 || value.contains(['\\', '\0', '\r', '\n', '\t']) {
        return None;
    }
    let url = tauri::Url::parse(value).ok()?;
    let domain = url.domain()?.trim_end_matches('.');
    let (_, tld) = domain.rsplit_once('.')?;
    if url.scheme() != "https"
        || !url.username().is_empty()
        || url.password().is_some()
        || url.port().is_some()
        || domain.len() > 253
        || domain.split('.').any(|p| {
            p.is_empty()
                || p.len() > 63
                || !p.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-')
        })
        || matches!(
            tld,
            "local" | "localhost" | "internal" | "onion" | "invalid" | "lan" | "home" | "arpa"
        )
    {
        return None;
    }
    Some(url)
}

#[tauri::command]
pub(crate) async fn mail_open_link(
    app: tauri::AppHandle,
    url: String,
    ru: bool,
) -> Result<(), &'static str> {
    #[cfg(desktop)]
    {
        use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};
        let target = mail_url(&url).ok_or("mail-link")?;
        let domain = target.domain().ok_or("mail-link")?.to_owned();
        let (title, open, cancel) = if ru {
            ("Открыть ссылку из письма в браузере?", "Открыть", "Отмена")
        } else {
            ("Open email link in your browser?", "Open", "Cancel")
        };
        return tauri::async_runtime::spawn_blocking(move || {
            let yes = app
                .dialog()
                .message(domain)
                .title(title)
                .buttons(MessageDialogButtons::OkCancelCustom(
                    open.into(),
                    cancel.into(),
                ))
                .blocking_show();
            if !yes || crate::meeting::launch(&target) {
                Ok(())
            } else {
                Err("mail-link")
            }
        })
        .await
        .unwrap_or(Err("mail-link"));
    }
    #[cfg(not(desktop))]
    {
        let _ = (app, url, ru);
        Err("mail-unavailable")
    }
}

#[cfg(all(test, desktop))]
mod tests {
    #[test]
    fn only_explicit_https_links_to_domains() {
        use super::mail_url;
        assert!(
            mail_url("https://news.example.org/r?x=5&next=https%3A%2F%2Fexample.org").is_some()
        );
        for v in [
            "https://127.0.0.1",
            "https://[::1]/",
            "https://u@news.example.org",
            "https://example.local./",
            "https://host.example.org:80",
            "data:text/html,test",
            "file:///tmp/file",
            "javascript:void(0)",
            "http://example.org",
        ] {
            assert!(mail_url(v).is_none());
        }
    }
}
