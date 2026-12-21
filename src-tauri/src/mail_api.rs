//! Fixed API origins and bounded message imports. Never fetch remote images,
//! follow links from messages or replay an outgoing message.
use super::{message, Account, Message, Provider, Result, LIMIT};
use base64::{
    engine::general_purpose::{STANDARD, URL_SAFE, URL_SAFE_NO_PAD},
    Engine,
};
use reqwest::{
    blocking::{Client, RequestBuilder},
    header::CONTENT_TYPE,
    StatusCode,
};
use serde_json::{json, Value};
use std::{
    io::Read,
    time::{Duration, Instant},
};
use time::{format_description::well_known::Rfc3339, OffsetDateTime};

const GMAIL: &str = "https://gmail.googleapis.com/gmail/v1/users/me";
const GMAIL_BATCH: &str = "https://gmail.googleapis.com/batch";
// The quota depends on format, not on how small the field mask is.
const GMAIL_PREVIEW: &str = "format=metadata&metadataHeaders=From&metadataHeaders=To\
    &metadataHeaders=Reply-To&metadataHeaders=Subject&metadataHeaders=Message-ID&metadataHeaders=Date\
    &fields=id,threadId,labelIds,internalDate,snippet,payload(headers)&prettyPrint=false";
const GRAPH: &str = "https://graph.microsoft.com/v1.0/me";

#[path = "mail_api_history.rs"]
mod history;
pub(super) use history::{detail, page};

pub(super) fn http() -> Result<Client> {
    Client::builder()
        .https_only(true)
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .retry(reqwest::retry::never())
        .connect_timeout(Duration::from_secs(8))
        .timeout(Duration::from_secs(18))
        .build()
        .map_err(|_| "mail-network")
}

// Gmail may report quota exhaustion as a 403, including inside a successful
// multipart response. Never surface the provider's error body or page token.
fn api_error(status: StatusCode, body: &[u8], url: Option<&reqwest::Url>) -> &'static str {
    match status {
        StatusCode::TOO_MANY_REQUESTS => "mail-rate",
        StatusCode::UNAUTHORIZED => "mail-auth",
        StatusCode::FORBIDDEN => {
            let reason =
                String::from_utf8_lossy(&body[..body.len().min(65536)]).to_ascii_lowercase();
            if [
                "ratelimitexceeded",
                "rate_limit_exceeded",
                "resource_exhausted",
                "rate limit exceeded",
                "quotaexceeded",
                "dailylimitexceeded",
            ]
            .iter()
            .any(|marker| reason.contains(*marker))
            {
                "mail-rate"
            } else {
                "mail-auth"
            }
        }
        StatusCode::BAD_REQUEST
        | StatusCode::NOT_FOUND
        | StatusCode::GONE
        | StatusCode::UNPROCESSABLE_ENTITY
            if url.is_some_and(|url| {
                url.query_pairs()
                    .any(|(key, _)| matches!(key.as_ref(), "pageToken" | "$skip" | "$skiptoken"))
            }) =>
        {
            "mail-invalid"
        }
        StatusCode::NOT_FOUND => "mail-missing",
        StatusCode::BAD_REQUEST
        | StatusCode::METHOD_NOT_ALLOWED
        | StatusCode::UNSUPPORTED_MEDIA_TYPE
            if url.is_some_and(|url| url.as_str() == GMAIL_BATCH) =>
        {
            "mail-batch"
        }
        _ => "mail-network",
    }
}

fn response_error(mut reply: reqwest::blocking::Response) -> &'static str {
    let mut body = Vec::new();
    if reply.status() == StatusCode::FORBIDDEN
        && reply.by_ref().take(65536).read_to_end(&mut body).is_err()
    {
        return "mail-network";
    }
    api_error(reply.status(), &body, Some(reply.url()))
}

fn response_bytes(request: RequestBuilder, max: usize) -> Result<Vec<u8>> {
    let reply = request.send().map_err(|e| {
        if e.is_timeout() {
            "mail-timeout"
        } else {
            "mail-network"
        }
    })?;
    if reply.status() != StatusCode::OK {
        return Err(response_error(reply));
    }
    if reply.content_length().is_some_and(|n| n > max as u64) {
        return Err("mail-limit");
    }
    let mut bytes = Vec::new();
    reply
        .take(max as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "mail-network")?;
    if bytes.len() > max {
        return Err("mail-limit");
    }
    Ok(bytes)
}

fn response(request: RequestBuilder, max: usize) -> Result<Value> {
    let bytes = response_bytes(request, max)?;
    serde_json::from_slice(&bytes).map_err(|_| "mail-network")
}

fn field<'a>(object: &'a Value, key: &str) -> &'a str {
    object[key].as_str().unwrap_or_default()
}

pub(super) fn profile(http: &Client, provider: Provider, access: &str) -> Result<Account> {
    let url = match provider {
        Provider::Google => format!("{GMAIL}/profile"),
        Provider::Microsoft => format!("{GRAPH}?$select=mail,userPrincipalName"),
        Provider::Imap => return Err("mail-config"),
    };
    let data = response(http.get(url).bearer_auth(access), 65536)?;
    let address = match provider {
        Provider::Google => field(&data, "emailAddress"),
        _ => data["mail"]
            .as_str()
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| field(&data, "userPrincipalName")),
    };
    Account::new(provider, address).map_err(|_| "mail-account")
}

fn google_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 256
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

fn gmail_row(account: &Account, item: &Value) -> Result<Message> {
    gmail_envelope(account, item).map(|(row, _)| row)
}

fn recipients<'a>(addresses: impl Iterator<Item = &'a str>) -> String {
    addresses
        .filter(|value| message::address(value).is_ok())
        .take(10)
        .collect::<Vec<_>>()
        .join(", ")
}

fn gmail_envelope(account: &Account, item: &Value) -> Result<(Message, String)> {
    let id = field(item, "id");
    if !google_id(id) {
        return Err("mail-network");
    }
    let date = field(item, "internalDate").parse().unwrap_or_default();
    let unread = item["labelIds"]
        .as_array()
        .is_some_and(|flags| flags.iter().any(|f| f == "UNREAD"));
    let raw = item["raw"].as_str();
    let bytes = if let Some(raw) = raw {
        URL_SAFE_NO_PAD
            .decode(raw)
            .or_else(|_| URL_SAFE.decode(raw))
            .map_err(|_| "mail-network")?
    } else {
        // For large attachments, ask for a snippet and the original envelope
        // instead of downloading the whole message into the application.
        let mut bytes = String::new();
        for h in item["payload"]["headers"].as_array().into_iter().flatten() {
            let name = field(h, "name").to_lowercase();
            if matches!(
                name.as_str(),
                "from" | "to" | "reply-to" | "subject" | "message-id" | "date"
            ) {
                bytes.push_str(&format!(
                    "{name}: {}\r\n",
                    field(h, "value").replace(['\r', '\n'], " ")
                ));
            }
        }
        bytes.push_str("Content-Type: text/plain; charset=utf-8\r\n\r\n");
        bytes.push_str(field(item, "snippet"));
        bytes.into_bytes()
    };
    let mut row = Message::from_mime(account, id.into(), &bytes, unread, date, raw.is_none())?;
    if raw.is_none() && field(item, "snippet").is_empty() {
        row.body.clear();
    }
    let to = mail_parser::MessageParser::default()
        .parse_headers(&bytes)
        .and_then(|mail| {
            mail.to()
                .map(|list| recipients(list.mailboxes().filter_map(|m| m.address())))
        })
        .unwrap_or_default();
    row.thread_id = item["threadId"]
        .as_str()
        .filter(|t| google_id(t))
        .map(str::to_owned);
    Ok((row, to))
}

fn gmail_inbox(http: &Client, account: &Account, access: &str) -> Result<Vec<Message>> {
    let start = Instant::now();
    let url = format!("{GMAIL}/messages?labelIds=INBOX&maxResults={LIMIT}");
    let list = response(http.get(url).bearer_auth(access), 65536)?;
    let mut messages = Vec::new();
    let Some(items) = list["messages"].as_array() else {
        return if list["resultSizeEstimate"] == 0 {
            Ok(messages)
        } else {
            Err("mail-network")
        };
    };
    for item in items.iter().take(LIMIT) {
        if start.elapsed() > Duration::from_secs(60) {
            return Err("mail-timeout");
        }
        let id = field(item, "id");
        if !google_id(id) {
            return Err("mail-network");
        }
        let get = |query: &str, limit| {
            response(
                http.get(format!("{GMAIL}/messages/{id}?{query}"))
                    .bearer_auth(access),
                limit,
            )
        };
        let data = match get("format=raw", 2 * 1024 * 1024) {
            Err("mail-limit") => get(GMAIL_PREVIEW, 512 * 1024),
            result => result,
        };
        // A message may disappear between list and get.
        if matches!(data, Err("mail-missing")) {
            continue;
        }
        messages.push(gmail_row(account, &data?)?);
    }
    Ok(messages)
}

fn graph_row(account: &Account, item: &Value) -> Result<Message> {
    let id = field(item, "id");
    if id.is_empty() {
        return Err("mail-network");
    }
    let sender = &item["from"]["emailAddress"];
    let kind = field(&item["body"], "contentType");
    let content = field(&item["body"], "content");
    let html = if kind.eq_ignore_ascii_case("html") {
        message::html_body(content)
    } else {
        None
    };
    let (body, preview) = if kind.eq_ignore_ascii_case("text") {
        (content.to_owned(), false)
    } else if let Some(text) = html
        .as_deref()
        .map(mail_parser::html_to_text)
        .filter(|text| !text.trim().is_empty())
    {
        (text, false)
    } else {
        (field(item, "bodyPreview").to_owned(), true)
    };
    let date = OffsetDateTime::parse(field(item, "receivedDateTime"), &Rfc3339)
        .map_or(0, |t| (t.unix_timestamp_nanos() / 1_000_000) as i64);
    Ok(Message {
        id: id.into(),
        account_id: account.id.clone(),
        from: field(sender, "address").into(),
        from_name: field(sender, "name").into(),
        subject: field(item, "subject").into(),
        body,
        html,
        inline_images: Vec::new(),
        date,
        unread: item["isRead"] == false,
        message_id: item["internetMessageId"].as_str().map(str::to_owned),
        thread_id: item["conversationId"]
            .as_str()
            .filter(|t| !t.is_empty())
            .map(str::to_owned),
        reply_to: item["replyTo"][0]["emailAddress"]["address"]
            .as_str()
            .map(str::to_owned),
    }
    .sanitized(preview))
}

// Keep the opaque Graph ID in one path segment, including any '/' or '+'.
fn graph_message_url(id: &str) -> Option<reqwest::Url> {
    if matches!(id, "" | "." | "..") || id.len() > 2048 || id.chars().any(char::is_control) {
        return None;
    }
    let mut url = reqwest::Url::parse(GRAPH).ok()?;
    url.path_segments_mut().ok()?.extend(["messages", id]);
    Some(url)
}

fn graph_mime_url(id: &str) -> Option<reqwest::Url> {
    let mut url = graph_message_url(id)?;
    url.path_segments_mut().ok()?.push("$value");
    Some(url)
}

// The Graph JSON body can reference embedded resources by CID. Only
// request the original MIME for those messages. A missing, oversized or
// unavailable resource must not prevent the rest of the inbox from loading.
fn graph_images(http: &Client, access: &str, rows: &mut [Message]) {
    let deadline = Instant::now() + Duration::from_secs(30);
    for row in rows {
        if Instant::now() >= deadline {
            break;
        }
        if !row
            .html
            .as_ref()
            .is_some_and(|html| html.to_ascii_lowercase().contains("cid:"))
        {
            continue;
        }
        let Some(url) = graph_mime_url(&row.id) else {
            continue;
        };
        let request = http.get(url).bearer_auth(access).timeout(
            deadline
                .saturating_duration_since(Instant::now())
                .min(Duration::from_secs(8)),
        );
        match response_bytes(request, 2 * 1024 * 1024) {
            Ok(bytes) => {
                if let Some(mail) = mail_parser::MessageParser::default().parse(&bytes) {
                    row.inline_images = message::inline_images(&mail);
                }
            }
            Err("mail-limit" | "mail-missing") => continue,
            Err(_) => break,
        }
    }
}

fn graph_inbox(http: &Client, account: &Account, access: &str) -> Result<Vec<Message>> {
    let url=format!(
        "{GRAPH}/mailFolders/inbox/messages?$top={LIMIT}&$orderby=receivedDateTime%20desc\
         &$select=id,conversationId,from,replyTo,subject,bodyPreview,internetMessageId,receivedDateTime,isRead"
    );
    let get = |extra: &str| {
        response(
            http.get(format!("{url}{extra}"))
                .header("Prefer", r#"outlook.body-content-type="html""#)
                .bearer_auth(access),
            8 * 1024 * 1024,
        )
    };
    let list = match get(",body") {
        Err("mail-limit") => get("")?,
        result => result?,
    };
    let mut rows = list["value"]
        .as_array()
        .ok_or("mail-network")?
        .iter()
        .take(LIMIT)
        .map(|item| graph_row(account, item))
        .collect::<Result<Vec<_>>>()?;
    graph_images(http, access, &mut rows);
    Ok(rows)
}

pub(super) fn inbox(http: &Client, account: &Account, access: &str) -> Result<Vec<Message>> {
    match account.provider {
        Provider::Microsoft => graph_inbox(http, account, access),
        Provider::Google => gmail_inbox(http, account, access),
        Provider::Imap => Err("mail-config"),
    }
}

fn submission(
    http: &Client,
    provider: Provider,
    access: &str,
    bytes: &[u8],
    thread: Option<&str>,
) -> Result<RequestBuilder> {
    let request = match provider {
        Provider::Google => {
            let mut item = json!({"raw":URL_SAFE_NO_PAD.encode(bytes)});
            if let Some(thread) = thread {
                if !google_id(thread) {
                    return Err("mail-invalid");
                }
                item["threadId"] = Value::String(thread.to_owned());
            }
            http.post(format!("{GMAIL}/messages/send"))
                .header(CONTENT_TYPE, "application/json")
                .body(item.to_string())
        }
        Provider::Microsoft => http
            .post(format!("{GRAPH}/sendMail"))
            .header(CONTENT_TYPE, "text/plain")
            .body(STANDARD.encode(bytes)),
        Provider::Imap => return Err("mail-config"),
    };
    Ok(request.bearer_auth(access))
}

pub(super) fn submit(
    http: &Client,
    provider: Provider,
    access: &str,
    letter: &lettre::Message,
    thread: Option<&str>,
) -> Result<()> {
    let reply = submission(http, provider, access, &letter.formatted(), thread)?
        .send()
        .map_err(|_| "mail-send")?;
    match reply.status() {
        StatusCode::OK | StatusCode::ACCEPTED => Ok(()),
        StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN | StatusCode::TOO_MANY_REQUESTS => {
            Err(response_error(reply))
        }
        _ => Err("mail-send"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn gmail_raw_and_large_message_snippet_keep_the_same_thread() {
        let me = Account::new(Provider::Google, "me@example.test").unwrap();
        let raw=b"From: Alex <alex@example.test>\r\nSubject: sample\r\nMessage-ID: <b@example.test>\r\n\r\nOnly a test";
        let mut data = json!({"id":"abc","threadId":"xyz","internalDate":"504240234000","labelIds":["UNREAD"],"raw":URL_SAFE_NO_PAD.encode(raw)});
        let row = gmail_row(&me, &data).unwrap();
        assert_eq!(row.message_id.as_deref(), Some("<b@example.test>"));
        assert!(row.unread);
        assert_eq!(row.date, 504240234000);
        assert_eq!(row.body, "Only a test");
        assert!(row.html.is_none());
        let rich = "From: Alex <alex@example.test>\r\nContent-Type: text/html; charset=utf-8\r\n\r\n<p>Совет <b>по учёбе</b></p>";
        data["raw"] = json!(URL_SAFE_NO_PAD.encode(rich));
        let row = gmail_row(&me, &data).unwrap();
        assert_eq!(row.html.as_deref(), Some("<p>Совет <b>по учёбе</b></p>"));
        assert!(row.body.contains("по учёбе") && !row.body.contains("<b>"));
        data["raw"] = Value::Null;
        data["payload"] = json!({"headers":[{"name":"From","value":"Alex <alex@example.test>"},{"name":"Subject","value":"hello\r\nReply-To: other@example.test"}]});
        data["snippet"] = json!("Preview");
        let preview = gmail_row(&me, &data).unwrap();
        assert_eq!(row.thread_id, preview.thread_id);
        assert_eq!(preview.reply_to, None);
        assert_eq!(preview.from, "alex@example.test");
        assert_eq!(preview.body, "Preview…");
        assert!(preview.html.is_none());
        assert!(!google_id("../profile?"));
    }

    #[test]
    fn graph_keeps_html_separate_from_plain_text_and_correct_reply_address() {
        let me = Account::new(Provider::Microsoft, "me@example.test").unwrap();
        let mut data = json!({"id":"x","conversationId":"z","receivedDateTime":"2026-03-10T12:15:40Z",
            "from":{"emailAddress":{"name":"Jane","address":"jane@example.test"}},
            "replyTo":[{"emailAddress":{"address":"team@example.test"}}],"isRead":false,
            "body":{"contentType":"html","content":"<img src=\"https://example.test/track\">"},"bodyPreview":"Test"});
        let row = graph_row(&me, &data).unwrap();
        assert_eq!(row.body, "Test…");
        assert!(row.unread && row.date > 0);
        assert_eq!(row.reply_to.as_deref(), Some("team@example.test"));
        data["body"] = json!({"contentType":"html","content":"<p>Full <b>text</b></p>"});
        let row = graph_row(&me, &data).unwrap();
        assert_eq!(row.html.as_deref(), Some("<p>Full <b>text</b></p>"));
        assert_eq!(row.body.trim(), "Full text");
        data["body"] = json!({"contentType":"text","content":"Test full text"});
        let row = graph_row(&me, &data).unwrap();
        assert!(row.html.is_none());
        assert_eq!(row.body, "Test full text");
    }

    #[test]
    fn graph_mime_request_keeps_the_message_id_in_one_path_segment() {
        let url = graph_mime_url("a/b+c=?x=1#h").unwrap();
        assert_eq!(
            url.as_str(),
            format!("{GRAPH}/messages/a%2Fb+c=%3Fx=1%23h/$value")
        );
        assert!(graph_mime_url("..").is_none());
        assert!(graph_mime_url("bad\nid").is_none());
    }

    #[test]
    fn builds_outgoing_mime_requests_locally_without_transmission() {
        let http = http().unwrap();
        let fixture = b"Subject: Test\r\n\r\nHello";
        let request = submission(&http, Provider::Google, "synthetic", fixture, Some("t123"))
            .unwrap()
            .build()
            .unwrap();
        assert_eq!(
            request.url().as_str(),
            "https://gmail.googleapis.com/gmail/v1/users/me/messages/send"
        );
        let data: Value =
            serde_json::from_slice(request.body().unwrap().as_bytes().unwrap()).unwrap();
        assert_eq!(data["threadId"], "t123");
        assert_eq!(
            URL_SAFE_NO_PAD
                .decode(data["raw"].as_str().unwrap())
                .unwrap(),
            fixture
        );
        assert!(submission(
            &http,
            Provider::Google,
            "synthetic",
            fixture,
            Some("bad/../")
        )
        .is_err());
        let graph = submission(&http, Provider::Microsoft, "synthetic", fixture, None)
            .unwrap()
            .build()
            .unwrap();
        assert_eq!(
            graph.url().as_str(),
            "https://graph.microsoft.com/v1.0/me/sendMail"
        );
        assert_eq!(graph.headers()[CONTENT_TYPE], "text/plain");
        assert_eq!(
            STANDARD
                .decode(graph.body().unwrap().as_bytes().unwrap())
                .unwrap(),
            fixture
        );
    }
}
