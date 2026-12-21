//! Manual mailboxes. Only implicit TLS for IMAP and authenticated TLS for
//! submission. Read-only accounts never contact an outgoing server.
use super::{Account, Config, Message, Result, LIMIT};
use imap::{types::Flag, Client, Session};
use lettre::transport::smtp::{
    authentication::{Credentials, Mechanism},
    client::{AsyncSmtpConnection, TlsParameters, TlsVersion},
    extension::ClientId,
};
use native_tls::{Protocol, TlsConnector, TlsStream};
use std::{
    io::{self, Read, Write},
    net::{IpAddr, SocketAddr, TcpStream},
    time::{Duration, Instant},
};
use tauri::async_runtime::block_on;
use tokio::time::timeout;

#[path = "mail_imap_history.rs"]
mod history;
pub(super) use history::{detail, page};

const TIMEOUT: Duration = Duration::from_secs(15);
// Include the HTML alternative and small inline images without fetching
// arbitrarily large attachments. The session also caps the whole page.
const MAX_CHUNK: usize = 1024 * 1024;

fn valid_host(host: &str) -> bool {
    let Some((_, suffix)) = host.rsplit_once('.') else {
        return false;
    };
    host.len() <= 253
        && suffix.len() >= 2
        && suffix.bytes().all(|b| b.is_ascii_alphabetic())
        && !matches!(
            suffix.to_ascii_lowercase().as_str(),
            "local" | "localhost" | "internal" | "arpa" | "onion" | "lan" | "home"
        )
        && host.split('.').all(|label| {
            !label.is_empty()
                && label.len() <= 63
                && !label.starts_with('-')
                && !label.ends_with('-')
                && label
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'-')
        })
}

impl Config {
    fn user(&self) -> &str {
        self.username.as_deref().unwrap_or(&self.email)
    }

    pub(super) fn validate(&self) -> Result<()> {
        super::message::address(&self.email)?;
        if self.imap_port != 993
            || (!self.read_only
                && (!matches!(self.smtp_port, 465 | 587) || !valid_host(&self.smtp_host)))
            || !self.user().eq_ignore_ascii_case(&self.email)
            || !valid_host(&self.imap_host)
            || [self.user(), self.password.as_str()]
                .iter()
                .any(|v| v.trim().is_empty() || v.len() > 1024 || v.chars().any(char::is_control))
        {
            return Err("mail-invalid");
        }
        Ok(())
    }
}

fn public(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(a) => {
            let [x, y, z, _] = a.octets();
            !(a.is_private()
                || a.is_documentation()
                || a.is_link_local()
                || a.is_loopback()
                || x == 0
                || x >= 224
                || (x == 100 && (64..=127).contains(&y))
                || (x == 198 && (y == 18 || y == 19))
                || (x == 192 && y == 0 && z == 0))
        }
        IpAddr::V6(a) => {
            let [first, second, ..] = a.segments();
            (first & 0xe000) == 0x2000
                && first != 0x2002
                && !(first == 0x2001 && (second <= 0x1ff || second == 0xdb8))
        }
    }
}

// Pin the address used for the socket. TLS still validates the original DNS name.
fn resolve(host: &str, port: u16) -> Result<Vec<SocketAddr>> {
    let peers: Vec<_> = block_on(async {
        timeout(
            Duration::from_secs(8),
            tokio::net::lookup_host((host, port)),
        )
        .await
    })
    .map_err(|_| "mail-timeout")?
    .map_err(|_| "mail-network")?
    .filter(|s| public(s.ip()))
    .take(4)
    .collect();
    if peers.is_empty() {
        return Err("mail-network");
    }
    Ok(peers)
}

// Limit an entire IMAP exchange, including unsolicited responses and literals
// from servers which ignore partial BODY requests.
struct Bounded<T> {
    inner: T,
    left: usize,
    deadline: Instant,
}
impl<T: Read> Read for Bounded<T> {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        if self.left == 0 {
            return Err(io::ErrorKind::FileTooLarge.into());
        }
        if Instant::now() > self.deadline {
            return Err(io::ErrorKind::TimedOut.into());
        }
        let len = self.left.min(buf.len());
        let n = self.inner.read(&mut buf[..len])?;
        self.left -= n;
        Ok(n)
    }
}
impl<T: Write> Write for Bounded<T> {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        self.inner.write(buf)
    }
    fn flush(&mut self) -> io::Result<()> {
        self.inner.flush()
    }
}

fn imap_error(err: imap::Error) -> &'static str {
    match err {
        imap::Error::Io(e) if e.kind() == io::ErrorKind::FileTooLarge => "mail-limit",
        imap::Error::Io(e)
            if matches!(
                e.kind(),
                io::ErrorKind::TimedOut | io::ErrorKind::WouldBlock
            ) =>
        {
            "mail-timeout"
        }
        imap::Error::No(_) => "mail-auth",
        _ => "mail-network",
    }
}

type Inbox = Session<Bounded<TlsStream<TcpStream>>>;

fn open(config: &Config) -> Result<Inbox> {
    config.validate()?;
    let peers = resolve(&config.imap_host, config.imap_port)?;
    let connector = TlsConnector::builder()
        .min_protocol_version(Some(Protocol::Tlsv12))
        .build()
        .map_err(|_| "mail-tls")?;
    open_peer(config, &peers, &connector)
}

fn open_peer(config: &Config, peers: &[SocketAddr], connector: &TlsConnector) -> Result<Inbox> {
    let socket = peers
        .iter()
        .find_map(|addr| TcpStream::connect_timeout(addr, Duration::from_secs(5)).ok())
        .ok_or("mail-network")?;
    socket
        .set_read_timeout(Some(TIMEOUT))
        .map_err(|_| "mail-network")?;
    socket
        .set_write_timeout(Some(TIMEOUT))
        .map_err(|_| "mail-network")?;
    let tls = connector
        .connect(&config.imap_host, socket)
        .map_err(|_| "mail-tls")?;
    let mut client = Client::new(Bounded {
        inner: tls,
        left: MAX_CHUNK * (LIMIT + 2),
        deadline: Instant::now() + Duration::from_secs(60),
    });
    let greeting = client.read_greeting().map_err(imap_error)?;
    if !greeting.to_ascii_uppercase().starts_with(b"* OK ") {
        return Err("mail-network");
    }
    client
        .login(config.user(), &config.password)
        .map_err(|(err, _)| imap_error(err))
}

fn read_inbox<T: Read + Write>(
    session: &mut Session<T>,
    account: &Account,
) -> Result<Vec<Message>> {
    let folder = session.examine("INBOX").map_err(imap_error)?;
    if folder.exists == 0 {
        return Ok(vec![]);
    }
    let start = folder.exists.saturating_sub(LIMIT as u32 - 1).max(1);
    let query = format!("(UID FLAGS INTERNALDATE RFC822.SIZE BODY.PEEK[]<0.{MAX_CHUNK}>)");
    let fetched = session
        .fetch(format!("{start}:{}", folder.exists), query)
        .map_err(imap_error)?;
    let mut messages = Vec::new();
    for row in fetched.iter().take(LIMIT) {
        // Flag updates need not contain a message body.
        let (Some(uid), Some(raw)) = (row.uid, row.body()) else {
            continue;
        };
        let id = format!("{}-{uid}", folder.uid_validity.unwrap_or_default());
        let unread = !row.flags().contains(&Flag::Seen);
        let date = row
            .internal_date()
            .map(|d| d.timestamp_millis())
            .unwrap_or_default();
        let clipped = row.size.is_some_and(|total| total as usize > raw.len());
        messages.push(Message::from_mime(account, id, raw, unread, date, clipped)?);
    }
    messages.reverse();
    Ok(messages)
}

pub(super) fn inbox(config: &Config, account: &Account) -> Result<Vec<Message>> {
    let mut session = open(config)?;
    let rows = read_inbox(&mut session, account)?;
    let _ = session.logout();
    Ok(rows)
}

async fn smtp(
    config: &Config,
    peers: &[SocketAddr],
    tls: TlsParameters,
) -> Result<AsyncSmtpConnection> {
    let name = ClientId::default();
    let mut conn = AsyncSmtpConnection::connect_tokio1(
        peers,
        Some(Duration::from_secs(5)),
        &name,
        (config.smtp_port == 465).then(|| tls.clone()),
        None,
    )
    .await
    .map_err(|err| {
        if err.is_tls() {
            "mail-tls"
        } else {
            "mail-network"
        }
    })?;
    if config.smtp_port == 587 {
        if !conn.can_starttls() {
            return Err("mail-tls");
        }
        conn.starttls(tls, &name).await.map_err(|_| "mail-tls")?;
    }
    if !conn.is_encrypted() {
        return Err("mail-tls");
    }
    let credentials = Credentials::new(config.user().to_owned(), config.password.clone());
    let reply = conn
        .auth(&[Mechanism::Plain, Mechanism::Login], &credentials)
        .await
        .map_err(|_| "mail-auth")?;
    if !reply.has_code(235) {
        return Err("mail-auth");
    }
    Ok(conn)
}

pub(super) fn verify(config: &Config) -> Result<()> {
    verify_session(config, open(config)?, || exchange(config, None))
}

fn verify_session<T: Read + Write>(
    config: &Config,
    mut session: Session<T>,
    check_submission: impl FnOnce() -> Result<()>,
) -> Result<()> {
    session.examine("INBOX").map_err(imap_error)?;
    let _ = session.logout();
    if config.read_only {
        return Ok(());
    }
    // Preserve the distinction between an IMAP login failure and a verified
    // inbox with an unavailable SMTP service. Never downgrade automatically.
    check_submission().map_err(|issue| match issue {
        "mail-auth" => "mail-smtp-auth",
        "mail-tls" => "mail-smtp-tls",
        _ => "mail-smtp-unavailable",
    })
}

pub(super) fn submit(config: &Config, letter: &lettre::Message) -> Result<()> {
    exchange(config, Some(letter))
}

fn exchange(config: &Config, letter: Option<&lettre::Message>) -> Result<()> {
    // Enforce the mode stored in Keychain even for a stale or forged UI
    // command, before any SMTP lookup, connection or credential exchange.
    if config.read_only {
        return Err("mail-read-only");
    }
    config.validate()?;
    let peers = resolve(&config.smtp_host, config.smtp_port)?;
    let tls = TlsParameters::builder(config.smtp_host.clone())
        .set_min_tls_version(TlsVersion::Tlsv12)
        .build()
        .map_err(|_| "mail-tls")?;
    exchange_peer(config, &peers, tls, letter)
}

fn exchange_peer(
    config: &Config,
    peers: &[SocketAddr],
    tls: TlsParameters,
    letter: Option<&lettre::Message>,
) -> Result<()> {
    block_on(async {
        // A TCP connect timeout alone doesn't bound the TLS handshake or greeting.
        let mut conn = timeout(Duration::from_secs(25), smtp(config, peers, tls))
            .await
            .map_err(|_| "mail-timeout")??;
        if let Some(letter) = letter {
            timeout(
                Duration::from_secs(30),
                conn.send(letter.envelope(), &letter.formatted()),
            )
            .await
            .map_err(|_| "mail-send")?
            .map_err(|_| "mail-send")?;
        }
        // No resubmission when the server accepted DATA but disconnected on QUIT.
        let _ = timeout(Duration::from_secs(2), conn.quit()).await;
        Ok(())
    })
}

#[cfg(test)]
#[path = "mail_loopback.rs"]
mod loopback;

#[cfg(test)]
mod tests {
    use super::*;
    use std::{cell::RefCell, io::Cursor, rc::Rc};

    fn config() -> Config {
        Config {
            email: "a@example.test".into(),
            username: None,
            password: "synthetic".into(),
            imap_host: "imap.example.test".into(),
            imap_port: 993,
            read_only: false,
            smtp_host: "smtp.example.test".into(),
            smtp_port: 465,
        }
    }

    #[test]
    fn only_tls_ports_public_hosts_and_single_line_credentials() {
        let mut c = config();
        assert!(c.validate().is_ok());
        c.username = Some("different@example.test".into());
        assert!(c.validate().is_err());
        c.username = None;
        c.smtp_port = 587;
        assert!(c.validate().is_ok());
        c.smtp_port = 25;
        assert!(c.validate().is_err());
        c.smtp_port = 465;
        c.imap_port = 143;
        assert!(c.validate().is_err());
        c.imap_port = 993;
        c.password = "invalid\r\n".into();
        assert!(c.validate().is_err());
        for v in [
            "localhost",
            "127.0.0.1",
            "host.local",
            "bad@host.test",
            "a.test/",
            "a.test:465",
            "a..test",
            "a.test\n",
        ] {
            assert!(!valid_host(v));
        }
        for v in [
            "127.0.0.1",
            "0.0.0.0",
            "10.0.0.1",
            "100.64.0.1",
            "169.254.169.254",
            "::1",
            "::ffff:127.0.0.1",
            "fe80::1",
        ] {
            assert!(!public(v.parse().unwrap()));
        }
    }

    pub(super) struct Fixture(pub(super) Cursor<Vec<u8>>, pub(super) Rc<RefCell<Vec<u8>>>);
    impl Read for Fixture {
        fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
            self.0.read(buf)
        }
    }
    impl Write for Fixture {
        fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
            self.1.borrow_mut().extend_from_slice(buf);
            Ok(buf.len())
        }
        fn flush(&mut self) -> io::Result<()> {
            Ok(())
        }
    }

    #[test]
    fn read_only_requires_imap_tls_and_never_uses_smtp() {
        let mut old = serde_json::to_value(config()).unwrap();
        old.as_object_mut().unwrap().remove("readOnly");
        let before: Config = serde_json::from_value(old).unwrap();
        assert!(!before.read_only);
        before.validate().unwrap();
        let mut reader: Config = serde_json::from_value(serde_json::json!({
            "email":"reader@example.test", "password":"fixture",
            "imapHost":"imap.example.test", "imapPort":993, "readOnly":true
        }))
        .unwrap();
        reader.validate().unwrap();
        assert_eq!(exchange(&reader, None), Err("mail-read-only"));
        reader.imap_port = 143;
        assert_eq!(reader.validate(), Err("mail-invalid"));
        reader.imap_port = 993;
        reader.read_only = false;
        assert_eq!(reader.validate(), Err("mail-invalid"));

        // Old UI state cannot bypass the saved restriction, even when the
        // incoming command names a mailbox with previously valid SMTP settings.
        let mut locked = config();
        locked.read_only = true;
        let letter = lettre::Message::builder()
            .from("reader@example.test".parse().unwrap())
            .to("recipient@example.test".parse().unwrap())
            .body("fixture".to_owned())
            .unwrap();
        assert_eq!(submit(&locked, &letter), Err("mail-read-only"));
    }

    fn inbox_check(success: bool) -> Session<Fixture> {
        let status = if success { "OK" } else { "NO" };
        let server = format!("* OK ready\r\na1 OK logged in\r\na2 {status} inbox\r\n* BYE closing\r\na3 OK closed\r\n");
        let mut client = Client::new(Fixture(
            Cursor::new(server.into_bytes()),
            Default::default(),
        ));
        client.read_greeting().unwrap();
        client.login("reader", "fixture").ok().unwrap()
    }

    #[test]
    fn only_a_verified_inbox_can_be_connected_read_only() {
        let mut reader = config();
        reader.read_only = true;
        assert_eq!(
            verify_session(&reader, inbox_check(false), || panic!("SMTP")),
            Err("mail-auth")
        );
        verify_session(&reader, inbox_check(true), || panic!("SMTP")).unwrap();
        reader.read_only = false;
        for (error, expected) in [
            ("mail-network", "mail-smtp-unavailable"),
            ("mail-timeout", "mail-smtp-unavailable"),
            ("mail-auth", "mail-smtp-auth"),
            ("mail-tls", "mail-smtp-tls"),
        ] {
            assert_eq!(
                verify_session(&reader, inbox_check(true), || Err(error)),
                Err(expected)
            );
        }
    }

    #[test]
    fn bounded_traffic_and_timeouts_in_the_blocking_worker() {
        let mut limited = Bounded {
            inner: Cursor::new(b"abcd"),
            left: 1,
            deadline: Instant::now() + TIMEOUT,
        };
        let mut buf = [0; 4];
        assert_eq!(limited.read(&mut buf).unwrap(), 1);
        assert_eq!(
            limited.read(&mut buf).unwrap_err().kind(),
            io::ErrorKind::FileTooLarge
        );
        limited.left = 1;
        limited.deadline = Instant::now() - Duration::from_secs(1);
        assert_eq!(
            limited.read(&mut buf).unwrap_err().kind(),
            io::ErrorKind::TimedOut
        );
        // Same runtime path as SMTP. A stalled greeting cannot block indefinitely.
        let timed_out = block_on(tauri::async_runtime::spawn_blocking(|| {
            block_on(async {
                timeout(Duration::from_millis(5), std::future::pending::<()>())
                    .await
                    .is_err()
            })
        }))
        .unwrap();
        assert!(timed_out);
    }

    #[test]
    fn synthetic_imap_reads_latest_without_marking_seen() {
        let raw = "From: Alex <alex@example.test>\r\nSubject: sample\r\n\r\nOnly a test";
        let server=format!("* OK ready\r\na1 OK logged in\r\n* 31 EXISTS\r\n* OK [UIDVALIDITY 72] valid\r\na2 OK [READ-ONLY] ready\r\n* 31 FETCH (UID 56 FLAGS () RFC822.SIZE {} BODY[]<0> {{{}}}\r\n{})\r\na3 OK fetched\r\n",raw.len(),raw.len(),raw);
        let commands = Rc::new(RefCell::new(Vec::new()));
        let mut client = Client::new(Fixture(Cursor::new(server.into_bytes()), commands.clone()));
        client.read_greeting().unwrap();
        let mut session = client.login("test", "synthetic").ok().unwrap();
        let account = Account::new(super::super::Provider::Imap, "a@example.test").unwrap();
        let rows = read_inbox(&mut session, &account).unwrap();
        assert_eq!(rows.len(), 1);
        assert!(rows[0].unread);
        assert_eq!(rows[0].id, "72-56");
        assert_eq!(rows[0].body, "Only a test");
        let sent = String::from_utf8(commands.borrow().clone()).unwrap();
        assert!(sent.contains("EXAMINE") && sent.contains("FETCH 7:31"));
        assert!(sent.contains("BODY.PEEK[]<0.") && !sent.contains("STORE"));
    }
}
