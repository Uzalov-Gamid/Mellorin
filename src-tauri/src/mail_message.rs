//! Decode MIME bodies without requesting remote content or following links.
use super::{Account, InlineImage, Message, Outgoing, Result};
use lettre::{
    message::{header::ContentType, Mailbox},
    Address,
};
use mail_parser::{MessageParser, MessagePart, PartKind};

const BODY_LIMIT: usize = 250_000;
const HTML_LIMIT: usize = 512 * 1024;
const INLINE_BYTES: usize = 768 * 1024;
const INLINE_COUNT: usize = 32;

// Never cut a document mid-tag. Sanitization is performed at the reader
// boundary, including when opening old cached or imported mail.
pub(super) fn html_body(value: &str) -> Option<String> {
    (value.len() <= HTML_LIMIT && !value.trim().is_empty()).then(|| value.replace('\0', ""))
}

fn attached(part: MessagePart<'_>) -> bool {
    std::iter::successors(Some(part), |p| p.parent())
        .any(|p| p.content_disposition().is_some_and(|d| d.is_attachment()))
}

pub(super) fn inline_images(mail: &mail_parser::Message<'_>) -> Vec<InlineImage> {
    let mut remaining = INLINE_BYTES;
    let mut images: Vec<InlineImage> = Vec::new();
    // Root parts exclude forwarded messages, whose IDs have a separate scope.
    for part in mail.root().parts() {
        if images.len() == INLINE_COUNT || remaining == 0 {
            break;
        }
        let Some(cid) = part.content_id().map(str::trim) else {
            continue;
        };
        if cid.is_empty()
            || cid.len() > 255
            || !cid
                .bytes()
                .all(|b| b.is_ascii_graphic() && !b"<>".contains(&b))
            || !part.is_inline()
            || attached(part)
            || !["gif", "png", "apng", "jpeg", "jpg", "webp"]
                .iter()
                .any(|subtype| part.is_content_type("image", subtype))
            || images.iter().any(|img| img.cid == cid)
            || part.decoded_len() > remaining
        {
            continue;
        }
        let (bytes, problems) = part.decoded_checked();
        if !problems.is_empty() || bytes.len() > remaining {
            continue;
        }
        // Validate the actual data independently of MIME labels. Keep the
        // original bytes, including all frames of animated images.
        if let Some(src) = crate::mail_image::data_url(&bytes) {
            remaining -= bytes.len();
            images.push(InlineImage {
                cid: cid.into(),
                src,
            });
        }
    }
    images
}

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
        // html_body() also lists plain text when no HTML exists. Pick only
        // an actual HTML body, never an HTML attachment or a clipped tail.
        let html = mail.html_body().find_map(|part| {
            if !matches!(part.kind(), PartKind::Html)
                || part.is_attachment()
                || attached(part)
                || (truncated && part.offset_end() as usize >= bytes.len())
                || part.decoded_len() > HTML_LIMIT
            {
                return None;
            }
            html_body(&part.text()?)
        });
        let inline_images = if html.is_some() {
            inline_images(&mail)
        } else {
            Vec::new()
        };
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
            html,
            inline_images,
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

    // Two 4×4 frames, alternating black and white.
    const GIF: &str = "R0lGODlhBAAEAIAAAAAAAP///yH/C05FVFNDQVBFMi4wAwEAAAAh+QQAMgAAACwAAAAABAAEAAACDQRBEARBEARBEARBEAUAIfkEADIAAAAsAAAAAAQABAAAAg0MwzAMwzAMwzAMwzAFADs=";

    fn incoming(raw: &str, clipped: bool) -> Message {
        Message::from_mime(&account(), "1".into(), raw.as_bytes(), true, 0, clipped).unwrap()
    }

    #[test]
    fn multipart_keeps_plain_alternative_and_original_animation() {
        let raw = format!(
            "From: Alex <alex@example.test>\r\nContent-Type: multipart/related; boundary=m\r\n\r\n\
             --m\r\nContent-Type: multipart/alternative; boundary=a\r\n\r\n\
             --a\r\nContent-Type: text/plain\r\n\r\nPlain preview\r\n\
             --a\r\nContent-Type: text/html; charset=utf-8\r\n\
             Content-Transfer-Encoding: quoted-printable\r\n\r\n\
             <p>=D0=AF</p><img src=3D\"cid:banner@test\">\r\n--a--\r\n\
             --m\r\nContent-Type: image/gif\r\nContent-ID: <banner@test>\r\n\
             Content-Transfer-Encoding: base64\r\n\r\n{GIF}\r\n--m--\r\n"
        );
        let row = serde_json::to_value(incoming(&raw, false)).unwrap();
        assert_eq!(row["body"], "Plain preview");
        assert_eq!(row["html"], "<p>Я</p><img src=\"cid:banner@test\">");
        assert_eq!(row["inlineImages"][0]["cid"], "banner@test");
        assert_eq!(
            row["inlineImages"][0]["src"],
            format!("data:image/gif;base64,{GIF}")
        );
    }

    #[test]
    fn only_inline_raster_parts_are_eligible_and_ids_are_unique() {
        let mut raw = String::from(
            "Content-Type: multipart/related; boundary=m\r\n\r\n\
             --m\r\nContent-Type: text/html\r\n\r\n<img src=\"cid:ok@test\">\r\n",
        );
        for (kind, id, disposition, bytes) in [
            ("gif", "ok", "inline", GIF),
            ("gif", "ok", "inline", GIF),
            ("gif", "other", "attachment", GIF),
            ("svg+xml", "vector", "inline", GIF),
            ("png", "fake", "inline", "PHN2Zy8+"),
        ] {
            raw.push_str(&format!(
                "--m\r\nContent-Type: image/{kind}\r\nContent-ID: <{id}@test>\r\n\
                 Content-Disposition: {disposition}\r\nContent-Transfer-Encoding: base64\r\n\r\n{bytes}\r\n"
            ));
        }
        raw.push_str("--m--\r\n");
        let row = incoming(&raw, false);
        assert_eq!(row.inline_images.len(), 1);
        assert_eq!(row.inline_images[0].cid, "ok@test");
    }

    #[test]
    fn plain_text_and_html_attachments_do_not_create_a_rich_body() {
        let raw = "Content-Type: multipart/mixed; boundary=m\r\n\r\n\
                   --m\r\nContent-Type: text/plain\r\n\r\n<p>Literal text</p>\r\n\
                   --m\r\nContent-Type: text/html\r\nContent-Disposition: attachment; filename=\"test.html\"\r\n\
                   \r\n<p>Attached</p>\r\n--m--\r\n";
        let row = serde_json::to_value(incoming(raw, false)).unwrap();
        assert_eq!(row["body"], "<p>Literal text</p>");
        assert!(row.get("html").is_none() && row.get("inlineImages").is_none());
    }

    #[test]
    fn incomplete_or_oversized_html_falls_back_to_bounded_text() {
        let raw = "Content-Type: text/html\r\n\r\n<p>Partial";
        let row = incoming(raw, true);
        assert!(row.html.is_none() && row.body.ends_with('…'));
        let large = format!("{raw}{}</p>", "x".repeat(HTML_LIMIT));
        let row = incoming(&large, false);
        assert!(row.html.is_none() && row.body.len() <= BODY_LIMIT);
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
        assert!(parsed.html.unwrap().contains("<b>team</b>"));
        assert!(parsed.inline_images.is_empty());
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
