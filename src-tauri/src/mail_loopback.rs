//! Optional macOS integration test. Start a real SMTP and IMAP server on
//! ephemeral loopback ports. Only this test process trusts its temporary CA.
//! cargo test --locked --lib mail::imap_transport::loopback -- --ignored --nocapture
use super::*;
use crate::mail::{keychain, message, Outgoing, Provider};
use base64::{engine::general_purpose::STANDARD, Engine};
use lettre::transport::smtp::client::Certificate;
use serde::Deserialize;
use std::{
    io::{BufRead, BufReader},
    process::{Command, Stdio},
};

#[derive(Deserialize)]
struct Ports {
    imap: u16,
    smtp: u16,
    starttls: u16,
    ca: String,
}

fn local(port: u16) -> SocketAddr {
    ([127, 0, 0, 1], port).into()
}

// Even if an assertion fails, remove only the entry created under our random
// test namespace. Never enumerate or modify production Keychain services.
struct Fixture<'a> {
    service: String,
    account: &'a Account,
}
impl Drop for Fixture<'_> {
    fn drop(&mut self) {
        let _ = keychain::remove(&self.service, self.account);
    }
}

#[test]
#[ignore = "uses Go and a temporary macOS Keychain entry for a synthetic local mailbox"]
fn tls_mailbox_round_trip() {
    let mut server = Command::new("go")
        .current_dir(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../scripts/mail-loopback"
        ))
        .args(["run", "-mod=readonly", "."])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let mut line = String::new();
    BufReader::new(server.stdout.take().unwrap())
        .read_line(&mut line)
        .unwrap();
    let ports: Ports = serde_json::from_str(&line).unwrap();
    let der = STANDARD.decode(&ports.ca).unwrap();
    let connector = TlsConnector::builder()
        .min_protocol_version(Some(Protocol::Tlsv12))
        .add_root_certificate(native_tls::Certificate::from_der(&der).unwrap())
        .build()
        .unwrap();
    let read = |cfg: &Config, account: &Account| -> Result<Vec<Message>> {
        cfg.validate()?;
        let mut session = open_peer(cfg, &[local(ports.imap)], &connector)?;
        let rows = read_inbox(&mut session, account)?;
        let _ = session.logout();
        Ok(rows)
    };
    let send = |cfg: &Config, letter: Option<&lettre::Message>| {
        cfg.validate()?;
        let tls = TlsParameters::builder(cfg.smtp_host.clone())
            .set_min_tls_version(TlsVersion::Tlsv12)
            .add_root_certificate(Certificate::from_der(der.clone()).unwrap())
            .build()
            .unwrap();
        let port = if cfg.smtp_port == 465 {
            ports.smtp
        } else {
            ports.starttls
        };
        exchange_peer(cfg, &[local(port)], tls, letter)
    };
    let mut cfg = Config {
        email: "reader@example.test".into(),
        username: None,
        password: "invalid".into(),
        imap_host: "imap.example.test".into(),
        imap_port: 993,
        read_only: false,
        smtp_host: "smtp.example.test".into(),
        smtp_port: 465,
    };
    let account = Account::new(Provider::Imap, &cfg.email).unwrap();
    assert!(matches!(read(&cfg, &account), Err("mail-auth")));
    assert_eq!(send(&cfg, None), Err("mail-auth"));
    cfg.password = "fixture-for-loopback-only".into();
    cfg.imap_host = "other.example.test".into();
    assert!(matches!(read(&cfg, &account), Err("mail-tls")));
    cfg.imap_host = "imap.example.test".into();

    let mut bytes = [0u8; 16];
    getrandom::fill(&mut bytes).unwrap();
    let nonce = u128::from_ne_bytes(bytes);
    let service = keychain::service(&format!("dev.mellorin.mail-loopback.{nonce:x}"));
    assert!(keychain::accounts(&service).unwrap().is_empty());
    let fixture = Fixture {
        service: service.clone(),
        account: &account,
    };
    // No outgoing endpoint is required to connect, fetch and preserve
    // unread messages. Test the mode after a real Keychain round trip.
    cfg.read_only = true;
    cfg.smtp_host.clear();
    cfg.smtp_port = 0;
    cfg.validate().unwrap();
    let session = open_peer(&cfg, &[local(ports.imap)], &connector).unwrap();
    verify_session(&cfg, session, || panic!("unexpected SMTP check")).unwrap();
    keychain::set(&service, &account, &keychain::Login::Imap(cfg)).unwrap();
    let keychain::Login::Imap(saved) = keychain::get(&service, &account).unwrap() else {
        panic!("expected IMAP")
    };
    cfg = saved;
    assert!(cfg.read_only);
    assert_eq!(exchange(&cfg, None), Err("mail-read-only"));
    let first = read(&cfg, &account).unwrap();
    assert_eq!(first.len(), 1);
    assert!(first[0].unread);
    cfg.read_only = false;
    cfg.smtp_host = "smtp.example.test".into();
    for (number, port) in [465, 587].into_iter().enumerate() {
        cfg.smtp_port = port;
        send(&cfg, None).unwrap();
        keychain::set(&service, &account, &keychain::Login::Imap(cfg)).unwrap();
        let recovered = keychain::accounts(&service).unwrap();
        assert_eq!(recovered.len(), 1);
        assert_eq!(recovered[0].id, account.id);
        let keychain::Login::Imap(saved) = keychain::get(&service, &recovered[0]).unwrap() else {
            panic!("expected IMAP")
        };
        cfg = saved;
        assert_eq!(cfg.smtp_port, port);
        let before = read(&cfg, &recovered[0]).unwrap();
        assert_eq!(before.len(), 1 + number);
        let source = before.last().unwrap();
        assert_eq!(source.subject, "Тест");
        assert!(source.body.contains("my draft"));
        assert!(source.unread);
        let outgoing = Outgoing {
            account_id: account.id.clone(),
            from: account.email.clone(),
            to: source.reply_to.clone().unwrap(),
            subject: "Re: Тест".into(),
            body: format!("Проверка {port}\n.\nКонец"),
            in_reply_to: source.message_id.clone(),
            thread_id: None,
        };
        let letter = message::compose(&account, &outgoing).unwrap();
        send(&cfg, Some(&letter)).unwrap();
        let after = read(&cfg, &account).unwrap();
        assert_eq!(after.len(), before.len() + 1);
        assert!(after.iter().all(|m| m.unread));
        let reply = &after[0];
        assert_eq!(reply.from, account.email);
        assert_eq!(reply.subject, outgoing.subject);
        assert_eq!(reply.body.replace("\r\n", "\n").trim(), outgoing.body);
        assert_eq!(reply.thread_id.as_deref(), Some("<local@example.test>"));
    }
    drop(fixture);
    assert!(keychain::accounts(&service).unwrap().is_empty());
    assert!(matches!(
        keychain::get(&service, &account),
        Err("mail-account")
    ));
    drop(server.stdin.take());
    assert!(server.wait().unwrap().success());
}
