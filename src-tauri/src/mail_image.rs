//! Remote mail images use a dedicated client. The WebView never fetches a sender's URL.
#[tauri::command]
pub(crate) async fn mail_fetch_image(url: String) -> Result<String, &'static str> {
    #[cfg(target_os = "macos")]
    return native::fetch(&url).await;
    #[cfg(not(target_os = "macos"))]
    {
        let _ = url;
        Err("mail-unavailable")
    }
}

#[cfg(target_os = "macos")]
pub(crate) use native::data_url;

#[cfg(target_os = "macos")]
mod native {
    use base64::{engine::general_purpose::STANDARD, Engine};
    use reqwest::{header, Client, StatusCode, Url};
    use std::{net::IpAddr, time::Duration};
    use tokio::{net::lookup_host, sync::Semaphore, time::timeout};

    const MAX_URL: usize = 8192;
    const MAX_BYTES: usize = 8 * 1024 * 1024;
    const MAX_REDIRECTS: usize = 3;
    const DEADLINE: Duration = Duration::from_secs(12);
    static SLOTS: Semaphore = Semaphore::const_new(4);

    // Check both the container and its dimensions before giving it to the image
    // decoder. Derive the MIME type from the bytes, never from a mail header.
    // Preserve the full original stream so animation frames are retained.
    pub(crate) fn data_url(bytes: &[u8]) -> Option<String> {
        if !(26..=MAX_BYTES).contains(&bytes.len()) {
            return None;
        }
        let mime = if bytes.starts_with(b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR")
            && bytes.ends_with(b"\0\0\0\0IEND\xaeB\x60\x82")
            && bytes.len() > 45
        {
            "image/png"
        } else if (bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a"))
            && bytes.ends_with(b";")
        {
            "image/gif"
        } else if bytes.starts_with(b"\xff\xd8\xff") && bytes.ends_with(b"\xff\xd9") {
            "image/jpeg"
        } else if bytes.starts_with(b"RIFF")
            && &bytes[8..15] == b"WEBPVP8"
            && matches!(bytes[15], b' ' | b'L' | b'X')
            && u32::from_le_bytes(bytes[4..8].try_into().ok()?) as usize == bytes.len() - 8
        {
            "image/webp"
        } else {
            return None;
        };
        let imagesize::ImageSize { width, height } = imagesize::blob_size(bytes).ok()?;
        if !(1..=8192).contains(&width)
            || !(1..=8192).contains(&height)
            || width * height > 16_777_216
        {
            return None;
        }
        let mut src = format!("data:{mime};base64,");
        STANDARD.encode_string(bytes, &mut src);
        Some(src)
    }

    // Only public DNS names, including on every redirect. No local search
    // suffixes, IP literals, credentials, or non-HTTPS service ports.
    fn target(input: &str, base: Option<&Url>) -> Option<Url> {
        if input.is_empty()
            || input.len() > MAX_URL
            || input.contains('\\')
            || input.chars().any(char::is_control)
        {
            return None;
        }
        let mut url = Url::options().base_url(base).parse(input).ok()?;
        let domain = url.domain()?;
        let (_, suffix) = domain.rsplit_once('.')?;
        if url.scheme() != "https"
            || url.port_or_known_default() != Some(443)
            || !url.username().is_empty()
            || url.password().is_some()
            || url.as_str().len() > MAX_URL
            || domain.len() > 253
            || suffix.len() < 2
            || matches!(
                suffix,
                "localhost"
                    | "local"
                    | "localdomain"
                    | "lan"
                    | "home"
                    | "internal"
                    | "corp"
                    | "onion"
                    | "arpa"
                    | "test"
                    | "example"
                    | "invalid"
                    | "alt"
            )
            || domain.split('.').any(|label| {
                label.is_empty()
                    || label.len() > 63
                    || label.starts_with('-')
                    || label.ends_with('-')
                    || !label
                        .bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b == b'-')
            })
        {
            return None;
        }
        url.set_fragment(None);
        Some(url)
    }

    // Exclude the IANA special-purpose ranges. Restrict IPv6 to global unicast
    // 2000::/3, which also excludes mapped IPv4, local and translation prefixes.
    fn public(ip: IpAddr) -> bool {
        match ip {
            IpAddr::V4(ip) => {
                let [a, b, c, _] = ip.octets();
                !(ip.is_private()
                    || ip.is_loopback()
                    || ip.is_link_local()
                    || ip.is_documentation()
                    || a == 0
                    || a >= 224
                    || a == 100 && (64..=127).contains(&b)
                    || a == 198 && matches!(b, 18 | 19)
                    || a == 192
                        && matches!(
                            (b, c),
                            (0, 0) | (31, 196) | (52, 193) | (88, 99) | (175, 48)
                        ))
            }
            IpAddr::V6(ip) => {
                let [a, b, c, ..] = ip.segments();
                a & 0xe000 == 0x2000
                    && a != 0x2002
                    && !(a == 0x2001 && (b <= 0x01ff || b == 0x0db8))
                    && !(a == 0x3fff && b <= 0x0fff)
                    && (a, b, c) != (0x2620, 0x4f, 0x8000)
            }
        }
    }

    async fn download(input: &str) -> Option<String> {
        let mut url = target(input, None)?;
        let _slot = SLOTS.acquire().await.ok()?;
        for hop in 0..=MAX_REDIRECTS {
            let domain = url.domain()?;
            let peers: Vec<_> = lookup_host((domain, 443)).await.ok()?.collect();
            if peers.is_empty() || peers.iter().any(|addr| !public(addr.ip())) {
                return None;
            }
            // Pin exactly the checked addresses while retaining the domain for
            // TLS. Each redirect starts with a new, credential-free client.
            let mut response = Client::builder()
                .https_only(true)
                .no_proxy()
                .referer(false)
                .redirect(reqwest::redirect::Policy::none())
                .retry(reqwest::retry::never())
                .no_gzip()
                .no_brotli()
                .no_deflate()
                .no_zstd()
                .resolve_to_addrs(domain, &peers)
                .connect_timeout(Duration::from_secs(5))
                .timeout(DEADLINE)
                .build()
                .ok()?
                .get(url.clone())
                .header(header::ACCEPT, "image/png,image/jpeg,image/gif,image/webp")
                .send()
                .await
                .ok()?;
            if !peers.contains(&response.remote_addr()?) {
                return None;
            }
            match response.status() {
                StatusCode::OK => (),
                StatusCode::MOVED_PERMANENTLY
                | StatusCode::FOUND
                | StatusCode::SEE_OTHER
                | StatusCode::TEMPORARY_REDIRECT
                | StatusCode::PERMANENT_REDIRECT
                    if hop < MAX_REDIRECTS =>
                {
                    let location = response.headers().get(header::LOCATION)?.to_str().ok()?;
                    url = target(location, Some(&url))?;
                    continue;
                }
                _ => return None,
            }
            if response
                .content_length()
                .is_some_and(|n| n > MAX_BYTES as u64)
            {
                return None;
            }
            let mut bytes = Vec::new();
            while let Some(chunk) = response.chunk().await.ok()? {
                if chunk.len() > MAX_BYTES - bytes.len() {
                    return None;
                }
                bytes.extend_from_slice(&chunk);
            }
            return data_url(&bytes);
        }
        None
    }

    pub(super) async fn fetch(input: &str) -> Result<String, &'static str> {
        // Includes queueing, DNS, all redirects and the streamed response.
        // Never put sender URLs (often containing tracking tokens) into errors.
        timeout(DEADLINE, download(input))
            .await
            .map_err(|_| "mail-timeout")?
            .ok_or("mail-image")
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn validates_each_redirect_before_resolution() {
            let base = target("https://cdn.example.org/path/photo?x=3#abc", None).unwrap();
            assert_eq!(base.as_str(), "https://cdn.example.org/path/photo?x=3");
            assert_eq!(
                target("../hero.gif", Some(&base)).unwrap().as_str(),
                "https://cdn.example.org/hero.gif"
            );
            assert_eq!(
                target("//other.example.org/2", Some(&base))
                    .unwrap()
                    .domain(),
                Some("other.example.org")
            );
            for bad in [
                "javascript:alert(1)",
                "data:image/svg+xml,test",
                "file:///etc/hosts",
                "http://cdn.example.org/",
                "https://cdn.example.org:8080/",
                "https://a:b@cdn.example.org/",
                "https://0x7f000001/",
                "https://127.1/",
                "https://[::ffff:7f00:1]/",
                "https://intranet/",
                "https://printer.local/",
                "https://local.home.arpa/",
                "https://cdn.example.org./",
                "https://a.internal/",
                "https://cdn.example.org\r\n",
            ] {
                assert!(target(bad, None).is_none());
                assert!(target(bad, Some(&base)).is_none());
            }
            assert!(target("//127.0.0.1/image", Some(&base)).is_none());
            assert!(target(&"x".repeat(MAX_URL + 1), Some(&base)).is_none());
        }

        #[test]
        fn rejects_special_networks_including_ipv4_mapped_ipv6() {
            for addr in [
                "0.1.1.1",
                "127.0.0.1",
                "10.1.2.3",
                "100.64.0.1",
                "169.254.169.254",
                "172.20.1.1",
                "192.168.3.4",
                "192.0.0.6",
                "192.88.99.2",
                "198.18.0.1",
                "203.0.113.1",
                "224.1.2.3",
                "255.255.255.255",
                "::1",
                "::ffff:192.168.0.1",
                "64:ff9b::a9fe:a9fe",
                "fe80::1",
                "fd00::1",
                "2001::1234",
                "2001:db8::1",
                "2002:7f00:1::1",
                "3fff:123::1",
                "ff02::1",
            ] {
                assert!(!public(addr.parse().unwrap()), "{addr}");
            }
            for addr in ["8.8.8.8", "2606:4700:4700::1111"] {
                assert!(public(addr.parse().unwrap()));
            }
        }

        #[test]
        fn preserves_animated_gif_and_rejects_bad_rasters() {
            let gif = b"GIF89a\x01\0\x01\0\x80\0\0\0\0\0\xff\xff\xff\x21\xf9\x04\0\x0a\0\0\0,\0\0\0\0\x01\0\x01\0\0\x02\x02\x44\x01\0\x21\xf9\x04\0\x0a\0\0\0,\0\0\0\0\x01\0\x01\0\0\x02\x02\x4c\x01\0;";
            let encoded = data_url(gif).unwrap();
            let payload = encoded.strip_prefix("data:image/gif;base64,").unwrap();
            assert_eq!(STANDARD.decode(payload).unwrap(), gif);
            assert!(data_url(include_bytes!("../icons/32x32.png"))
                .unwrap()
                .starts_with("data:image/png;base64,"));
            assert!(data_url(b"<svg xmlns='http://www.w3.org/2000/svg'/>").is_none());
            assert!(data_url(b"<html><body>not an image</body></html>").is_none());
            assert!(data_url(&gif[..gif.len() - 1]).is_none());
            let mut invalid = *gif;
            invalid[6..10].fill(0xff);
            assert!(data_url(&invalid).is_none());
            invalid[6..10].fill(0);
            assert!(data_url(&invalid).is_none());
            assert!(data_url(&vec![0; MAX_BYTES + 1]).is_none());
        }
    }
}
