//! Plain text only. Remote content is never requested or rendered here.
use super::{Account, Message, Outgoing, Result};
use lettre::{
    message::{header::ContentType, Mailbox},
    Address,
};
use mail_parser::MessageParser;

const BODY_LIMIT: usize = 250_000;

fn invisible(c: char) -> bool {
    c.is_control()
        || matches!(c, '\u{061c}' | '\u{200b}'..='\u{200f}' | '\u{2028}'..='\u{202e}' | '\u{2066}'..='\u{2069}' | '\u{feff}')
}

pub(super) fn address(s: &str) -> Result<Address> {
    if s.len() > 254
        || s.chars()
            .any(|c| invisible(c) || c.is_whitespace() || "<>,;".contains(c))
    {
        return Err("mail-invalid");
    }
    s.parse().map_err(|_| "mail-invalid")
}

fn header(s: &str, limit: usize) -> String {
    s.chars().filter(|c| !invisible(*c)).take(limit).collect()
}

// The message ID is data, never an arbitrary header supplied by a message.
fn reference(value: &str) -> Option<String> {
    let v = value
        .strip_prefix('<')
        .and_then(|v| v.strip_suffix('>'))
        .unwrap_or(value);
    if v.is_empty()
        || v.len() > 760
        || !v.contains('@')
        || !v
            .bytes()
            .all(|b| b.is_ascii_graphic() && !b"<>".contains(&b))
    {
        return None;
    }
    Some(format!("<{v}>"))
}

impl Message {
    pub(super) fn from_mime(
        account: &Account,
        id: String,
        bytes: &[u8],
        unread: bool,
        received: i64,
        truncated: bool,
    ) -> Result<Self> {
        let mail = MessageParser::default()
            .parse(bytes)
            .ok_or("mail-invalid")?;
        let from = mail.from().and_then(|addr| addr.first());
        let reply = mail.reply_to().and_then(|addr| addr.first());
        let message_id = mail.message_id().and_then(reference);
        let thread_id = mail
            .references()
            .and_then(|ids| ids.first())
            .or_else(|| mail.in_reply_to().and_then(|ids| ids.first()))
            .and_then(reference)
            .or_else(|| message_id.clone());
        let row = Self {
            id,
            account_id: account.id.clone(),
            from: from
                .as_ref()
                .and_then(|m| m.address())
                .unwrap_or_default()
                .into(),
            from_name: from.and_then(|m| m.name()).unwrap_or_default().into(),
            subject: mail.subject().unwrap_or_default().into(),
            body: mail.body_text(0).unwrap_or_default().into_owned(),
            date: if received > 0 {
                received
            } else {
                mail.date().map_or(0, |t| t.to_timestamp() * 1000)
            },
            unread,
            message_id,
            thread_id,
            reply_to: reply.and_then(|m| m.address()).map(str::to_owned),
        };
        Ok(row.sanitized(truncated))
    }

    pub(super) fn sanitized(mut self, truncated: bool) -> Self {
        self.from_name = header(&self.from_name, 256);
        self.subject = header(&self.subject, 1000);
        if address(&self.from).is_err() {
            self.from.clear()
        }
        self.reply_to = self.reply_to.filter(|v| address(v).is_ok());
        self.message_id = self.message_id.as_deref().and_then(reference);
        self.body.retain(|c| c != '\0');
        if self.body.len() > BODY_LIMIT || truncated {
            self.body
                .truncate(self.body.floor_char_boundary(BODY_LIMIT.saturating_sub(3)));
            self.body.push('…');
        }
        self
    }
}

pub(super) fn compose(account: &Account, outgoing: &Outgoing) -> Result<lettre::Message> {
    account.require_id(Some(&outgoing.account_id))?;
    if account.email != outgoing.from {
        return Err("mail-account");
    }
    if outgoing.subject.len() > 4096
        || outgoing.subject.chars().any(invisible)
        || outgoing.body.len() > 1_048_576
        || outgoing.body.trim().is_empty()
        || outgoing.body.contains('\0')
    {
        return Err("mail-invalid");
    }
    let mut builder = lettre::Message::builder()
        .from(Mailbox::new(None, address(&account.email)?))
        .to(Mailbox::new(None, address(&outgoing.to)?))
        .subject(&outgoing.subject)
        .message_id(None)
        .header(ContentType::TEXT_PLAIN);
    if let Some(value) = &outgoing.in_reply_to {
        let id = reference(value).ok_or("mail-invalid")?;
        builder = builder.in_reply_to(id.clone()).references(id);
    }
    builder
        .body(outgoing.body.clone())
        .map_err(|_| "mail-invalid")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mail::Provider;

    fn account() -> Account {
        Account::new(Provider::Imap, "me@example.test").unwrap()
    }

    #[test]
    fn converts_mime_and_ignores_tracking_pixels() {
        let raw=b"From: Alex <alex@example.test>\r\nReply-To: Team <team@example.test>\r\nSubject: =?utf-8?B?0KLQtdGB0YI=?=\r\nMessage-ID: <b@example.test>\r\nReferences: <a@example.test>\r\nDate: Fri, 21 Nov 1997 09:55:06 -0600\r\nContent-Type: text/html; charset=utf-8\r\n\r\n<p>Hello <b>team</b></p><img src=\"https://example.test/track\" />";
        let parsed = Message::from_mime(&account(), "1".into(), raw, true, 0, false).unwrap();
        assert_eq!(parsed.subject, "Тест");
        assert_eq!(parsed.from_name, "Alex");
        assert_eq!(parsed.reply_to.as_deref(), Some("team@example.test"));
        assert_eq!(parsed.thread_id.as_deref(), Some("<a@example.test>"));
        assert_eq!(parsed.message_id.as_deref(), Some("<b@example.test>"));
        assert!(parsed.date > 0);
        assert!(parsed.body.contains("team") && !parsed.body.contains("track"));
    }

    #[test]
    fn outgoing_is_single_recipient_utf8_and_rejects_header_injection() {
        let me = account();
        let mut m = Outgoing {
            account_id: me.id.clone(),
            from: me.email.clone(),
            to: "alex@example.test".into(),
            subject: "Re: тест".into(),
            body: "Ответ\n.\nЕщё строка".into(),
            in_reply_to: Some("<msg@example.test>".into()),
            thread_id: None,
        };
        let mime = compose(&me, &m).unwrap();
        assert_eq!(mime.envelope().to().len(), 1);
        let bytes = mime.formatted();
        let parsed = MessageParser::default().parse(&bytes).unwrap();
        assert_eq!(
            parsed.from().unwrap().first().unwrap().address(),
            Some(me.email.as_str())
        );
        assert_eq!(parsed.subject(), Some("Re: тест"));
        assert_eq!(
            parsed.in_reply_to().unwrap().first(),
            Some("msg@example.test")
        );
        assert!(parsed.body_text(0).unwrap().contains("Ещё строка"));
        m.subject = "Hi\r\nBcc: extra@example.test".into();
        assert!(compose(&me, &m).is_err());
        m.subject = "Re: subject".into();
        m.in_reply_to = Some("msg@example.test>\r\nCc: extra@example.test".into());
        assert!(compose(&me, &m).is_err());
        m.in_reply_to = None;
        m.to = "one@example.test,two@example.test".into();
        assert!(compose(&me, &m).is_err());
        m.to = "one@example.test".into();
        m.from = "other@example.test".into();
        assert!(matches!(compose(&me, &m), Err("mail-account")));
        m.from = me.email.clone();
        m.account_id = "other".into();
        assert!(compose(&me, &m).is_err());
    }
}
