//! Native authorization only. The WebView never receives the callback, verifier or tokens.
use super::{
    api,
    keychain::{self, Login},
    Account, Provider, Result,
};
use oauth2::{
    basic::{
        BasicClient, BasicErrorResponse, BasicErrorResponseType, BasicTokenResponse, BasicTokenType,
    },
    AuthType, AuthUrl, AuthorizationCode, ClientId, ClientSecret, CsrfToken, EndpointNotSet,
    EndpointSet, PkceCodeChallenge, PkceCodeVerifier, RedirectUrl, RefreshToken, RequestTokenError,
    Scope, TokenResponse, TokenUrl,
};
use std::{
    io::{Read, Write},
    net::{TcpListener, TcpStream},
    process::{Command, Stdio},
    time::{Duration, Instant},
};
use tauri::Url;
use zeroize::Zeroizing;

type Client = BasicClient<EndpointSet, EndpointNotSet, EndpointNotSet, EndpointNotSet, EndpointSet>;

pub(super) fn valid_id(provider: Provider, id: &str) -> bool {
    match provider {
        Provider::Google => {
            id.len() <= 255
                && id
                    .strip_suffix(".apps.googleusercontent.com")
                    .is_some_and(|p| {
                        !p.is_empty() && p.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
                    })
        }
        Provider::Microsoft => {
            id.len() == 36
                && id.bytes().enumerate().all(|(i, b)| {
                    if matches!(i, 8 | 13 | 18 | 23) {
                        b == b'-'
                    } else {
                        b.is_ascii_hexdigit()
                    }
                })
        }
        Provider::Imap => false,
    }
}

fn owner_id(provider: Provider) -> Option<String> {
    let (key, built) = match provider {
        Provider::Google => (
            "MELLORIN_GOOGLE_CLIENT_ID",
            option_env!("MELLORIN_GOOGLE_CLIENT_ID"),
        ),
        Provider::Microsoft => (
            "MELLORIN_MICROSOFT_CLIENT_ID",
            option_env!("MELLORIN_MICROSOFT_CLIENT_ID"),
        ),
        Provider::Imap => return None,
    };
    std::env::var(key)
        .ok()
        .or_else(|| built.map(str::to_owned))
        .map(|s| s.trim().to_owned())
        .filter(|id| valid_id(provider, id))
}

pub(super) fn configured(provider: Provider) -> bool {
    owner_id(provider).is_some()
}

fn client(
    provider: Provider,
    id: &str,
    google_secret: impl FnOnce(&str) -> Result<Option<Zeroizing<String>>>,
) -> Result<Client> {
    if !valid_id(provider, id) {
        return Err("mail-config");
    }
    let (auth, token) = match provider {
        Provider::Google => (
            "https://accounts.google.com/o/oauth2/v2/auth",
            "https://oauth2.googleapis.com/token",
        ),
        Provider::Microsoft => (
            "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
            "https://login.microsoftonline.com/common/oauth2/v2.0/token",
        ),
        Provider::Imap => return Err("mail-config"),
    };
    let mut client = BasicClient::new(ClientId::new(id.to_owned()))
        .set_auth_uri(AuthUrl::new(auth.into()).map_err(|_| "mail-config")?)
        .set_token_uri(TokenUrl::new(token.into()).map_err(|_| "mail-config")?)
        .set_auth_type(AuthType::RequestBody);
    if provider == Provider::Google {
        if let Some(secret) = google_secret(id)? {
            client = client.set_client_secret(ClientSecret::new(secret.to_string()));
        }
    }
    Ok(client)
}

fn registered_client(service: &str, provider: Provider, id: &str) -> Result<Client> {
    client(provider, id, |id| {
        // A runtime owner secret can only be used with its own client ID.
        if let Some(secret) = keychain::google_secret(service, id)? {
            return Ok(Some(secret));
        }
        if owner_id(Provider::Google).as_deref() == Some(id) {
            return Ok(std::env::var("MELLORIN_GOOGLE_CLIENT_SECRET")
                .ok()
                .filter(|secret| !secret.is_empty())
                .map(Zeroizing::new));
        }
        Ok(None)
    })
}

fn scopes(provider: Provider) -> &'static [&'static str] {
    match provider {
        Provider::Google => &[
            "https://www.googleapis.com/auth/gmail.readonly",
            "https://www.googleapis.com/auth/gmail.send",
        ],
        Provider::Microsoft => &["User.Read", "Mail.Read", "Mail.Send"],
        Provider::Imap => &[],
    }
}

fn authorize(client: &Client, provider: Provider) -> (Url, CsrfToken, PkceCodeVerifier) {
    let (challenge, verifier) = PkceCodeChallenge::new_random_sha256();
    let mut req = client
        .authorize_url(CsrfToken::new_random)
        .add_scopes(
            scopes(provider)
                .iter()
                .map(|s| Scope::new((*s).to_string())),
        )
        .set_pkce_challenge(challenge);
    if provider == Provider::Google {
        req = req
            .add_extra_param("access_type", "offline")
            .add_extra_param("prompt", "consent");
    } else {
        req = req
            .add_scope(Scope::new("offline_access".to_owned()))
            .add_extra_param("prompt", "select_account");
    }
    let (url, state) = req.url();
    (url, state, verifier)
}

// Ignore unrelated requests (e.g. a favicon), duplicate parameters, stale
// state and browser requests addressed to a different origin.
fn callback(request: &str, host: &str, state: &CsrfToken) -> Option<Result<String>> {
    let mut lines = request.split("\r\n");
    let target = lines
        .next()?
        .strip_prefix("GET ")?
        .strip_suffix(" HTTP/1.1")?;
    if !target.starts_with("/?") || target.contains('#') {
        return None;
    }
    let mut hosts = lines
        .filter_map(|line| line.split_once(':'))
        .filter(|(name, _)| name.eq_ignore_ascii_case("host"));
    if hosts.next()?.1.trim() != host || hosts.next().is_some() {
        return None;
    }
    let url = Url::parse(&format!("http://{host}{target}")).ok()?;
    let mut received = None;
    let mut result = None;
    for (name, value) in url.query_pairs() {
        match name.as_ref() {
            "state" if received.is_none() => received = Some(CsrfToken::new(value.into_owned())),
            "code" if result.is_none() && !value.is_empty() => {
                result = Some(Ok(value.into_owned()))
            }
            "error" if result.is_none() => {
                result = Some(Err(match value.as_ref() {
                    "access_denied" => "mail-cancelled",
                    "invalid_client"
                    | "redirect_uri_mismatch"
                    | "unauthorized_client"
                    | "invalid_scope"
                    | "invalid_request" => "mail-config",
                    _ => "mail-auth",
                }))
            }
            "code" | "error" | "state" => return None,
            _ => (),
        }
    }
    if received.as_ref() == Some(state) {
        result
    } else {
        None
    }
}

fn receive(stream: &mut TcpStream, host: &str, state: &CsrfToken) -> Option<Result<String>> {
    let timeout = Duration::from_secs(2);
    stream.set_nonblocking(false).ok()?;
    stream.set_write_timeout(Some(timeout)).ok()?;
    let mut request = [0; 16 * 1024];
    let mut end = 0;
    let start = Instant::now();
    loop {
        stream
            .set_read_timeout(Some(timeout.checked_sub(start.elapsed())?))
            .ok()?;
        let n = stream.read(&mut request[end..]).ok()?;
        if n == 0 {
            return None;
        }
        end += n;
        if request[..end].ends_with(b"\r\n\r\n") {
            break;
        }
    }
    let result = callback(std::str::from_utf8(&request[..end]).ok()?, host, state);
    let status = if result.is_some() {
        "200 OK"
    } else {
        "400 Bad Request"
    };
    let _ = write!(
        stream,
        "HTTP/1.1 {status}\r\nConnection: close\r\n\
        Content-Type: text/plain; charset=utf-8\r\nCache-Control: no-store\r\n\
        Referrer-Policy: no-referrer\r\nContent-Security-Policy: default-src 'none'\r\n\r\n\
        Return to Mellorin to check the connection."
    );
    result
}

fn wait_for_code(
    listener: TcpListener,
    host: &str,
    state: &CsrfToken,
) -> Result<AuthorizationCode> {
    let start = Instant::now();
    while start.elapsed() < Duration::from_secs(120) {
        match listener.accept() {
            Ok((mut stream, peer)) if peer.ip().is_loopback() => {
                if let Some(result) = receive(&mut stream, host, state) {
                    return result.map(AuthorizationCode::new);
                }
            }
            Ok(_) => (),
            Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                std::thread::sleep(Duration::from_millis(70))
            }
            Err(_) => return Err("mail-network"),
        }
    }
    Err("mail-timeout")
}

fn token_error<E: std::error::Error + 'static>(
    err: RequestTokenError<E, BasicErrorResponse>,
) -> &'static str {
    match err {
        RequestTokenError::ServerResponse(e) => match e.error() {
            BasicErrorResponseType::InvalidClient
            | BasicErrorResponseType::UnauthorizedClient
            | BasicErrorResponseType::InvalidRequest
            | BasicErrorResponseType::InvalidScope => "mail-config",
            _ => "mail-auth",
        },
        RequestTokenError::Request(_) => "mail-network",
        _ => "mail-auth",
    }
}

fn validate(provider: Provider, token: &BasicTokenResponse) -> Result<()> {
    if token.token_type() != &BasicTokenType::Bearer || token.access_token().secret().is_empty() {
        return Err("mail-auth");
    }
    // Providers can allow only part of the permissions requested.
    if let Some(granted) = token.scopes() {
        for expected in scopes(provider) {
            if !granted.iter().any(|s| {
                s.strip_prefix("https://graph.microsoft.com/")
                    .unwrap_or(s)
                    .eq_ignore_ascii_case(expected)
            }) {
                return Err("mail-auth");
            }
        }
    }
    Ok(())
}

pub(super) fn launch(url: &Url) -> Result<()> {
    let mut open = Command::new("/usr/bin/open")
        .env_remove("MELLORIN_GOOGLE_CLIENT_SECRET")
        .arg(url.as_str())
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| "mail-unavailable")?;
    let deadline = Instant::now() + Duration::from_secs(10);
    while Instant::now() < deadline {
        if let Some(status) = open.try_wait().map_err(|_| "mail-unavailable")? {
            return if status.success() {
                Ok(())
            } else {
                Err("mail-unavailable")
            };
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    // Reap only our short-lived launcher. The browser remains independent.
    let _ = open.kill();
    let _ = open.wait();
    Err("mail-timeout")
}

fn registration_id(
    manual_id: Option<&str>,
    previous: impl FnOnce() -> Result<Option<Login>>,
    default: impl FnOnce() -> Result<Option<String>>,
) -> Result<String> {
    if let Some(id) = manual_id.map(str::trim).filter(|s| !s.is_empty()) {
        return Ok(id.to_owned());
    }
    match previous()? {
        Some(Login::OAuth { client_id, .. }) => Ok(client_id),
        Some(Login::Imap(_)) => Err("mail-account"),
        None => default()?.ok_or("mail-config"),
    }
}

pub(super) fn sign_in(
    service: &str,
    provider: Provider,
    manual_id: Option<String>,
    previous: Option<&Account>,
) -> Result<(Account, Login)> {
    let id = registration_id(
        manual_id.as_deref(),
        || match previous
            .map(|account| keychain::get(service, account))
            .transpose()
        {
            Err("mail-account") => Ok(None),
            result => result,
        },
        || {
            if provider == Provider::Google {
                if let Some(id) = keychain::google_default_id(service)? {
                    return Ok(Some(id));
                }
            }
            Ok(owner_id(provider))
        },
    )?;
    let client = registered_client(service, provider, &id)?;
    let listener = TcpListener::bind(("127.0.0.1", 0)).map_err(|_| "mail-network")?;
    listener.set_nonblocking(true).map_err(|_| "mail-network")?;
    let host = listener
        .local_addr()
        .map_err(|_| "mail-network")?
        .to_string();
    let client = client
        .set_redirect_uri(RedirectUrl::new(format!("http://{host}/")).map_err(|_| "mail-config")?);
    let (url, state, verifier) = authorize(&client, provider);
    launch(&url)?;
    let code = wait_for_code(listener, &host, &state)?;
    let http = api::http()?;
    let token = client
        .exchange_code(code)
        .set_pkce_verifier(verifier)
        .request(&http)
        .map_err(token_error)?;
    validate(provider, &token)?;
    let refresh = token
        .refresh_token()
        .filter(|v| !v.secret().is_empty())
        .ok_or("mail-auth")?;
    let account = api::profile(&http, provider, token.access_token().secret())?;
    Ok((
        account,
        Login::OAuth {
            client_id: id,
            refresh: Zeroizing::new(refresh.secret().clone()),
        },
    ))
}

// Every operation gets a short-lived access token. Save a rotated refresh
// token before making any mailbox request, still under the per-account lock.
pub(super) fn access(
    http: &reqwest::blocking::Client,
    service: &str,
    account: &Account,
    id: &str,
    refresh: &str,
) -> Result<Zeroizing<String>> {
    let token = registered_client(service, account.provider, id)?
        .exchange_refresh_token(&RefreshToken::new(refresh.to_owned()))
        .request(http)
        .map_err(token_error)?;
    validate(account.provider, &token)?;
    api::profile(http, account.provider, token.access_token().secret())?
        .require_id(Some(&account.id))?;
    if let Some(new) = token.refresh_token() {
        if new.secret().is_empty() {
            return Err("mail-auth");
        }
        keychain::set(
            service,
            account,
            &Login::OAuth {
                client_id: id.into(),
                refresh: Zeroizing::new(new.secret().clone()),
            },
        )?;
    }
    Ok(Zeroizing::new(token.access_token().secret().clone()))
}

#[cfg(test)]
mod tests {
    use super::*;
    const GOOGLE: &str = "123-test.apps.googleusercontent.com";
    const MS: &str = "00000000-1111-2222-3333-444444444444";

    #[test]
    fn reconnect_keeps_previous_registration_unless_manually_overridden() {
        let manual = "123-manual.apps.googleusercontent.com";
        let another = "123-new.apps.googleusercontent.com";
        let saved = || {
            Ok(Some(Login::OAuth {
                client_id: GOOGLE.to_owned(),
                refresh: Zeroizing::new("synthetic".into()),
            }))
        };
        let default = || Ok(Some(another.to_owned()));
        assert_eq!(
            registration_id(Some(&format!(" {manual} ")), || panic!(), || panic!()).unwrap(),
            manual
        );
        assert_eq!(
            registration_id(Some(" "), saved, || panic!()).unwrap(),
            GOOGLE
        );
        assert_eq!(
            registration_id(None, || Ok(None), default).unwrap(),
            another
        );
        assert_eq!(
            registration_id(None, || Err("mail-keychain"), default),
            Err("mail-keychain")
        );
        assert_eq!(
            registration_id(None, || Ok(None), || Ok(None)),
            Err("mail-config")
        );
    }

    #[test]
    fn desktop_secret_only_reaches_google_token_requests_for_its_client() {
        let c = client(Provider::Google, GOOGLE, |id| {
            assert_eq!(id, GOOGLE);
            Ok(Some(Zeroizing::new("synthetic-secret".to_owned())))
        })
        .unwrap()
        .set_redirect_uri(RedirectUrl::new("http://127.0.0.1:32100/".into()).unwrap());
        let (url, _, verifier) = authorize(&c, Provider::Google);
        assert!(!url.as_str().contains("client_secret"));
        assert!(!url.as_str().contains("synthetic-secret"));
        let mock = |request: oauth2::HttpRequest| -> std::io::Result<oauth2::HttpResponse> {
            assert_eq!(
                request.uri().to_string(),
                "https://oauth2.googleapis.com/token"
            );
            let body = std::str::from_utf8(request.body()).unwrap();
            assert!(body.contains(&format!("client_id={GOOGLE}")));
            assert!(body.contains("client_secret=synthetic-secret"));
            if body.contains("grant_type=authorization_code") {
                assert!(body.contains("code_verifier="));
            } else {
                assert!(body.contains("grant_type=refresh_token"));
            }
            Ok(oauth2::http::Response::builder()
                .status(400)
                .header("content-type", "application/json")
                .body(br#"{"error":"invalid_client"}"#.to_vec())
                .unwrap())
        };
        let code = c
            .exchange_code(AuthorizationCode::new("synthetic".to_owned()))
            .set_pkce_verifier(verifier)
            .request(&mock);
        assert_eq!(code.err().map(token_error), Some("mail-config"));
        let refresh = c
            .exchange_refresh_token(&RefreshToken::new("synthetic".into()))
            .request(&mock);
        assert_eq!(refresh.err().map(token_error), Some("mail-config"));
        assert!(client(Provider::Microsoft, MS, |_| panic!()).is_ok());
        assert!(client(Provider::Google, MS, |_| panic!()).is_err());
        assert_eq!(
            client(Provider::Google, GOOGLE, |_| Err("mail-keychain")).err(),
            Some("mail-keychain")
        );
    }

    #[test]
    fn registration_and_pkce_only_for_expected_official_hosts() {
        for (provider, id, domain) in [
            (Provider::Google, GOOGLE, "accounts.google.com"),
            (Provider::Microsoft, MS, "login.microsoftonline.com"),
        ] {
            let c = client(provider, id, |_| Ok(None))
                .unwrap()
                .set_redirect_uri(RedirectUrl::new("http://127.0.0.1:32100/".into()).unwrap());
            let (url, csrf, verifier) = authorize(&c, provider);
            assert_eq!(url.host_str(), Some(domain));
            assert_eq!(url.scheme(), "https");
            assert!(url
                .query_pairs()
                .any(|(k, v)| k == "code_challenge_method" && v == "S256"));
            assert!(url
                .query_pairs()
                .any(|(k, v)| k == "state" && v == *csrf.secret()));
            assert!(!url.as_str().contains(verifier.secret()));
            assert!(!url.as_str().contains("client_secret"));
            let (other, _, _) = authorize(&c, provider);
            assert_ne!(other, url);
        }
        assert!(!valid_id(
            Provider::Google,
            "example.apps.googleusercontent.com/override"
        ));
        assert!(!valid_id(Provider::Microsoft, GOOGLE));
        assert!(!valid_id(Provider::Imap, MS));
        assert!(client(Provider::Google, "", |_| panic!()).is_err());
    }

    #[test]
    fn callback_requires_exact_host_and_single_matching_state() {
        let state = CsrfToken::new("abc".into());
        let parse = |path: &str| {
            callback(
                &format!("GET {path} HTTP/1.1\r\nHost: 127.0.0.1:35012\r\n\r\n"),
                "127.0.0.1:35012",
                &state,
            )
        };
        assert_eq!(parse("/?code=c%2B1&state=abc"), Some(Ok("c+1".into())));
        assert_eq!(
            parse("/?state=abc&error=access_denied"),
            Some(Err("mail-cancelled"))
        );
        assert_eq!(
            parse("/?state=abc&error=redirect_uri_mismatch"),
            Some(Err("mail-config"))
        );
        for path in [
            "/?state=a&code=x",
            "/?code=x",
            "/?state=abc&code=x&code=y",
            "/?state=abc&state=abc&code=x",
            "/favicon.ico",
            "/?state=abc&code=x&error=bad",
        ] {
            assert!(parse(path).is_none());
        }
        assert!(callback(
            "GET /?code=x&state=abc HTTP/1.1\r\nHost: other\r\n\r\n",
            "127.0.0.1:35012",
            &state
        )
        .is_none());
    }

    #[test]
    fn browser_callback_on_an_ephemeral_port_returns_without_echoing_secrets() {
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let addr = listener.local_addr().unwrap();
        let host = addr.to_string();
        let state = CsrfToken::new("one-use-state".into());
        for (target, expected, status) in [
            ("/?state=stale&code=sample", None, "400 Bad Request"),
            (
                "/?state=one-use-state&code=c%2B1",
                Some(Ok("c+1".into())),
                "200 OK",
            ),
            (
                "/?state=one-use-state&error=access_denied",
                Some(Err("mail-cancelled")),
                "200 OK",
            ),
        ] {
            let mut browser = TcpStream::connect_timeout(&addr, Duration::from_secs(2)).unwrap();
            browser
                .set_read_timeout(Some(Duration::from_secs(2)))
                .unwrap();
            write!(
                browser,
                "GET {target} HTTP/1.1\r\nHost: {host}\r\nConnection: close\r\n\r\n"
            )
            .unwrap();
            let (mut stream, peer) = listener.accept().unwrap();
            assert!(peer.ip().is_loopback());
            assert_eq!(receive(&mut stream, &host, &state), expected);
            drop(stream);
            let mut response = String::new();
            browser.read_to_string(&mut response).unwrap();
            assert!(response.starts_with(&format!("HTTP/1.1 {status}")));
            assert!(response.contains("Cache-Control: no-store"));
            assert!(!response.contains("one-use-state") && !response.contains("code="));
        }
    }

    #[test]
    fn expired_grant_and_missing_registration_return_only_safe_error_codes() {
        let c = client(Provider::Google, GOOGLE, |_| Ok(None)).unwrap();
        for (error, expected) in [
            ("invalid_client", "mail-config"),
            ("invalid_grant", "mail-auth"),
        ] {
            let mock = |request: oauth2::HttpRequest| -> std::io::Result<oauth2::HttpResponse> {
                assert_eq!(
                    request.uri().to_string(),
                    "https://oauth2.googleapis.com/token"
                );
                let params = std::str::from_utf8(request.body()).unwrap();
                assert!(
                    params.contains("grant_type=refresh_token")
                        && params.contains("refresh_token=synthetic")
                );
                assert!(!params.contains("client_secret"));
                let body =
                    serde_json::json!({"error":error,"error_description":"private test details"})
                        .to_string();
                Ok(oauth2::http::Response::builder()
                    .status(400)
                    .header("content-type", "application/json")
                    .body(body.into_bytes())
                    .unwrap())
            };
            let response = c
                .exchange_refresh_token(&RefreshToken::new("synthetic".into()))
                .request(&mock);
            assert_eq!(response.err().map(token_error), Some(expected));
        }
    }

    #[test]
    fn partial_permissions_do_not_establish_a_connection() {
        let mut token: BasicTokenResponse = serde_json::from_str(
            r#"{"access_token":"synthetic","token_type":"Bearer","scope":"User.Read Mail.Read"}"#,
        )
        .unwrap();
        assert!(validate(Provider::Microsoft, &token).is_err());
        token.set_scopes(Some(
            scopes(Provider::Microsoft)
                .iter()
                .map(|s| Scope::new((*s).to_string()))
                .collect(),
        ));
        assert!(validate(Provider::Microsoft, &token).is_ok());
    }
}
