//! Folder history. A page only loads envelopes, a detail request loads one body.
use super::super::{Folder, History, Item};
use super::*;

const GMAIL_PAGE_SIZE: usize = 20;
const GMAIL_BATCH_SIZE: usize = 10;
const GRAPH_PAGE_SIZE: usize = 50;
const GRAPH_PREVIEW: &str =
    "id,conversationId,from,toRecipients,replyTo,subject,bodyPreview,internetMessageId,receivedDateTime,isRead,isDraft,flag,parentFolderId";

pub(in super::super) fn page(
    http: &Client,
    account: &Account,
    access: &str,
    folder: Folder,
    cursor: Option<&str>,
) -> Result<History> {
    match account.provider {
        Provider::Google => gmail_page(http, account, access, folder, cursor),
        Provider::Microsoft => graph_page(http, account, access, folder, cursor),
        Provider::Imap => Err("mail-folder"),
    }
}

pub(in super::super) fn detail(
    http: &Client,
    account: &Account,
    access: &str,
    folder: Folder,
    id: &str,
) -> Result<Item> {
    match account.provider {
        Provider::Google => gmail_detail(http, account, access, id),
        Provider::Microsoft => graph_detail(http, account, access, folder, id),
        Provider::Imap => Err("mail-folder"),
    }
}

fn gmail_list_url(folder: Folder, cursor: Option<&str>) -> reqwest::Url {
    let mut url = reqwest::Url::parse(&format!("{GMAIL}/messages")).unwrap();
    {
        let mut query = url.query_pairs_mut();
        query.append_pair("maxResults", &GMAIL_PAGE_SIZE.to_string());
        match folder {
            Folder::Inbox => query.append_pair("labelIds", "INBOX"),
            Folder::Sent => query.append_pair("labelIds", "SENT"),
            Folder::Drafts => query.append_pair("labelIds", "DRAFT"),
            Folder::Spam => query.append_pair("labelIds", "SPAM"),
            Folder::Trash => query.append_pair("labelIds", "TRASH"),
            Folder::Starred => query.append_pair("labelIds", "STARRED"),
            Folder::Archive => query.append_pair("q", "in:archive"),
            Folder::All => &mut query,
        };
        if matches!(folder, Folder::Spam | Folder::Trash | Folder::All) {
            query.append_pair("includeSpamTrash", "true");
        }
        if let Some(cursor) = cursor {
            query.append_pair("pageToken", cursor);
        }
    }
    url
}

fn gmail_item(account: &Account, data: &Value, id: &str) -> Result<Item> {
    if field(data, "id") != id {
        return Err("mail-network");
    }
    let (message, to) = gmail_envelope(account, data)?;
    let has = |label: &str| {
        data["labelIds"]
            .as_array()
            .is_some_and(|labels| labels.iter().any(|v| v == label))
    };
    let folder = [
        ("TRASH", Folder::Trash),
        ("SPAM", Folder::Spam),
        ("DRAFT", Folder::Drafts),
        ("SENT", Folder::Sent),
        ("INBOX", Folder::Inbox),
    ]
    .into_iter()
    .find_map(|(label, folder)| has(label).then_some(folder))
    .unwrap_or(Folder::Archive);
    Ok(Item {
        message,
        to,
        starred: has("STARRED"),
        also_inbox: folder == Folder::Sent && has("INBOX"),
        folder,
        preview_only: !data["raw"].is_string(),
    })
}

fn gmail_batch_body(ids: &[&str]) -> Result<String> {
    let mut body = String::new();
    for id in ids {
        if !google_id(id) {
            return Err("mail-network");
        }
        body.push_str(&format!(
            "--mellorin_mail\r\nContent-Type: application/http\r\n\r\n\
             GET /gmail/v1/users/me/messages/{id}?{GMAIL_PREVIEW} HTTP/1.1\r\n\r\n"
        ));
    }
    body.push_str("--mellorin_mail--\r\n");
    Ok(body)
}

// Gmail returns parts in request order. Match every successful ID too, so
// malformed/truncated multipart data can never shift one row onto another.
fn gmail_batch_items(account: &Account, ids: &[&str], bytes: &[u8]) -> Result<Vec<Item>> {
    let raw = std::str::from_utf8(bytes)
        .map_err(|_| "mail-batch")?
        .trim_start();
    let (boundary, rest) = raw.split_once("\r\n").ok_or("mail-batch")?;
    if !boundary.starts_with("--") || !(3..=200).contains(&boundary.len()) {
        return Err("mail-batch");
    }
    let delimiter = format!("\r\n{boundary}");
    let mut parts = rest.split(&delimiter);
    let mut rows = Vec::with_capacity(ids.len());
    for id in ids {
        let part = parts.next().ok_or("mail-batch")?;
        let (_, http) = part.split_once("\r\n\r\n").ok_or("mail-batch")?;
        let (headers, body) = http.split_once("\r\n\r\n").unwrap_or((http, ""));
        let status = headers
            .lines()
            .next()
            .and_then(|line| line.split_whitespace().nth(1))
            .and_then(|s| StatusCode::from_bytes(s.as_bytes()).ok())
            .ok_or("mail-batch")?;
        match status {
            StatusCode::OK => {
                let item: Value = serde_json::from_str(body).map_err(|_| "mail-batch")?;
                rows.push(gmail_item(account, &item, id)?);
            }
            StatusCode::NOT_FOUND => continue, // removed after messages.list
            _ => return Err(api_error(status, body.as_bytes(), None)),
        }
    }
    if parts.next().map(str::trim) != Some("--") || parts.next().is_some() {
        return Err("mail-batch");
    }
    Ok(rows)
}

fn gmail_previews(
    http: &Client,
    account: &Account,
    access: &str,
    ids: &[&str],
) -> Result<Vec<Item>> {
    if ids.is_empty() {
        return Ok(Vec::new());
    }
    let request = http
        .post(GMAIL_BATCH)
        .bearer_auth(access)
        .header(CONTENT_TYPE, "multipart/mixed; boundary=mellorin_mail")
        .body(gmail_batch_body(ids)?);
    match response_bytes(request, 8 * 1024 * 1024)
        .and_then(|bytes| gmail_batch_items(account, ids, &bytes))
    {
        Err("mail-batch" | "mail-limit" | "mail-missing") => (),
        other => return other,
    }
    // Fall back only for an unsupported or oversized batch. Don't fan out
    // when the provider rejects credentials or throttles the account.
    let deadline = Instant::now() + Duration::from_secs(35);
    let mut rows = Vec::with_capacity(ids.len());
    for group in ids.chunks(5) {
        if Instant::now() >= deadline {
            return Err("mail-timeout");
        }
        std::thread::scope(|scope| -> Result<()> {
            let jobs = group
                .iter()
                .map(|id| {
                    scope.spawn(move || {
                        let request = http
                            .get(format!("{GMAIL}/messages/{id}?{GMAIL_PREVIEW}"))
                            .bearer_auth(access)
                            .timeout(
                                deadline
                                    .saturating_duration_since(Instant::now())
                                    .min(Duration::from_secs(10)),
                            );
                        gmail_item(account, &response(request, 512 * 1024)?, id)
                    })
                })
                .collect::<Vec<_>>();
            for job in jobs {
                match job.join().map_err(|_| "mail-network")? {
                    Err("mail-missing") => continue,
                    result => rows.push(result?),
                }
            }
            Ok(())
        })?;
    }
    Ok(rows)
}

fn gmail_page(
    http: &Client,
    account: &Account,
    access: &str,
    folder: Folder,
    cursor: Option<&str>,
) -> Result<History> {
    let request = http.get(gmail_list_url(folder, cursor)).bearer_auth(access);
    let data = response(request, 128 * 1024)?;
    let ids = match data["messages"].as_array() {
        Some(entries) if entries.len() <= GMAIL_PAGE_SIZE => {
            entries.iter().map(|v| field(v, "id")).collect::<Vec<_>>()
        }
        None if data["messages"].is_null() => Vec::new(),
        _ => return Err("mail-network"),
    };
    let next = data["nextPageToken"]
        .as_str()
        .filter(|v| !v.is_empty())
        .map(String::from);
    let mut items = Vec::with_capacity(ids.len());
    for batch in ids.chunks(GMAIL_BATCH_SIZE) {
        items.extend(gmail_previews(http, account, access, batch)?);
    }
    Ok(History {
        items,
        next,
        total: data["resultSizeEstimate"].as_u64(),
    })
}

fn part_header<'a>(part: &'a Value, name: &str) -> &'a str {
    part["headers"]
        .as_array()
        .into_iter()
        .flatten()
        .find(|h| field(h, "name").eq_ignore_ascii_case(name))
        .map_or("", |h| field(h, "value"))
}

fn body_part<'a>(part: &'a Value, kind: &str) -> Option<&'a Value> {
    let mime = field(part, "mimeType");
    if !field(part, "filename").is_empty()
        || part_header(part, "Content-Disposition")
            .trim_start()
            .to_ascii_lowercase()
            .starts_with("attachment")
    {
        return None;
    }
    if mime.eq_ignore_ascii_case(kind) {
        return Some(part);
    }
    // Never use text from nested forwarded messages as this message's body.
    if mime.to_ascii_lowercase().starts_with("multipart/") {
        return part["parts"]
            .as_array()?
            .iter()
            .find_map(|p| body_part(p, kind));
    }
    None
}

// Large attachments are usually separate resources in format=full. Resolve
// at most one plain and one HTML body part, never fetch a file attachment.
fn gmail_large_item(
    account: &Account,
    data: &Value,
    id: &str,
    fetch: impl Fn(&str) -> Result<Value>,
) -> Result<Item> {
    let mut row = gmail_item(account, data, id)?;
    let text = |kind: &str| -> Option<String> {
        let part = body_part(&data["payload"], kind)?;
        let body = &part["body"];
        if body["size"].as_u64().unwrap_or_default() > 512 * 1024 {
            return None;
        }
        let external;
        let encoded = if let Some(key) = body["attachmentId"].as_str() {
            if key.is_empty()
                || key.len() > 2048
                || !key
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
            {
                return None;
            }
            external = fetch(key).ok()?;
            field(&external, "data")
        } else {
            field(body, "data")
        };
        let bytes = URL_SAFE_NO_PAD
            .decode(encoded)
            .or_else(|_| URL_SAFE.decode(encoded))
            .ok()?;
        if bytes.is_empty() || bytes.len() > 512 * 1024 {
            return None;
        }
        // Gmail has decoded the transfer encoding, but the original text
        // charset can be non-UTF-8. Reuse the normal MIME decoder for it.
        let content_type = part_header(part, "Content-Type");
        let content_type = if content_type
            .split(';')
            .next()?
            .trim()
            .eq_ignore_ascii_case(kind)
        {
            content_type.replace(['\r', '\n'], " ")
        } else {
            format!("{kind}; charset=utf-8")
        };
        let mut mime = format!("Content-Type: {content_type}\r\n\r\n").into_bytes();
        mime.extend_from_slice(&bytes);
        let parsed = mail_parser::MessageParser::default().parse(&mime)?;
        let text = parsed.parts().next()?.text()?.into_owned();
        (!text.trim().is_empty()).then_some(text)
    };
    row.message.html = text("text/html").as_deref().and_then(message::html_body);
    if let Some(body) =
        text("text/plain").or_else(|| row.message.html.as_deref().map(mail_parser::html_to_text))
    {
        row.message.body = body;
        row.message = row.message.sanitized(false);
        row.preview_only = false;
    }
    Ok(row)
}

fn gmail_detail(http: &Client, account: &Account, access: &str, id: &str) -> Result<Item> {
    if !google_id(id) {
        return Err("mail-missing");
    }
    let get = |suffix: &str, limit| {
        response(
            http.get(format!("{GMAIL}/messages/{id}{suffix}"))
                .bearer_auth(access),
            limit,
        )
    };
    match get("?format=raw", 5 * 1024 * 1024) {
        Ok(data) => gmail_item(account, &data, id),
        Err("mail-limit") => match get("?format=full&prettyPrint=false", 5 * 1024 * 1024) {
            Ok(data) => gmail_large_item(account, &data, id, |key| {
                get(&format!("/attachments/{key}"), 768 * 1024)
            }),
            Err("mail-limit") => {
                gmail_item(account, &get(&format!("?{GMAIL_PREVIEW}"), 512 * 1024)?, id)
            }
            Err(error) => Err(error),
        },
        Err(error) => Err(error),
    }
}

const GRAPH_FOLDERS: [(Folder, &str); 6] = [
    (Folder::Inbox, "inbox"),
    (Folder::Sent, "sentitems"),
    (Folder::Drafts, "drafts"),
    (Folder::Archive, "archive"),
    (Folder::Trash, "deleteditems"),
    (Folder::Spam, "junkemail"),
];

fn graph_list_url(folder: Folder, cursor: Option<&str>) -> Result<reqwest::Url> {
    let collection = GRAPH_FOLDERS
        .iter()
        .find(|(f, _)| *f == folder)
        .map_or_else(
            || format!("{GRAPH}/messages"),
            |(_, name)| format!("{GRAPH}/mailFolders/{name}/messages"),
        );
    let mut url = reqwest::Url::parse(&collection).map_err(|_| "mail-folder")?;
    {
        let mut query = url.query_pairs_mut();
        query
            .append_pair("$top", &GRAPH_PAGE_SIZE.to_string())
            .append_pair("$select", GRAPH_PREVIEW)
            .append_pair("$count", "true");
        if folder == Folder::Starred {
            query.append_pair("$filter", "flag/flagStatus eq 'flagged'");
        } else {
            query.append_pair("$orderby", "receivedDateTime desc");
        }
        // Forward the provider's actual paging value unchanged. Never use
        // a URL, query expression or guessed row offset from the WebView.
        if let Some(cursor) = cursor {
            if let Some(skip) = cursor
                .strip_prefix("skip:")
                .filter(|s| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit()))
            {
                query.append_pair("$skip", skip);
            } else if let Some(token) = cursor.strip_prefix("token:").filter(|s| !s.is_empty()) {
                query.append_pair("$skiptoken", token);
            } else {
                return Err("mail-folder");
            }
        }
    }
    Ok(url)
}

fn graph_cursor(data: &Value) -> Result<Option<String>> {
    let Some(link) = data["@odata.nextLink"].as_str() else {
        return Ok(None);
    };
    let url = reqwest::Url::parse(link).map_err(|_| "mail-network")?;
    if url.scheme() != "https"
        || url.host_str() != Some("graph.microsoft.com")
        || url.port().is_some()
    {
        return Err("mail-network");
    }
    for (key, value) in url.query_pairs() {
        if value.is_empty() || value.len() > 8100 || value.chars().any(char::is_control) {
            continue;
        }
        match key.to_ascii_lowercase().as_str() {
            "$skip" if value.bytes().all(|b| b.is_ascii_digit()) => {
                return Ok(Some(format!("skip:{value}")))
            }
            "$skiptoken" => return Ok(Some(format!("token:{value}"))),
            _ => (),
        }
    }
    Err("mail-network")
}

// All and Starred span multiple folders. Resolve well-known IDs in one
// read-only Graph batch instead of matching localized names or senders.
fn graph_folders(http: &Client, access: &str, folder: Folder) -> Vec<(String, Folder)> {
    if !matches!(folder, Folder::All | Folder::Starred) {
        return Vec::new();
    }
    let requests = GRAPH_FOLDERS.map(|(_, name)| {
        json!({
            "id": name, "method": "GET", "url": format!("/me/mailFolders/{name}?$select=id")
        })
    });
    let request = http
        .post("https://graph.microsoft.com/v1.0/$batch")
        .bearer_auth(access)
        .timeout(Duration::from_secs(6))
        .json(&json!({"requests": requests}));
    let Ok(data) = response(request, 128 * 1024) else {
        return Vec::new();
    };
    data["responses"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|entry| entry["status"] == 200)
        .filter_map(|entry| {
            let id = entry["body"]["id"].as_str()?;
            let (folder, _) = GRAPH_FOLDERS
                .iter()
                .find(|(_, key)| *key == field(entry, "id"))?;
            Some((id.to_owned(), *folder))
        })
        .collect()
}

fn graph_item(
    account: &Account,
    data: &Value,
    folder: Folder,
    folders: &[(String, Folder)],
) -> Result<Item> {
    let message = graph_row(account, data)?;
    let to = recipients(
        data["toRecipients"]
            .as_array()
            .into_iter()
            .flatten()
            .map(|recipient| field(&recipient["emailAddress"], "address")),
    );
    let folder = folders
        .iter()
        .find(|(id, _)| id == field(data, "parentFolderId"))
        .map(|(_, folder)| *folder)
        .unwrap_or_else(|| match folder {
            Folder::All | Folder::Starred if data["isDraft"] == true => Folder::Drafts,
            Folder::All | Folder::Starred => Folder::All,
            other => other,
        });
    Ok(Item {
        also_inbox: false,
        message,
        to,
        starred: data["flag"]["flagStatus"] == "flagged",
        folder,
        preview_only: !data["body"]["content"].is_string(),
    })
}

fn graph_page(
    http: &Client,
    account: &Account,
    access: &str,
    folder: Folder,
    cursor: Option<&str>,
) -> Result<History> {
    let request = http
        .get(graph_list_url(folder, cursor)?)
        .bearer_auth(access);
    let list = response(request, 4 * 1024 * 1024).map_err(|error| {
        if error == "mail-missing" {
            "mail-folder"
        } else {
            error
        }
    })?;
    let entries = list["value"].as_array().ok_or("mail-network")?;
    if entries.len() > GRAPH_PAGE_SIZE {
        return Err("mail-network");
    }
    let folders = graph_folders(http, access, folder);
    let items = entries
        .iter()
        .map(|item| graph_item(account, item, folder, &folders))
        .collect::<Result<Vec<_>>>()?;
    Ok(History {
        items,
        next: graph_cursor(&list)?,
        total: list["@odata.count"].as_u64(),
    })
}

fn graph_detail(
    http: &Client,
    account: &Account,
    access: &str,
    folder: Folder,
    id: &str,
) -> Result<Item> {
    let url = graph_message_url(id).ok_or("mail-missing")?;
    let get = |fields: &str| {
        response(
            http.get(url.clone())
                .query(&[("$select", fields)])
                .header("Prefer", r#"outlook.body-content-type="html""#)
                .bearer_auth(access),
            4 * 1024 * 1024,
        )
    };
    let data = match get(&format!("{GRAPH_PREVIEW},body")) {
        Err("mail-limit") => get(GRAPH_PREVIEW)?,
        result => result?,
    };
    if field(&data, "id") != id {
        return Err("mail-missing");
    }
    let mut item = graph_item(account, &data, folder, &graph_folders(http, access, folder))?;
    graph_images(http, access, std::slice::from_mut(&mut item.message));
    Ok(item)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn gmail() -> Account {
        Account::new(Provider::Google, "me@example.test").unwrap()
    }

    fn envelope(id: &str) -> Value {
        json!({"id": id, "threadId": "thread1", "labelIds": ["SENT", "STARRED"],
        "internalDate": "1234567890000", "snippet": "Preview", "payload": {"headers": [
            {"name":"From","value":"Me <me@example.test>"},
            {"name":"To","value":"\"Doe, John\" <john@example.test>, library@example.test"},
            {"name":"Subject","value":"Hello"}
        ]}})
    }

    fn query(url: &reqwest::Url, name: &str) -> Option<String> {
        url.query_pairs()
            .find(|(k, _)| k == name)
            .map(|(_, v)| v.into_owned())
    }

    #[test]
    fn gmail_uses_system_labels_and_encodes_page_tokens() {
        let token = "n+/=&labelIds=INBOX";
        for (folder, label) in [
            (Folder::Sent, "SENT"),
            (Folder::Inbox, "INBOX"),
            (Folder::Drafts, "DRAFT"),
            (Folder::Starred, "STARRED"),
            (Folder::Spam, "SPAM"),
            (Folder::Trash, "TRASH"),
        ] {
            let url = gmail_list_url(folder, Some(token));
            assert_eq!(url.host_str(), Some("gmail.googleapis.com"));
            assert_eq!(query(&url, "labelIds").as_deref(), Some(label));
            assert_eq!(query(&url, "pageToken").as_deref(), Some(token));
            assert_eq!(
                query(&url, "includeSpamTrash").is_some(),
                matches!(folder, Folder::Spam | Folder::Trash)
            );
        }
        let all = gmail_list_url(Folder::All, None);
        assert!(query(&all, "labelIds").is_none());
        assert_eq!(query(&all, "maxResults").as_deref(), Some("20"));
        assert_eq!(
            query(&gmail_list_url(Folder::Archive, None), "q").as_deref(),
            Some("in:archive")
        );
    }

    #[test]
    fn response_errors_distinguish_expired_cursors_from_quota_and_authentication() {
        let page = gmail_list_url(Folder::Inbox, Some("stale"));
        let first = gmail_list_url(Folder::Inbox, None);
        assert_eq!(
            api_error(StatusCode::BAD_REQUEST, b"", Some(&page)),
            "mail-invalid"
        );
        assert_eq!(
            api_error(StatusCode::GONE, b"", Some(&page)),
            "mail-invalid"
        );
        assert_eq!(
            api_error(StatusCode::BAD_REQUEST, b"", Some(&first)),
            "mail-network"
        );
        assert_eq!(
            api_error(
                StatusCode::FORBIDDEN,
                br#"{"error":{"status":"RESOURCE_EXHAUSTED"}}"#,
                Some(&page)
            ),
            "mail-rate"
        );
        assert_eq!(
            api_error(StatusCode::TOO_MANY_REQUESTS, b"", Some(&page)),
            "mail-rate"
        );
        assert_eq!(
            api_error(StatusCode::UNAUTHORIZED, b"", Some(&page)),
            "mail-auth"
        );
        assert_eq!(
            api_error(StatusCode::BAD_GATEWAY, b"", Some(&page)),
            "mail-network"
        );
    }

    #[test]
    fn gmail_metadata_without_a_snippet_is_still_openable() {
        let mut data = envelope("abc");
        data["snippet"] = Value::Null;
        let item = gmail_item(&gmail(), &data, "abc").unwrap();
        assert!(item.preview_only && item.message.body.is_empty());
        assert_eq!(item.message.subject, "Hello");
        assert_eq!(item.message.date, 1234567890000);
    }

    #[test]
    fn gmail_batch_is_read_only_ordered_and_skips_removed_messages() {
        let body = gmail_batch_body(&["first", "gone", "last"]).unwrap();
        assert_eq!(body.matches("GET /gmail/v1/users/me/messages/").count(), 3);
        assert_eq!(body.matches("format=metadata&").count(), 3);
        assert!(body.contains("metadataHeaders=To") && body.contains("metadataHeaders=From"));
        assert!(
            !body.contains("Authorization")
                && !body.contains("raw")
                && !body.contains("format=full")
        );
        assert!(gmail_batch_body(&["id\r\nX: abc"]).is_err());
        assert!(gmail_batch_body(&["../users"]).is_err());
        let part = |status: u16, item: Value| {
            format!("--batch_x\r\nContent-Type: application/http\r\nContent-ID: <n>\r\n\r\nHTTP/1.1 {status} STATUS\r\nContent-Type: application/json\r\n\r\n{item}\r\n")
        };
        let mut own = envelope("self");
        own["labelIds"] = json!(["SENT", "INBOX"]);
        let incoming = gmail_item(&gmail(), &own, "self").unwrap();
        assert_eq!(incoming.folder, Folder::Sent);
        assert!(incoming.also_inbox);
        let mut last = envelope("last");
        last["labelIds"] = json!(["TRASH", "SENT", "UNREAD"]);
        let content = part(200, envelope("first"))
            + &part(404, json!({}))
            + &part(200, last)
            + "--batch_x--\r\n";
        let rows =
            gmail_batch_items(&gmail(), &["first", "gone", "last"], content.as_bytes()).unwrap();
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0].folder, Folder::Sent);
        assert!(rows[0].starred && rows[0].preview_only);
        assert_eq!(rows[0].to, "john@example.test, library@example.test");
        assert_eq!(rows[0].message.thread_id.as_deref(), Some("thread1"));
        assert_eq!(rows[0].message.date, 1234567890000);
        assert!(rows[1].message.unread);
        assert_eq!(rows[1].folder, Folder::Trash);
        assert!(gmail_batch_items(&gmail(), &["wrong"], content.as_bytes()).is_err());
        assert!(gmail_batch_items(
            &gmail(),
            &["first"],
            part(200, envelope("first")).as_bytes()
        )
        .is_err());
        let denied = part(401, json!({})) + "--batch_x--\r\n";
        assert!(matches!(
            gmail_batch_items(&gmail(), &["first"], denied.as_bytes()),
            Err("mail-auth")
        ));
        for (code, payload, expected) in [
            (
                403,
                json!({"error":{"errors":[{"reason":"userRateLimitExceeded"}]}}),
                "mail-rate",
            ),
            (
                403,
                json!({"error":{"errors":[{"reason":"rateLimitExceeded"}]}}),
                "mail-rate",
            ),
            (
                403,
                json!({"error":{"status":"RESOURCE_EXHAUSTED"}}),
                "mail-rate",
            ),
            (
                403,
                json!({"error":{"status":"PERMISSION_DENIED"}}),
                "mail-auth",
            ),
            (429, json!({}), "mail-rate"),
            (507, json!({}), "mail-network"),
        ] {
            let response = part(200, envelope("ok")) + &part(code, payload) + "--batch_x--\r\n";
            assert_eq!(
                gmail_batch_items(&gmail(), &["ok", "other"], response.as_bytes()).err(),
                Some(expected)
            );
        }
    }

    #[test]
    fn gmail_detail_keeps_thread_and_recipients_when_switching_to_mime() {
        let data = envelope("abc");
        let preview = gmail_item(&gmail(), &data, "abc").unwrap();
        let mut raw = data;
        raw["raw"] = json!(URL_SAFE_NO_PAD.encode("From: me@example.test\r\nTo: John <john@example.test>, library@example.test\r\nSubject: Hello\r\nContent-Type: text/html; charset=utf-8\r\n\r\n<b>Привет</b>"));
        let full = gmail_item(&gmail(), &raw, "abc").unwrap();
        assert_eq!(preview.message.id, full.message.id);
        assert_eq!(preview.message.thread_id, full.message.thread_id);
        assert_eq!(preview.to, full.to);
        assert!(preview.preview_only && !full.preview_only);
        assert_eq!(full.message.html.as_deref(), Some("<b>Привет</b>"));
    }

    #[test]
    fn gmail_large_message_only_loads_its_body() {
        let mut data = envelope("id");
        data["payload"]["mimeType"] = json!("multipart/mixed");
        data["payload"]["parts"] = json!([
        {"mimeType":"text/html","filename":"attachment.html","body":{"attachmentId":"file"}},
        {"mimeType":"text/plain","headers":[{"name":"Content-Disposition","value":"attachment"}],"body":{"attachmentId":"doc"}},
        {"mimeType":"message/rfc822","parts":[{"mimeType":"text/plain","body":{"attachmentId":"nested"}}]},
        {"mimeType":"multipart/alternative","parts":[
            {"mimeType":"text/plain","body":{"data":URL_SAFE_NO_PAD.encode("Plain body")}},
            {"mimeType":"text/html","body":{"attachmentId":"body_1","size":50}}
        ]}]);
        let row = gmail_large_item(&gmail(), &data, "id", |key| {
            assert_eq!(key, "body_1");
            Ok(json!({"data":URL_SAFE.encode("<p>Большое письмо</p>")}))
        })
        .unwrap();
        assert_eq!(row.message.html.as_deref(), Some("<p>Большое письмо</p>"));
        assert_eq!(row.message.body, "Plain body");
        assert!(!row.preview_only);
        data["payload"]["parts"] = json!([
            {"mimeType":"text/html","body":{"attachmentId":"../profile"}},
            {"mimeType":"text/plain","body":{"attachmentId":"too_big","size":90000000}}
        ]);
        let preview =
            gmail_large_item(&gmail(), &data, "id", |_| panic!("unexpected fetch")).unwrap();
        assert!(preview.preview_only);
    }

    #[test]
    fn graph_paging_never_uses_an_arbitrary_origin_or_path() {
        let next = json!({"@odata.nextLink":format!("{GRAPH}/mailFolders/sentitems/messages?$top=50&$skip=72")});
        let cursor = graph_cursor(&next).unwrap().unwrap();
        let url = graph_list_url(Folder::Sent, Some(&cursor)).unwrap();
        assert_eq!(url.host_str(), Some("graph.microsoft.com"));
        assert_eq!(url.path(), "/v1.0/me/mailFolders/sentitems/messages");
        assert_eq!(query(&url, "$skip").as_deref(), Some("72"));
        assert!(!query(&url, "$select")
            .unwrap()
            .split(',')
            .any(|s| s == "body"));
        let next =
            json!({"@odata.nextLink":format!("{GRAPH}/messages?%24skiptoken=a%2Bb%2F%3D%26foo")});
        let token = graph_cursor(&next).unwrap().unwrap();
        let url = graph_list_url(Folder::All, Some(&token)).unwrap();
        assert_eq!(query(&url, "$skiptoken").as_deref(), Some("a+b/=&foo"));
        assert_eq!(url.path(), "/v1.0/me/messages");
        assert!(graph_cursor(
            &json!({"@odata.nextLink":"https://graph.microsoft.com.example.test/?$skip=4"})
        )
        .is_err());
        assert!(graph_list_url(Folder::All, Some("https://example.test/")).is_err());
        assert!(graph_list_url(Folder::Trash, Some("skip:1&$expand=body")).is_err());
        assert!(graph_cursor(&json!({})).unwrap().is_none());
    }

    #[test]
    fn graph_flagged_sent_mail_keeps_its_physical_folder_and_thread() {
        let account = Account::new(Provider::Microsoft, "me@example.test").unwrap();
        let mut data = json!({"id":"a/b+c==","conversationId":"c","parentFolderId":"out","flag":{"flagStatus":"flagged"},
            "toRecipients":[{"emailAddress":{"address":"user@example.test"}},{"emailAddress":{"address":"bad\naddr"}}],
            "bodyPreview":"Test"});
        let preview = graph_item(
            &account,
            &data,
            Folder::Starred,
            &[("out".into(), Folder::Sent)],
        )
        .unwrap();
        assert_eq!(preview.folder, Folder::Sent);
        assert!(preview.preview_only && preview.starred);
        assert_eq!(preview.to, "user@example.test");
        data["body"] = json!({"contentType":"html","content":"<b>Hello</b>"});
        let full = graph_item(&account, &data, Folder::Sent, &[]).unwrap();
        assert!(!full.preview_only);
        assert_eq!(full.message.id, preview.message.id);
        assert_eq!(full.message.thread_id, preview.message.thread_id);
        assert_eq!(full.message.html.as_deref(), Some("<b>Hello</b>"));
    }
}
