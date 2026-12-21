//! Google Desktop OAuth imports stay entirely in native code.
use super::{keychain, oauth, Provider, Result};
use serde::Deserialize;
use std::{fs, io::Read, path::Path};
use tauri_plugin_dialog::DialogExt;
use zeroize::Zeroizing;

const INVALID: &str = "mail-google-file";
const MAX_BYTES: usize = 64 * 1024;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct DesktopFile {
    installed: DesktopClient,
}

#[derive(Deserialize)]
struct DesktopClient {
    client_id: String,
    client_secret: Zeroizing<String>,
    auth_uri: Option<String>,
    token_uri: Option<String>,
    redirect_uris: Option<Vec<String>>,
}

fn parse(bytes: &[u8]) -> Result<DesktopClient> {
    let bytes = bytes.strip_prefix(b"\xef\xbb\xbf").unwrap_or(bytes);
    let client = serde_json::from_slice::<DesktopFile>(bytes)
        .map_err(|_| INVALID)?
        .installed;
    // Endpoints are fixed in mail_oauth. Never follow URLs supplied by a file.
    if !oauth::valid_id(Provider::Google, &client.client_id)
        || client.client_secret.is_empty()
        || client.client_secret.len() > 512
        || !client.client_secret.bytes().all(|b| b.is_ascii_graphic())
        || !matches!(
            client.auth_uri.as_deref(),
            None | Some(
                "https://accounts.google.com/o/oauth2/auth"
                    | "https://accounts.google.com/o/oauth2/v2/auth"
            )
        )
        || !matches!(
            client.token_uri.as_deref(),
            None | Some(
                "https://oauth2.googleapis.com/token"
                    | "https://accounts.google.com/o/oauth2/token"
            )
        )
        || client.redirect_uris.as_ref().is_some_and(|uris| {
            !uris.iter().any(|u| {
                matches!(
                    u.as_str(),
                    "http://localhost"
                        | "http://localhost/"
                        | "http://127.0.0.1"
                        | "http://127.0.0.1/"
                )
            })
        })
    {
        return Err(INVALID);
    }
    Ok(client)
}

fn read(path: &Path) -> Result<DesktopClient> {
    if !path
        .extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("json"))
    {
        return Err(INVALID);
    }
    let metadata = fs::symlink_metadata(path).map_err(|_| INVALID)?;
    if !metadata.is_file() || metadata.len() > MAX_BYTES as u64 {
        return Err(INVALID);
    }
    let mut bytes = Zeroizing::new(Vec::with_capacity(MAX_BYTES + 1));
    fs::File::open(path)
        .map_err(|_| INVALID)?
        .take(MAX_BYTES as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| INVALID)?;
    if bytes.len() > MAX_BYTES {
        return Err(INVALID);
    }
    parse(&bytes)
}

pub(super) fn import(app: &tauri::AppHandle, service: &str) -> Result<bool> {
    let Some(file) = app
        .dialog()
        .file()
        .add_filter("Google Desktop OAuth", &["json"])
        .blocking_pick_file()
    else {
        return Ok(false);
    };
    let path = file.into_path().map_err(|_| INVALID)?;
    let client = read(&path)?;
    keychain::save_google_client(service, &client.client_id, &client.client_secret)?;
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mail::ProviderSetup;

    const FIXTURE: &str = r#"{"installed":{
        "client_id":"123-test.apps.googleusercontent.com",
        "project_id":"synthetic",
        "auth_uri":"https://accounts.google.com/o/oauth2/auth",
        "token_uri":"https://oauth2.googleapis.com/token",
        "auth_provider_x509_cert_url":"https://www.googleapis.com/oauth2/v1/certs",
        "client_secret":"synthetic-secret",
        "redirect_uris":["http://localhost"]
    }}"#;

    #[test]
    fn read_only_bounded_desktop_json() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("client.JSON");
        assert_eq!(read(&path).err(), Some(INVALID));
        fs::write(&path, format!("\u{feff}{FIXTURE}")).unwrap();
        let client = read(&path).unwrap();
        assert_eq!(client.client_id, "123-test.apps.googleusercontent.com");
        assert_eq!(client.client_secret.as_str(), "synthetic-secret");
        let text = directory.path().join("client.txt");
        fs::write(&text, FIXTURE).unwrap();
        assert_eq!(read(&text).err(), Some(INVALID));
        fs::write(&path, format!("{FIXTURE}{}", " ".repeat(MAX_BYTES))).unwrap();
        assert_eq!(read(&path).err(), Some(INVALID));
    }

    #[test]
    fn invalid_files_never_report_input_or_paths() {
        for input in [
            "{".to_owned(),
            r#"{"type":"service_account"}"#.to_owned(),
            FIXTURE.replace("installed", "web"),
            FIXTURE.replace("\"installed\"", "\"web\":{},\"installed\""),
            FIXTURE.replace("client_secret", "unknown"),
            FIXTURE.replace("synthetic-secret", ""),
            FIXTURE.replace("synthetic-secret", "contains whitespace"),
            FIXTURE.replace("googleusercontent.com", "example.test"),
            FIXTURE.replace("accounts.google.com", "example.test"),
            FIXTURE.replace("oauth2.googleapis.com", "example.test"),
            FIXTURE.replace("http://localhost", "https://example.test"),
        ] {
            assert_eq!(parse(input.as_bytes()).err(), Some(INVALID));
        }
    }

    #[test]
    fn setup_targets_are_closed_and_never_accept_external_urls() {
        for (target, url) in [
            (
                "mailRuPassword",
                "https://account.mail.ru/user/2-step-auth/passwords/",
            ),
            ("appPassword", "https://myaccount.google.com/apppasswords"),
            ("oauth", "https://console.cloud.google.com/auth/clients"),
            (
                "api",
                "https://console.cloud.google.com/apis/library/gmail.googleapis.com",
            ),
        ] {
            let parsed: ProviderSetup = serde_json::from_value(target.into()).unwrap();
            assert_eq!(parsed.url(), url);
        }
        assert!(serde_json::from_value::<ProviderSetup>("https://example.test".into()).is_err());
    }
}
