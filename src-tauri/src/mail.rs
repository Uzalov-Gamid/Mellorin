#![cfg_attr(not(target_os = "macos"), allow(dead_code))]
// Local mail commands. Secrets and OAuth responses never cross back into the WebView.
use serde::{Deserialize, Serialize};
use tauri::AppHandle;

#[cfg(target_os = "macos")]
const LIMIT: usize = 25;
#[cfg(target_os = "macos")]
#[path = "mail_api.rs"]
mod api;
#[cfg(target_os = "macos")]
#[path = "mail_google.rs"]
mod google;
#[cfg(target_os = "macos")]
#[path = "mail_imap.rs"]
mod imap_transport;
#[cfg(target_os = "macos")]
#[path = "mail_keychain.rs"]
mod keychain;
#[cfg(target_os = "macos")]
#[path = "mail_message.rs"]
mod message;
#[cfg(target_os = "macos")]
#[path = "mail_oauth.rs"]
mod oauth;

type Result<T> = std::result::Result<T, &'static str>;

#[derive(Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Provider {
    Imap,
    Google,
    Microsoft,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Account {
    id: String,
    email: String,
    provider: Provider,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Status {
    supported: bool,
    google: bool,
    google_imported: bool,
    microsoft: bool,
    accounts: Vec<Account>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum GoogleSetup {
    AppPassword,
    Oauth,
    Api,
}

impl GoogleSetup {
    fn url(&self) -> &'static str {
        match self {
            Self::AppPassword => "https://myaccount.google.com/apppasswords",
            Self::Oauth => "https://console.cloud.google.com/auth/clients",
            Self::Api => "https://console.cloud.google.com/apis/library/gmail.googleapis.com",
        }
    }
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Config {
    email: String,
    username: Option<String>,
    password: String,
    imap_host: String,
    imap_port: u16,
    smtp_host: String,
    smtp_port: u16,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Message {
    id: String,
    account_id: String,
    from: String,
    from_name: String,
    subject: String,
    body: String,
    date: i64,
    unread: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    message_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    thread_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    reply_to: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Outgoing {
    account_id: String,
    from: String,
    to: String,
    subject: String,
    body: String,
    in_reply_to: Option<String>,
    thread_id: Option<String>,
}

#[cfg(target_os = "macos")]
impl Drop for Config {
    fn drop(&mut self) {
        use zeroize::Zeroize;
        self.password.zeroize();
    }
}

#[cfg(target_os = "macos")]
mod native {
    use super::*;
    use std::{
        collections::HashSet,
        sync::{LazyLock, Mutex},
    };
    use zeroize::Zeroizing;

    static ACTIVE: LazyLock<Mutex<HashSet<String>>> = LazyLock::new(Default::default);

    // Keep requests for unrelated mailboxes independent. A second send, a
    // disconnect and a refresh cannot race one another in the same mailbox.
    pub(super) struct Operation(String);
    impl Operation {
        pub(super) fn acquire(id: &str) -> Result<Self> {
            if !ACTIVE
                .lock()
                .map_err(|_| "mail-busy")?
                .insert(id.to_owned())
            {
                return Err("mail-busy");
            }
            Ok(Self(id.to_owned()))
        }
    }

    impl Drop for Operation {
        fn drop(&mut self) {
            if let Ok(mut active) = ACTIVE.lock() {
                active.remove(&self.0);
            }
        }
    }

    pub(super) enum Connection {
        Imap(Config),
        OAuth(reqwest::blocking::Client, Zeroizing<String>),
    }

    impl Account {
        pub(super) fn connection(&self, service: &str) -> Result<Connection> {
            match keychain::get(service, self)? {
                keychain::Login::Imap(config) => Ok(Connection::Imap(config)),
                keychain::Login::OAuth { client_id, refresh } => {
                    let http = api::http()?;
                    let access = oauth::access(&http, service, self, &client_id, &refresh)?;
                    Ok(Connection::OAuth(http, access))
                }
            }
        }
    }

    pub(super) async fn run<T: Send + 'static>(
        app: AppHandle,
        task: impl FnOnce(&str) -> Result<T> + Send + 'static,
    ) -> Result<T> {
        let service = keychain::service(&app.config().identifier);
        tauri::async_runtime::spawn_blocking(move || task(&service))
            .await
            .map_err(|_| "mail-unavailable")?
    }

    #[cfg(test)]
    #[test]
    fn only_one_operation_per_account_at_a_time() {
        let first = Operation::acquire("fixture-a").unwrap();
        assert!(Operation::acquire("fixture-a").is_err());
        assert!(Operation::acquire("fixture-b").is_ok());
        drop(first);
        assert!(Operation::acquire("fixture-a").is_ok());
    }
}

#[cfg(target_os = "macos")]
use native::{run, Connection, Operation};

#[tauri::command]
pub(crate) async fn mail_status(app: AppHandle, load_accounts: Option<bool>) -> Result<Status> {
    #[cfg(target_os = "macos")]
    return run(app, move |service| {
        let google_imported = keychain::google_imported(service)?;
        Ok(Status {
            supported: true,
            google: google_imported || oauth::configured(Provider::Google),
            google_imported,
            microsoft: oauth::configured(Provider::Microsoft),
            accounts: if load_accounts == Some(true) {
                keychain::accounts(service)?
            } else {
                vec![]
            },
        })
    })
    .await;
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, load_accounts);
        Ok(Status {
            supported: false,
            google: false,
            google_imported: false,
            microsoft: false,
            accounts: vec![],
        })
    }
}

#[tauri::command]
pub(crate) async fn mail_open_google_setup(app: AppHandle, target: GoogleSetup) -> Result<()> {
    #[cfg(target_os = "macos")]
    return run(app, move |_| {
        let url = tauri::Url::parse(target.url()).map_err(|_| "mail-unavailable")?;
        oauth::launch(&url)
    })
    .await;
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, target);
        Err("mail-unavailable")
    }
}

#[tauri::command]
pub(crate) async fn mail_import_google_client(app: AppHandle) -> Result<bool> {
    #[cfg(target_os = "macos")]
    return run(app.clone(), move |service| {
        let _session = Operation::acquire("oauth")?;
        google::import(&app, service)
    })
    .await;
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
        Err("mail-unavailable")
    }
}

#[tauri::command]
pub(crate) async fn mail_connect_imap(
    app: AppHandle,
    config: Config,
    account_id: Option<String>,
) -> Result<Account> {
    #[cfg(target_os = "macos")]
    return run(app, move |service| {
        let account = Account::new(Provider::Imap, &config.email)?;
        account.require_id(account_id.as_deref())?;
        let _guard = Operation::acquire(&account.id)?;
        imap_transport::verify(&config)?;
        keychain::set(service, &account, &keychain::Login::Imap(config))?;
        Ok(account)
    })
    .await;
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, config, account_id);
        Err("mail-unavailable")
    }
}

#[tauri::command]
pub(crate) async fn mail_connect_oauth(
    app: AppHandle,
    provider: Provider,
    client_id: Option<String>,
    account_id: Option<String>,
) -> Result<Account> {
    #[cfg(target_os = "macos")]
    return run(app, move |service| {
        let _session = Operation::acquire("oauth")?;
        // A reconnect is scoped to the existing item. Reserve it while the
        // browser is open and verify the actual provider identity before writing.
        let previous = account_id.as_deref().map(Account::parse).transpose()?;
        if previous.as_ref().is_some_and(|a| a.provider != provider) {
            return Err("mail-account");
        }
        let reconnect = previous
            .as_ref()
            .map(|a| Operation::acquire(&a.id))
            .transpose()?;
        let (account, login) = oauth::sign_in(service, provider, client_id, previous.as_ref())?;
        account.require_id(account_id.as_deref())?;
        let _guard = match reconnect {
            Some(guard) => guard,
            None => Operation::acquire(&account.id)?,
        };
        keychain::set(service, &account, &login)?;
        Ok(account)
    })
    .await;
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, provider, client_id, account_id);
        Err("mail-unavailable")
    }
}

#[tauri::command]
pub(crate) async fn mail_inbox(app: AppHandle, account_id: String) -> Result<Vec<Message>> {
    #[cfg(target_os = "macos")]
    return run(app, move |service| {
        let account = Account::parse(&account_id)?;
        let _guard = Operation::acquire(&account.id)?;
        match account.connection(service)? {
            Connection::Imap(config) => imap_transport::inbox(&config, &account),
            Connection::OAuth(http, access) => api::inbox(&http, &account, &access),
        }
    })
    .await;
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, account_id);
        Err("mail-unavailable")
    }
}

// This command is the only delivery path. Connecting and syncing never submit mail.
#[tauri::command]
pub(crate) async fn mail_send(app: AppHandle, message: Outgoing) -> Result<()> {
    #[cfg(target_os = "macos")]
    return run(app, move |service| {
        let account = Account::parse(&message.account_id)?;
        let letter = message::compose(&account, &message)?;
        let _guard = Operation::acquire(&account.id)?;
        match account.connection(service)? {
            Connection::Imap(config) => imap_transport::submit(&config, &letter),
            Connection::OAuth(http, access) => api::submit(
                &http,
                account.provider,
                &access,
                &letter,
                message.thread_id.as_deref(),
            ),
        }
    })
    .await;
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, message);
        Err("mail-unavailable")
    }
}

#[tauri::command]
pub(crate) async fn mail_disconnect(app: AppHandle, account_id: String) -> Result<()> {
    #[cfg(target_os = "macos")]
    return run(app, move |service| {
        let account = Account::parse(&account_id)?;
        let _guard = Operation::acquire(&account.id)?;
        keychain::remove(service, &account)
    })
    .await;
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, account_id);
        Err("mail-unavailable")
    }
}
