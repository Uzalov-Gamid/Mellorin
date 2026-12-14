use reqwest::{Client, Url};
use std::net::{IpAddr, SocketAddr, ToSocketAddrs};
use std::time::Duration;
use tauri_plugin_dialog::DialogExt;

const MAX_FILE: usize = 12 * 1024 * 1024;
const MAX_EXPORT: usize = 256 * 1024 * 1024;

#[tauri::command]
pub async fn export_file(
    app: tauri::AppHandle,
    kind: String,
    text: String,
) -> Result<bool, String> {
    if !matches!(kind.as_str(), "ics" | "json") || text.len() > MAX_EXPORT {
        return Err("invalid-format".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let path = app
            .dialog()
            .file()
            .add_filter("Mellorin", &[&kind])
            .set_file_name(format!("Mellorin.{kind}"))
            .blocking_save_file();
        let Some(file) = path else {
            return Ok(false);
        };
        let mut path = file.into_path().map_err(|_| "invalid-location")?;
        if path.extension().is_none() {
            path.set_extension(&kind);
        }
        if path.extension().and_then(|v| v.to_str()) != Some(&kind) {
            return Err("invalid-format".into());
        }
        std::fs::write(path, text).map_err(|_| "write-failed".to_string())?;
        Ok(true)
    })
    .await
    .map_err(|_| "file-picker-failed")?
}

fn public(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(a) => {
            let [x, y, z, _] = a.octets();
            !(a.is_private()
                || a.is_loopback()
                || a.is_link_local()
                || a.is_documentation()
                || x == 0
                || x >= 224
                || (x == 100 && (64..=127).contains(&y))
                || (x == 192 && y == 0 && z == 0)
                || (x == 198 && (y == 18 || y == 19)))
        }
        IpAddr::V6(a) => {
            (a.segments()[0] & 0xe000) == 0x2000
                && a.segments()[0] != 0x2002
                && !(a.segments()[0] == 0x2001 && matches!(a.segments()[1], 0 | 0xdb8))
        }
    }
}

// Calendar feed URLs can include private tokens. They never go into logs or
// error messages. Pin public addresses and do not forward links to redirects.
fn feed_url(value: &str) -> Result<Url, String> {
    if value.len() > 4096 {
        return Err("invalid-url".into());
    }
    let normalized = value.trim().replacen("webcal://", "https://", 1);
    let mut url = Url::parse(&normalized).map_err(|_| "invalid-url")?;
    if url.scheme() != "https"
        || url.port_or_known_default() != Some(443)
        || !url.username().is_empty()
        || url.password().is_some()
        || url
            .domain()
            .is_none_or(|d| !d.contains('.') || d.ends_with(".local") || d.ends_with(".localhost"))
    {
        return Err("invalid-url".into());
    }
    url.set_fragment(None);
    Ok(url)
}
#[tauri::command]
pub async fn read_feed(value: String) -> Result<String, String> {
    let url = feed_url(&value)?;
    let host = url.domain().ok_or("invalid-url")?.to_owned();
    let domain = host.clone();
    let addresses =
        tauri::async_runtime::spawn_blocking(move || -> Result<Vec<SocketAddr>, String> {
            let addresses = (domain.as_str(), 443)
                .to_socket_addrs()
                .map_err(|_| "network-error")?
                .filter(|s| public(s.ip()))
                .collect::<Vec<_>>();
            if addresses.is_empty() {
                return Err("unavailable".into());
            }
            Ok(addresses)
        })
        .await
        .map_err(|_| "unavailable")??;
    let client = Client::builder()
        .no_proxy()
        .https_only(true)
        .redirect(reqwest::redirect::Policy::none())
        .resolve_to_addrs(&host, &addresses)
        .timeout(Duration::from_secs(15))
        .build()
        .map_err(|_| "unavailable")?;
    let mut response = client
        .get(url)
        .header("Accept", "text/calendar, text/plain;q=0.8")
        .send()
        .await
        .map_err(|_| "network-error")?;
    if !response.status().is_success() {
        return Err("unavailable".into());
    }
    let mut data = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| "network-error")? {
        if data.len() + chunk.len() > MAX_FILE {
            return Err("too-large".into());
        }
        data.extend_from_slice(&chunk);
    }
    let text = String::from_utf8(data).map_err(|_| "invalid-feed")?;
    if !text
        .trim_start_matches('\u{feff}')
        .trim_start()
        .starts_with("BEGIN:VCALENDAR")
    {
        return Err("invalid-feed".into());
    }
    Ok(text)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_a_public_https_feed() {
        assert_eq!(
            feed_url("webcal://example.com/a.ics").unwrap().scheme(),
            "https"
        );
        for bad in [
            "http://example.org/a",
            "https://localhost/a",
            "file:///tmp/x",
            "https://a:b@example.org/x",
            "https://127.0.0.1/",
            "https://host.local/a",
            "https://example.net:8443/path",
        ] {
            assert!(feed_url(bad).is_err());
        }
        for address in [
            "10.0.0.3",
            "::1",
            "fc00::1",
            "::ffff:127.0.0.1",
            "169.254.169.254",
            "100.65.0.3",
            "192.168.10.2",
        ] {
            assert!(!public(address.parse().unwrap()));
        }
        assert!(public("1.1.1.1".parse().unwrap()));
    }
}
