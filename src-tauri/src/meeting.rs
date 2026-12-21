#[cfg(desktop)]
fn digits(s: &str, min: usize, max: usize) -> bool {
    (min..=max).contains(&s.len()) && s.bytes().all(|c| c.is_ascii_digit())
}

#[cfg(desktop)]
fn site_label(s: &str) -> bool {
    (1..=63).contains(&s.len())
        && !s.starts_with('-')
        && !s.ends_with('-')
        && s.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-')
}

#[cfg(desktop)]
fn mts_room(path: &str) -> bool {
    let parts: Vec<_> = path.split('/').collect();
    let ["", "j", owner, event, suffix @ ..] = parts.as_slice() else {
        return false;
    };
    let alias = (1..=63).contains(&owner.len())
        && owner.as_bytes()[0].is_ascii_alphabetic()
        && owner
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"_-".contains(&c));
    (digits(owner, 7, 11) || alias)
        && digits(event, 7, 11)
        && match suffix {
            [] => true,
            ["session", id] => digits(id, 7, 11),
            [token] => token.len() == 33 && token.bytes().all(|c| c.is_ascii_hexdigit()),
            _ => false,
        }
}

#[cfg(desktop)]
fn jazz_room(host: &str, path: &str, query: Option<&str>) -> bool {
    let code = if host == "jazz.sberbank.ru" {
        path.strip_prefix("/tool-")
    } else {
        path.strip_prefix("/calls/")
            .or_else(|| path.strip_prefix('/'))
    };
    let Some(password) = query.and_then(|q| q.strip_prefix("psw=")) else {
        return false;
    };
    let token = password.trim_end_matches('=');
    code.is_some_and(|s| s.len() == 6 && s.bytes().all(|c| c.is_ascii_alphanumeric()))
        && (1..=256).contains(&token.len())
        && password.len() - token.len() <= 2
        && token
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"_-".contains(&c))
}

#[cfg(desktop)]
fn webex_room(path: &str, query: Option<&str>) -> bool {
    if let Some(name) = path.strip_prefix("/meet/") {
        return query.is_none()
            && (1..=64).contains(&name.len())
            && name.bytes().any(|c| c.is_ascii_alphabetic())
            && name
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || b"._-".contains(&c));
    }
    let Some(site) = path
        .strip_prefix('/')
        .and_then(|p| p.strip_suffix("/j.php"))
    else {
        return false;
    };
    let Some((key, id)) = query.and_then(|q| q.split_once('=')) else {
        return false;
    };
    let hex = id.strip_prefix(['m', 'M']).unwrap_or(id);
    (1..=63).contains(&site.len())
        && site
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"_-".contains(&c))
        && key.eq_ignore_ascii_case("MTID")
        && hex.len() == 32
        && hex.bytes().all(|c| c.is_ascii_hexdigit())
}

#[cfg(desktop)]
fn jitsi_room(path: &str) -> bool {
    let Some(name) = path.strip_prefix('/') else {
        return false;
    };
    let compound = name
        .as_bytes()
        .windows(2)
        .any(|p| p[0].is_ascii_lowercase() && p[1].is_ascii_uppercase());
    (6..=128).contains(&name.len())
        && name.as_bytes()[0].is_ascii_alphanumeric()
        && name.as_bytes()[name.len() - 1].is_ascii_alphanumeric()
        && name
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"_-".contains(&c))
        && name.bytes().any(|c| c.is_ascii_alphabetic())
        && (compound
            || name
                .bytes()
                .any(|c| c.is_ascii_digit() || b"_-".contains(&c)))
        && !matches!(
            name.to_ascii_lowercase().as_str(),
            "http-bind" | "xmpp-websocket" | "colibri-ws" | "conference-request"
        )
}

// Keep automatic recognition in step with src/meeting.ts. No general-purpose
// browser or shell command is exposed to imported content.
#[cfg(desktop)]
fn meeting_url(raw: &str) -> Option<tauri::Url> {
    if raw.len() > 4096
        || !raw
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"._~:@%/?&=+,-".contains(&c))
        || !raw.get(..8)?.eq_ignore_ascii_case("https://")
    {
        return None;
    }
    let url = tauri::Url::parse(raw).ok()?;
    let (authority, rest) = raw[8..].split_once('/')?;
    let host = url.host_str()?;
    // Reject even empty credentials, explicit default ports, percent-encoded
    // hostnames and dot segments that the URL parser would otherwise remove.
    if !authority.eq_ignore_ascii_case(host)
        || rest != url.as_str().get(9 + host.len()..)?
        || rest.ends_with('?')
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
    if decoded.contains("//")
        || url.path().to_ascii_lowercase().contains("%2f")
        || decoded
            .bytes()
            .any(|b| !(32..127).contains(&b) || b == b'\\')
    {
        return None;
    }
    let path = url.path().strip_suffix('/').unwrap_or(url.path());
    let zoom = host == "zoom.us" || host.strip_suffix(".zoom.us").is_some_and(site_label);
    let allowed = if host == "meet.google.com" {
        let code = path.strip_prefix('/')?;
        !code.eq_ignore_ascii_case("aaa-aaaa-aaa")
            && code.len() == 12
            && code.bytes().enumerate().all(|(i, c)| {
                if matches!(i, 3 | 8) {
                    c == b'-'
                } else {
                    c.is_ascii_alphabetic()
                }
            })
    } else if zoom {
        match path.split('/').collect::<Vec<_>>().as_slice() {
            ["", "j" | "w", id] => digits(id, 9, 11),
            ["", "my", name] => {
                (5..=40).contains(&name.len())
                    && name.as_bytes()[0].is_ascii_alphabetic()
                    && name.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'.')
            }
            _ => false,
        }
    } else if matches!(host, "teams.microsoft.com" | "teams.live.com") && path.starts_with("/meet/")
    {
        digits(&path[6..], 8, 20)
    } else if host == "teams.microsoft.com" {
        let path = percent_encoding::percent_decode_str(path)
            .decode_utf8()
            .ok()?;
        let (thread, timestamp) = path.strip_prefix("/l/meetup-join/19:")?.split_once('/')?;
        let (id, suffix) = thread.split_once("@thread.")?;
        matches!(suffix, "v2" | "tacv2")
            && !id.is_empty()
            && id
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || b"_=-".contains(&c))
            && digits(timestamp, 1, 20)
    } else if host == "my.mts-link.ru" {
        !path.eq_ignore_ascii_case("/j/MellorinExample/00000000000") && mts_room(path)
    } else if matches!(
        host,
        "telemost.yandex.ru" | "telemost.yandex.com" | "telemost.yandex.by" | "telemost.yandex.kz"
    ) {
        let id = path.strip_prefix("/j/")?;
        digits(id, 10, 10) || digits(id, 14, 14)
    } else if matches!(host, "salutejazz.ru" | "jazz.sber.ru" | "jazz.sberbank.ru") {
        jazz_room(host, path, url.query())
    } else if host.strip_suffix(".webex.com").is_some_and(site_label) {
        webex_room(path, url.query())
    } else if host == "edu.livedigital.space" {
        let room = path.strip_prefix("/room/")?;
        url.query().is_none()
            && room.len() == 10
            && room
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || b"_-".contains(&c))
    } else if host == "meet.jit.si" {
        url.query().is_none() && jitsi_room(path)
    } else {
        false
    };
    allowed.then_some(url)
}

#[cfg(any(target_os = "linux", target_os = "macos"))]
pub(super) fn launch(url: &tauri::Url) -> bool {
    use std::process::Command;
    #[cfg(target_os = "macos")]
    let mut command = Command::new("/usr/bin/open");
    #[cfg(target_os = "linux")]
    let mut command = {
        let mut gio = Command::new("/usr/bin/gio");
        gio.arg("open");
        gio
    };
    // A single argv value; never interpolate the meeting password into a
    // shell script, diagnostic message or log.
    command
        .arg(url.as_str())
        .output()
        .is_ok_and(|out| out.status.success())
}

#[cfg(target_os = "windows")]
pub(super) fn launch(url: &tauri::Url) -> bool {
    use std::ptr::null;
    #[link(name = "shell32")]
    extern "system" {
        fn ShellExecuteW(
            hwnd: isize,
            verb: *const u16,
            file: *const u16,
            params: *const u16,
            dir: *const u16,
            show: i32,
        ) -> isize;
    }
    let target: Vec<_> = url.as_str().encode_utf16().chain([0]).collect();
    // SAFETY: the single NUL-terminated HTTPS target lives for the duration
    // of the call. Use the OS URL association, no cmd.exe or custom arguments.
    unsafe { ShellExecuteW(0, null(), target.as_ptr(), null(), null(), 1) > 32 }
}

#[tauri::command]
pub async fn open_meeting(url: String) -> Result<(), &'static str> {
    #[cfg(desktop)]
    {
        let target = meeting_url(&url).ok_or("invalid-meeting")?;
        if tauri::async_runtime::spawn_blocking(move || launch(&target))
            .await
            .unwrap_or(false)
        {
            return Ok(());
        }
    }
    #[cfg(not(desktop))]
    let _ = url;
    Err("meeting-unavailable")
}

#[cfg(all(test, desktop))]
mod tests {
    use super::*;

    #[test]
    fn only_known_https_rooms_pass_the_shared_frontend_cases() {
        let cases: serde_json::Value =
            serde_json::from_str(include_str!("../../tests/meeting-links.json")).unwrap();
        for value in cases["accepted"].as_object().unwrap().keys() {
            assert!(meeting_url(value).is_some(), "{value}");
        }
        for value in cases["rejected"].as_array().unwrap() {
            assert!(meeting_url(value.as_str().unwrap()).is_none(), "{value}");
        }
        assert!(meeting_url(&format!(
            "https://zoom.us/j/1234567890?pwd={}",
            "x".repeat(4096)
        ))
        .is_none());
    }

    #[test]
    fn demo_invitation_cannot_reach_the_launcher() {
        assert!(meeting_url("https://my.mts-link.ru/j/MellorinExample/00000000000").is_none());
        assert!(meeting_url("https://meet.google.com/aaa-aaaa-aaa").is_none());
        assert!(meeting_url("https://meet.google.com/AAA-AAAA-AAA/?hs=122").is_none());
    }
}
