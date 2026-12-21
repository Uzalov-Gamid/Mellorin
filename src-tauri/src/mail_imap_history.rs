//! Read-only IMAP history. Never use a caller-provided string as a server
//! mailbox name or sequence set. Message IDs and cursors refer to stable UIDs.
use super::super::{message, Account, Config, Folder, History, Item, Message, Result};
use super::{imap_error, open};
use base64::{engine::general_purpose::STANDARD_NO_PAD, Engine};
use imap::{
    types::{Fetch, Flag, Mailbox, Name},
    Session,
};
use imap_proto::NameAttribute;
use mail_parser::MessageParser;
use std::io::{Read, Write};

const PAGE_SIZE: u32 = 100;
const DETAIL_BYTES: usize = 12 * 1024 * 1024;
// Long delivery traces and authentication headers can consume the whole
// prefix of a newsletter. Ask for the relevant headers and preview separately.
const PREVIEW: &str = "(UID FLAGS INTERNALDATE RFC822.SIZE BODY.PEEK[HEADER.FIELDS (DATE FROM TO CC REPLY-TO SUBJECT MESSAGE-ID IN-REPLY-TO REFERENCES MIME-VERSION CONTENT-TYPE CONTENT-TRANSFER-ENCODING)]<0.16384> BODY.PEEK[TEXT]<0.4096>)";

fn read_error(err: imap::Error) -> &'static str {
    // Successful LOGIN already established the session. A later NO does not
    // imply that a stored app password is invalid.
    if matches!(err, imap::Error::No(_)) {
        "mail-network"
    } else {
        imap_error(err)
    }
}

// IMAP modified UTF-7. Decode only for matching a mailbox and always use
// the exact LIST response (including hierarchy and encoding) for EXAMINE.
fn display_name(mut name: &str) -> Option<String> {
    let mut decoded = String::new();
    while let Some((plain, rest)) = name.split_once('&') {
        decoded.push_str(plain);
        let (encoded, tail) = rest.split_once('-')?;
        if encoded.is_empty() {
            decoded.push('&');
        } else {
            let bytes = STANDARD_NO_PAD.decode(encoded.replace(',', "/")).ok()?;
            if bytes.len() % 2 != 0 {
                return None;
            }
            let units = bytes
                .chunks_exact(2)
                .map(|p| u16::from_be_bytes([p[0], p[1]]));
            for ch in char::decode_utf16(units) {
                decoded.push(ch.ok()?);
            }
        }
        name = tail;
    }
    decoded.push_str(name);
    Some(decoded)
}

fn priority(entry: &Name<'_>, folder: Folder) -> u8 {
    use NameAttribute as Attr;
    let attrs = entry.attributes();
    let raw = entry.name();
    if attrs.contains(&Attr::NoSelect)
        || raw.is_empty()
        || raw.len() > 1024
        || raw.chars().any(char::is_control)
    {
        return 0;
    }
    let (special, aliases): (_, &[&str]) = match folder {
        Folder::Inbox => return 0,
        Folder::Sent => (
            Attr::Sent,
            &[
                "sent",
                "sent items",
                "sent mail",
                "sent messages",
                "отправленные",
                "отправленные письма",
            ],
        ),
        Folder::Drafts => (Attr::Drafts, &["drafts", "draft", "черновики"]),
        Folder::Archive => (Attr::Archive, &["archive", "archives", "архив"]),
        Folder::Trash => (
            Attr::Trash,
            &[
                "trash",
                "deleted items",
                "deleted messages",
                "корзина",
                "удаленные",
            ],
        ),
        Folder::Spam => (
            Attr::Junk,
            &[
                "junk",
                "junk e-mail",
                "junk email",
                "spam",
                "спам",
                "нежелательная почта",
            ],
        ),
        Folder::Starred => (
            Attr::Flagged,
            &[
                "flagged",
                "starred",
                "помеченные",
                "отмеченные",
                "со звездочкой",
            ],
        ),
        // A user-created "All mail" folder need not be a combined view.
        Folder::All => (Attr::All, &[]),
    };
    if attrs.contains(&special) {
        return 3;
    }
    let local = entry
        .delimiter()
        .filter(|s| !s.is_empty())
        .and_then(|d| raw.rsplit_once(d))
        .map_or(raw, |(_, leaf)| leaf);
    let Some(name) = display_name(local) else {
        return 0;
    };
    if !aliases.contains(&name.to_lowercase().replace('ё', "е").as_str()) {
        return 0;
    }
    if raw == local {
        2
    } else {
        1
    }
}

fn examine<T: Read + Write>(session: &mut Session<T>, folder: Folder) -> Result<Option<Mailbox>> {
    let name = if folder == Folder::Inbox {
        "INBOX".to_string()
    } else {
        let names = session.list(None, Some("*")).map_err(read_error)?;
        let best = names
            .iter()
            .filter_map(|entry| {
                let rank = priority(entry, folder);
                (rank > 0).then_some((rank, entry.name()))
            })
            .max_by_key(|(rank, _)| *rank);
        match best {
            Some((_, name)) => name.to_owned(),
            None if folder == Folder::Starred => return Ok(None),
            None => return Err("mail-folder"),
        }
    };
    session.examine(name).map(Some).map_err(|e| match e {
        imap::Error::No(_) => "mail-folder",
        _ => read_error(e),
    })
}

fn prefix(folder: Folder) -> &'static str {
    match folder {
        Folder::Inbox => "",
        Folder::Sent => "sent-",
        Folder::Drafts => "drafts-",
        Folder::Archive => "archive-",
        Folder::Trash => "trash-",
        Folder::Spam => "spam-",
        Folder::Starred => "starred-",
        Folder::All => "all-",
    }
}

fn id_for(folder: Folder, validity: u32, uid: u32) -> String {
    format!("{}{validity}-{uid}", prefix(folder))
}

fn uid_for(id: &str, folder: Folder, validity: u32) -> Result<u32> {
    let uid = id
        .rsplit_once('-')
        .and_then(|(_, uid)| uid.parse::<u32>().ok())
        .ok_or("mail-missing")?;
    if uid == 0 || id != id_for(folder, validity, uid) {
        return Err("mail-missing");
    }
    Ok(uid)
}

fn recipients(raw: &[u8]) -> String {
    let Some(mail) = MessageParser::default().parse_headers(raw) else {
        return String::new();
    };
    mail.all_to()
        .chain(mail.all_cc())
        .flat_map(|list| list.mailboxes())
        .filter_map(|m| m.address())
        .filter(|a| message::address(a).is_ok())
        .take(20)
        .collect::<Vec<_>>()
        .join(", ")
}

fn item(
    account: &Account,
    folder: Folder,
    id: String,
    row: &Fetch<'_>,
    raw: &[u8],
    preview_only: bool,
) -> Result<Item> {
    let unread = !row.flags().contains(&Flag::Seen);
    let date = row
        .internal_date()
        .map(|d| d.timestamp_millis())
        .unwrap_or_default();
    let clipped = if preview_only && row.header().is_some() {
        row.text().is_none_or(|body| body.len() >= 4096)
    } else {
        row.size.is_some_and(|size| size as usize > raw.len())
    };
    let mut message =
        Message::from_mime(account, id, raw, unread, date, clipped).map_err(|_| "mail-network")?;
    if preview_only {
        message.html = None;
        message.inline_images.clear();
        message.body = message
            .body
            .split_whitespace()
            .take(80)
            .collect::<Vec<_>>()
            .join(" ")
            .chars()
            .take(360)
            .collect();
    }
    Ok(Item {
        message,
        to: recipients(raw),
        also_inbox: false,
        starred: folder == Folder::Starred || row.flags().contains(&Flag::Flagged),
        folder,
        preview_only,
    })
}

// Arrivals and expunges change sequence numbers across sessions. Locate
// the previous page's last UID before reading the preceding 100 messages.
fn before<T: Read + Write>(session: &mut Session<T>, anchor: u32) -> Result<u32> {
    if anchor == 1 {
        return Ok(0);
    }
    let matches = session
        .uid_fetch(anchor.to_string(), "UID")
        .map_err(read_error)?;
    if let Some(row) = matches.iter().find(|r| r.uid == Some(anchor)) {
        return Ok(row.message.saturating_sub(1));
    }
    // The anchor was deleted while the list was open.
    Ok(session
        .search(format!("UID 1:{}", anchor - 1))
        .map_err(read_error)?
        .into_iter()
        .max()
        .unwrap_or_default())
}

fn read_page<T: Read + Write>(
    session: &mut Session<T>,
    account: &Account,
    folder: Folder,
    cursor: Option<&str>,
) -> Result<History> {
    let Some(mailbox) = examine(session, folder)? else {
        return Ok(History {
            items: Vec::new(),
            next: None,
            total: Some(0),
        });
    };
    let validity = mailbox.uid_validity.unwrap_or_default();
    let end = match cursor {
        Some(id) => before(session, uid_for(id, folder, validity)?)?,
        None => mailbox.exists,
    };
    let mut page = History {
        items: Vec::new(),
        next: None,
        total: Some(mailbox.exists.into()),
    };
    if end == 0 {
        return Ok(page);
    }
    let start = end.saturating_sub(PAGE_SIZE - 1).max(1);
    let range = format!("{start}:{end}");
    let rows = match session.fetch(&range, PREVIEW) {
        // Some servers reject per-section slices. Retry once with the
        // simpler partial BODY used by inbox, still without marking read.
        Err(imap::Error::Bad(_) | imap::Error::No(_)) => session.fetch(
            &range,
            "(UID FLAGS INTERNALDATE RFC822.SIZE BODY.PEEK[]<0.12288>)",
        ),
        result => result,
    }
    .map_err(read_error)?;
    let mut ordered: Vec<_> = rows
        .iter()
        .filter_map(|row| {
            if !(start..=end).contains(&row.message) {
                return None;
            }
            Some((row.uid?, row, row.header().or_else(|| row.body())?))
        })
        .collect();
    ordered.sort_unstable_by_key(|(uid, _, _)| std::cmp::Reverse(*uid));
    ordered.dedup_by_key(|(uid, _, _)| *uid);
    for (uid, row, header) in ordered.into_iter().take(PAGE_SIZE as usize) {
        let mut raw = header[..header.len().min(16384)].to_vec();
        if row.header().is_some() {
            if !raw.ends_with(b"\r\n") {
                raw.extend_from_slice(b"\r\n");
            }
            if !raw.ends_with(b"\r\n\r\n") {
                raw.extend_from_slice(b"\r\n");
            }
            if let Some(text) = row.text() {
                raw.extend_from_slice(&text[..text.len().min(4096)]);
            }
        }
        let id = id_for(folder, validity, uid);
        // A single malformed MIME body must not discard the entire page.
        if let Ok(item) = item(account, folder, id, row, &raw, true) {
            page.items.push(item);
        }
    }
    if page.items.is_empty() {
        return Err("mail-network");
    }
    if start > 1 {
        page.next = page.items.last().map(|item| item.message.id.clone());
    }
    Ok(page)
}

fn read_detail<T: Read + Write>(
    session: &mut Session<T>,
    account: &Account,
    folder: Folder,
    id: &str,
) -> Result<Item> {
    let mailbox = examine(session, folder)?.ok_or("mail-missing")?;
    let uid = uid_for(id, folder, mailbox.uid_validity.unwrap_or_default())?;
    let query = format!("(UID FLAGS INTERNALDATE RFC822.SIZE BODY.PEEK[]<0.{DETAIL_BYTES}>)");
    let rows = session
        .uid_fetch(uid.to_string(), query)
        .map_err(read_error)?;
    for row in rows.iter().filter(|row| row.uid == Some(uid)) {
        if let Some(raw) = row.body() {
            return item(account, folder, id.to_owned(), row, raw, false);
        }
    }
    Err("mail-missing")
}

pub(in super::super) fn page(
    config: &Config,
    account: &Account,
    folder: Folder,
    cursor: Option<&str>,
) -> Result<History> {
    let mut session = open(config)?;
    let result = read_page(&mut session, account, folder, cursor);
    let _ = session.logout();
    result
}

pub(in super::super) fn detail(
    config: &Config,
    account: &Account,
    folder: Folder,
    id: &str,
) -> Result<Item> {
    let mut session = open(config)?;
    let result = read_detail(&mut session, account, folder, id);
    let _ = session.logout();
    result
}

#[cfg(test)]
mod tests {
    use super::super::super::Provider;
    use super::super::tests::Fixture;
    use super::*;
    use imap::Client;
    use std::{cell::RefCell, io::Cursor, rc::Rc};

    const RU_SENT: &str = "&BB4EQgQ,BEAEMAQyBDsENQQ9BD0ESwQ1-";
    const HEADER: &str = "From: Alex <alex@example.test>\r\nTo: Maria <maria@example.test>, sam@example.test\r\nSubject: =?UTF-8?B?0KLQtdGB0YI=?=\r\nMessage-ID: <child@example.test>\r\nReferences: <parent@example.test>\r\nContent-Type: text/plain\r\n\r\n";

    fn account() -> Account {
        Account::new(Provider::Imap, "alex@example.test").unwrap()
    }
    fn server(script: &str) -> (Session<Fixture>, Rc<RefCell<Vec<u8>>>) {
        let data = format!("* OK ready\r\na1 OK logged in\r\n{script}");
        let commands = Rc::new(RefCell::new(Vec::new()));
        let mut client = Client::new(Fixture(Cursor::new(data.into_bytes()), commands.clone()));
        client.read_greeting().unwrap();
        let session = client.login("reader", "fixture").ok().unwrap();
        (session, commands)
    }
    fn row(seq: u32, uid: u32) -> String {
        format!("* {seq} FETCH (UID {uid} FLAGS (\\Flagged) RFC822.SIZE 5000 BODY[HEADER.FIELDS (FROM TO SUBJECT)]<0> {{{}}}\r\n{HEADER} BODY[TEXT]<0> {{5}}\r\nhello)\r\n", HEADER.len())
    }
    fn opened(seq: u32, count: u32) -> String {
        format!(
            "* {count} EXISTS\r\n* OK [UIDVALIDITY 72] valid\r\na{seq} OK [READ-ONLY] ready\r\n"
        )
    }
    #[test]
    fn sent_preview_uses_modified_utf7_keeps_addresses_and_avoids_marking_read() {
        let (mut session, commands) = server(&format!(
            "* LIST (\\NoSelect \\Sent) \"/\" \"Not selectable\"\r\n* LIST () \"/\" \"{RU_SENT}\"\r\na2 OK listed\r\n{}* 4 FETCH (FLAGS (\\Seen))\r\n{}{}a4 OK done\r\n",opened(3,104),row(5,25),row(104,700)
        ));
        let page = read_page(&mut session, &account(), Folder::Sent, None).unwrap();
        assert_eq!(page.total, Some(104));
        assert_eq!(page.next.as_deref(), Some("sent-72-25"));
        assert_eq!(page.items.len(), 2);
        let item = &page.items[0];
        assert_eq!(item.folder, Folder::Sent);
        assert!(item.starred && item.preview_only && item.message.unread);
        assert_eq!(item.to, "maria@example.test, sam@example.test");
        assert_eq!(item.message.from, "alex@example.test");
        assert_eq!(item.message.id, "sent-72-700");
        assert_eq!(item.message.subject, "Тест");
        assert_eq!(
            item.message.thread_id.as_deref(),
            Some("<parent@example.test>")
        );
        assert!(item.message.body.starts_with("hello"));
        assert!(item.message.html.is_none());
        let sent = String::from_utf8(commands.borrow().clone()).unwrap();
        assert!(sent.contains(&format!("EXAMINE \"{RU_SENT}\"")));
        assert!(sent.contains("FETCH 5:104") && sent.contains("BODY.PEEK[HEADER.FIELDS"));
        assert!(sent.contains("BODY.PEEK[TEXT]<0.4096>") && !sent.contains("STORE"));
    }
    #[test]
    fn specials_win_over_aliases_and_detail_checks_uid() {
        let raw = HEADER.replace("text/plain", "text/html") + "<p>New <b>message</b></p>";
        let (mut session, commands) = server(&format!(
            "* LIST () \"/\" \"Sent\"\r\n* LIST (\\Sent) \"/\" \"Special folder\"\r\na2 OK listed\r\n{}* 1 FETCH (UID 7 FLAGS (\\Seen) RFC822.SIZE {} BODY[]<0> {{{}}}\r\n{raw})\r\na4 OK done\r\n",opened(3,1),raw.len(),raw.len()
        ));
        let item = read_detail(&mut session, &account(), Folder::Sent, "sent-72-7").unwrap();
        assert_eq!(item.message.id, "sent-72-7");
        assert!(!item.preview_only && !item.message.unread);
        assert_eq!(
            item.message.html.as_deref(),
            Some("<p>New <b>message</b></p>")
        );
        assert_eq!(
            item.message.thread_id.as_deref(),
            Some("<parent@example.test>")
        );
        let sent = String::from_utf8(commands.borrow().clone()).unwrap();
        assert!(sent.contains("EXAMINE \"Special folder\""));
        assert!(sent.contains("UID FETCH 7 ") && sent.contains("BODY.PEEK[]<0."));
    }
    #[test]
    fn paging_resolves_uid_again_after_an_expunge() {
        let (mut session, commands) = server(&format!(
            "{}* 3 FETCH (UID 25)\r\na3 OK found\r\n{}{}a4 OK done\r\n",
            opened(2, 106),
            row(1, 1),
            row(2, 24)
        ));
        let page = read_page(&mut session, &account(), Folder::Inbox, Some("72-25")).unwrap();
        assert_eq!(page.items[0].message.id, "72-24");
        assert_eq!(page.items[1].message.id, "72-1");
        assert!(page.next.is_none());
        let sent = String::from_utf8(commands.borrow().clone()).unwrap();
        assert!(sent.contains("UID FETCH 25 UID") && sent.contains("FETCH 1:2 "));
        assert!(!sent.contains("LIST"));
        let (mut session, commands) = server(&format!(
            "{}a3 OK gone\r\n* SEARCH 1 2\r\na4 OK found\r\n{}a5 OK fetched\r\n",
            opened(2, 106),
            row(2, 21)
        ));
        let page = read_page(&mut session, &account(), Folder::Inbox, Some("72-25")).unwrap();
        assert_eq!(page.items[0].message.id, "72-21");
        assert!(String::from_utf8(commands.borrow().clone())
            .unwrap()
            .contains("SEARCH UID 1:24"));
    }
    #[test]
    fn mailbox_identity_changes_and_wrong_folder_fail_before_fetch() {
        for id in ["sent-72-44", "55-3", "72-0", "72-1:7", "72-3\r\nother"] {
            let (mut session, commands) = server(&opened(2, 10));
            assert!(matches!(
                read_detail(&mut session, &account(), Folder::Inbox, id),
                Err("mail-missing")
            ));
            assert!(!String::from_utf8(commands.borrow().clone())
                .unwrap()
                .contains("FETCH"));
        }
        let (mut session, _) = server(&format!("{}a3 OK no such UID\r\n", opened(2, 2)));
        assert!(matches!(
            read_detail(&mut session, &account(), Folder::Inbox, "72-3"),
            Err("mail-missing")
        ));
    }
    #[test]
    fn unsupported_header_fields_fall_back_to_bounded_peek() {
        let raw = format!("{HEADER}Second try");
        let (mut session, commands) = server(&format!(
            "{}a3 BAD partial sections unsupported\r\n* 1 FETCH (UID 21 FLAGS () RFC822.SIZE {} BODY[]<0> {{{}}}\r\n{raw})\r\na4 OK done\r\n",opened(2,1),raw.len(),raw.len()
        ));
        let page = read_page(&mut session, &account(), Folder::Inbox, None).unwrap();
        assert_eq!(page.items[0].message.body, "Second try");
        assert!(String::from_utf8(commands.borrow().clone())
            .unwrap()
            .contains("BODY.PEEK[]<0.12288>"));
    }

    #[test]
    fn missing_virtual_mailboxes_do_not_impersonate_inbox() {
        for folder in [Folder::Sent, Folder::All, Folder::Starred] {
            let (mut session, commands) = server("* LIST () \"/\" \"INBOX\"\r\na2 OK listed\r\n");
            let page = read_page(&mut session, &account(), folder, None);
            if folder == Folder::Starred {
                assert!(page.unwrap().items.is_empty());
            } else {
                assert!(matches!(page, Err("mail-folder")));
            }
            assert!(!String::from_utf8(commands.borrow().clone())
                .unwrap()
                .contains("EXAMINE"));
        }
        assert_eq!(display_name("a&-b").as_deref(), Some("a&b"));
        assert_eq!(display_name("a&!bad-"), None);
    }
}
