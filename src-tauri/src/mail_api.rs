//! Fixed API origins and bounded plain-text imports. Never fetch remote images,
//! follow links from messages or replay an outgoing message.
use super::{Account, Message, Provider, Result, LIMIT};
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
const GRAPH: &str = "https://graph.microsoft.com/v1.0/me";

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

fn response(request: RequestBuilder, max: usize) -> Result<Value> {
    let reply = request.send().map_err(|e| {
        if e.is_timeout() {
            "mail-timeout"
        } else {
            "mail-network"
        }
    })?;
    match reply.status() {
        StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN => return Err("mail-auth"),
        StatusCode::TOO_MANY_REQUESTS => return Err("mail-network"),
        StatusCode::NOT_FOUND => return Err("mail-missing"),
        StatusCode::OK => (),
        _ => return Err("mail-network"),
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
    let id = field(item, "id");
    if !google_id(id) {
        return Err("mail-network");
    }
    let date = field(item, "internalDate").parse().unwrap_or_default();
    let unread = item["labelIds"]
        .as_array()
        .is_some_and(|flags| flags.iter().any(|f| f == "UNREAD"));
    let mut row = if let Some(raw) = item["raw"].as_str() {
        let bytes = URL_SAFE_NO_PAD
            .decode(raw)
            .or_else(|_| URL_SAFE.decode(raw))
            .map_err(|_| "mail-network")?;
        Message::from_mime(account, id.into(), &bytes, unread, date, false)?
    } else {
        // For large attachments, ask for a snippet and the original envelope
        // instead of downloading the whole message into the application.
        let mut bytes = String::new();
        for h in item["payload"]["headers"]
            .as_array()
            .ok_or("mail-network")?
        {
            let name = field(h, "name").to_lowercase();
            if matches!(
                name.as_str(),
                "from" | "reply-to" | "subject" | "message-id" | "date"
            ) {
                bytes.push_str(&format!(
                    "{name}: {}\r\n",
                    field(h, "value").replace(['\r', '\n'], " ")
                ));
            }
        }
        bytes.push_str("Content-Type: text/plain; charset=utf-8\r\n\r\n");
        bytes.push_str(field(item, "snippet"));
        Message::from_mime(account, id.into(), bytes.as_bytes(), unread, date, true)?
    };
    row.thread_id = item["threadId"]
        .as_str()
        .filter(|t| google_id(t))
        .map(str::to_owned);
    Ok(row)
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
        let get = |format: &str, limit| {
            response(
                http.get(format!("{GMAIL}/messages/{id}?format={format}"))
                    .bearer_auth(access),
                limit,
            )
        };
        let data = match get("raw", 2 * 1024 * 1024) {
            Err("mail-limit") => get(
                "full&fields=id,threadId,labelIds,internalDate,snippet,payload(headers)",
                512 * 1024,
            ),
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
    let plain = field(&item["body"], "contentType").eq_ignore_ascii_case("text");
    let body = if plain {
        field(&item["body"], "content")
    } else {
        field(item, "bodyPreview")
    };
    let date = OffsetDateTime::parse(field(item, "receivedDateTime"), &Rfc3339)
        .map_or(0, |t| (t.unix_timestamp_nanos() / 1_000_000) as i64);
    Ok(Message {
        id: id.into(),
        account_id: account.id.clone(),
        from: field(sender, "address").into(),
        from_name: field(sender, "name").into(),
        subject: field(item, "subject").into(),
        body: body.into(),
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
    .sanitized(!plain))
}

fn graph_inbox(http: &Client, account: &Account, access: &str) -> Result<Vec<Message>> {
    let url=format!(
        "{GRAPH}/mailFolders/inbox/messages?$top={LIMIT}&$orderby=receivedDateTime%20desc\
         &$select=id,conversationId,from,replyTo,subject,bodyPreview,internetMessageId,receivedDateTime,isRead"
    );
    let get = |extra: &str| {
        response(
            http.get(format!("{url}{extra}"))
                .header("Prefer", r#"outlook.body-content-type="text""#)
                .bearer_auth(access),
            8 * 1024 * 1024,
        )
    };
    let list = match get(",body") {
        Err("mail-limit") => get("")?,
        result => result?,
    };
    list["value"]
        .as_array()
        .ok_or("mail-network")?
        .iter()
        .take(LIMIT)
        .map(|item| graph_row(account, item))
        .collect()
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
        StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN => Err("mail-auth"),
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
        data["raw"] = Value::Null;
        data["payload"] = json!({"headers":[{"name":"From","value":"Alex <alex@example.test>"},{"name":"Subject","value":"hello\r\nReply-To: other@example.test"}]});
        data["snippet"] = json!("Preview");
        let preview = gmail_row(&me, &data).unwrap();
        assert_eq!(row.thread_id, preview.thread_id);
        assert_eq!(preview.reply_to, None);
        assert_eq!(preview.from, "alex@example.test");
        assert_eq!(preview.body, "Preview…");
        assert!(!google_id("../profile?"));
    }

    #[test]
    fn graph_reads_only_plain_text_and_correct_reply_address() {
        let me = Account::new(Provider::Microsoft, "me@example.test").unwrap();
        let mut data = json!({"id":"x","conversationId":"z","receivedDateTime":"2026-03-10T12:15:40Z",
            "from":{"emailAddress":{"name":"Jane","address":"jane@example.test"}},
            "replyTo":[{"emailAddress":{"address":"team@example.test"}}],"isRead":false,
            "body":{"contentType":"html","content":"<img src=\"https://example.test/track\">"},"bodyPreview":"Test"});
        let row = graph_row(&me, &data).unwrap();
        assert_eq!(row.body, "Test…");
        assert!(row.unread && row.date > 0);
        assert_eq!(row.reply_to.as_deref(), Some("team@example.test"));
        data["body"] = json!({"contentType":"text","content":"Test full text"});
        assert_eq!(graph_row(&me, &data).unwrap().body, "Test full text");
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
