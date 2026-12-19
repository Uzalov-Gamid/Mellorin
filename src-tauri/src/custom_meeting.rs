// Manual rooms are never automatically discovered in text. Even an imported
// field must pass a native host confirmation before leaving Mellorin.
#[cfg(desktop)]
fn custom_url(raw: &str) -> Option<tauri::Url> {
    if raw.len() > 4096
        || !raw.get(..8)?.eq_ignore_ascii_case("https://")
        || !raw
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"._~:@%/?&=+,;#!$*-".contains(&c))
    {
        return None;
    }
    let url = tauri::Url::parse(raw).ok()?;
    let (authority, rest) = raw[8..].split_once('/')?;
    let host = url.domain()?;
    let tld = host.rsplit_once('.')?.1;
    if host.len() > 253
        || !authority.eq_ignore_ascii_case(host)
        || url.as_str().get(9 + host.len()..)? != rest
        || host.split('.').any(|s| {
            s.is_empty()
                || s.len() > 63
                || s.starts_with('-')
                || s.ends_with('-')
                || !s.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-')
        })
        || tld.len() < 2
        || !tld.bytes().all(|c| c.is_ascii_alphabetic())
        || matches!(
            tld,
            "local" | "localhost" | "internal" | "onion" | "invalid" | "lan" | "home" | "arpa"
        )
        || host == "meet.google.com"
        || url.path().to_ascii_lowercase().contains("%2f")
        || (url.path() == "/"
            && url.query().unwrap_or("").is_empty()
            && url.fragment().unwrap_or("").is_empty())
    {
        return None;
    }
    let mut bytes = rest.bytes();
    while let Some(c) = bytes.next() {
        if c == b'%' && !(0..2).all(|_| bytes.next().is_some_and(|b| b.is_ascii_hexdigit())) {
            return None;
        }
    }
    let decoded = percent_encoding::percent_decode_str(rest)
        .decode_utf8()
        .ok()?;
    if decoded.starts_with('/') || decoded.contains("//") ||
        decoded.chars().any(|c| c.is_control() || matches!(c, '\\' | '\u{ad}' | '\u{61c}' | '\u{200b}'..='\u{200f}' | '\u{2028}'..='\u{202e}' | '\u{2060}'..='\u{206f}' | '\u{feff}')) {
        return None;
    }
    Some(url)
}

#[tauri::command]
pub async fn confirm_meeting(
    app: tauri::AppHandle,
    url: String,
    ru: bool,
) -> Result<(), &'static str> {
    #[cfg(desktop)]
    {
        use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};

        let target = custom_url(&url).ok_or("invalid-meeting")?;
        let domain = target.domain().ok_or("invalid-meeting")?;
        // Never put the path, meeting key or any user-supplied title into
        // the OS dialog. Only show the literal, normalized domain.
        let (title, message, open, cancel) = if ru {
            ("Открыть ссылку на встречу?", format!("{domain}\n\nMellorin не распознал сервис. Продолжайте, только если доверяете этому сайту."), "Открыть", "Отмена")
        } else {
            ("Open meeting link?", format!("{domain}\n\nMellorin does not recognize this provider. Continue only if you trust this site."), "Open", "Cancel")
        };
        return tauri::async_runtime::spawn_blocking(move || {
            let accepted = app
                .dialog()
                .message(message)
                .title(title)
                .buttons(MessageDialogButtons::OkCancelCustom(
                    open.into(),
                    cancel.into(),
                ))
                .blocking_show();
            if !accepted || super::meeting::launch(&target) {
                Ok(())
            } else {
                Err("meeting-unavailable")
            }
        })
        .await
        .unwrap_or(Err("meeting-unavailable"));
    }
    #[cfg(not(desktop))]
    {
        let _ = (app, url, ru);
        Err("meeting-unavailable")
    }
}

#[cfg(all(test, desktop))]
mod tests {
    use super::*;
    #[test]
    fn only_explicit_safe_https_rooms_can_reach_the_confirmation_prompt() {
        let cases: serde_json::Value =
            serde_json::from_str(include_str!("../../tests/custom-meetings.json")).unwrap();
        for v in cases["accepted"].as_array().unwrap() {
            assert!(custom_url(v.as_str().unwrap()).is_some(), "{v}");
        }
        for v in cases["rejected"].as_array().unwrap() {
            assert!(custom_url(v.as_str().unwrap()).is_none(), "{v}");
        }
        assert!(custom_url(&format!("https://test.example.org/{}", "a".repeat(4096))).is_none());
    }
}
