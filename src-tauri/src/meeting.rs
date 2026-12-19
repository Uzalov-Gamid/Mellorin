// Only the calendar's join action reaches this command. Do not expose a
// general-purpose browser or shell command to imported content.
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
    let digits =
        |s: &str, min, max| (min..=max).contains(&s.len()) && s.bytes().all(|c| c.is_ascii_digit());
    let zoom = host == "zoom.us"
        || host.strip_suffix(".zoom.us").is_some_and(|sub| {
            (1..=63).contains(&sub.len())
                && !sub.starts_with('-')
                && !sub.ends_with('-')
                && sub.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-')
        });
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
    } else {
        false
    };
    allowed.then_some(url)
}

#[cfg(any(target_os = "linux", target_os = "macos"))]
fn launch(url: &tauri::Url) -> bool {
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
fn launch(url: &tauri::Url) -> bool {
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
        assert!(meeting_url("https://meet.google.com/aaa-aaaa-aaa").is_none());
        assert!(meeting_url("https://meet.google.com/AAA-AAAA-AAA/?hs=122").is_none());
    }
}
