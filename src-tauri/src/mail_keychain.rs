//! Separate local Keychain services for mailboxes and Google Desktop registrations.
//! Enumeration loads only attributes. An explicit operation reads just its account.
use super::{Account, Config, Provider, Result};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use security_framework::{
    item::{CloudSync, ItemClass, ItemSearchOptions, Limit},
    passwords::{delete_generic_password, generic_password, set_generic_password, PasswordOptions},
};
use serde::{Deserialize, Serialize};
use zeroize::Zeroizing;

const NOT_FOUND: i32 = -25300; // errSecItemNotFound

#[derive(Serialize, Deserialize)]
pub(super) enum Login {
    Imap(Config),
    OAuth {
        client_id: String,
        refresh: Zeroizing<String>,
    },
}

pub(super) fn service(identifier: &str) -> String {
    let profile = if cfg!(test) {
        "test"
    } else if cfg!(debug_assertions) {
        "debug"
    } else {
        "release"
    };
    format!("{identifier}.mail.{profile}.v1")
}

// Keep registrations by client ID. Importing another JSON changes the default
// for new accounts, without replacing the credentials for existing mailboxes.
const CURRENT: &str = "current";

fn google_service(service: &str) -> String {
    format!("{service}.google-desktop")
}

pub(super) fn save_google_client(service: &str, id: &str, secret: &str) -> Result<()> {
    let service = google_service(service);
    set_generic_password(&service, id, secret.as_bytes()).map_err(|_| "mail-keychain")?;
    set_generic_password(&service, CURRENT, id.as_bytes()).map_err(|_| "mail-keychain")
}

pub(super) fn google_imported(service: &str) -> Result<bool> {
    // A status check must never request the secret or even read the default ID.
    match ItemSearchOptions::new()
        .class(ItemClass::generic_password())
        .service(&google_service(service))
        .account(CURRENT)
        .cloud_sync(CloudSync::MatchSyncNo)
        .load_attributes(true)
        .load_data(false)
        .limit(Limit::All)
        .search()
    {
        Ok(items) => Ok(!items.is_empty()),
        Err(e) if e.code() == NOT_FOUND => Ok(false),
        Err(_) => Err("mail-keychain"),
    }
}

fn google_value(service: &str, key: &str) -> Result<Option<Zeroizing<String>>> {
    let query = PasswordOptions::new_generic_password(&google_service(service), key);
    let bytes = match generic_password(query) {
        Ok(data) => Zeroizing::new(data),
        Err(e) if e.code() == NOT_FOUND => return Ok(None),
        Err(_) => return Err("mail-keychain"),
    };
    let value = std::str::from_utf8(&bytes).map_err(|_| "mail-keychain")?;
    if value.is_empty() {
        return Err("mail-keychain");
    }
    Ok(Some(Zeroizing::new(value.to_owned())))
}

pub(super) fn google_default_id(service: &str) -> Result<Option<String>> {
    Ok(google_value(service, CURRENT)?.map(|id| id.to_string()))
}

pub(super) fn google_secret(service: &str, client_id: &str) -> Result<Option<Zeroizing<String>>> {
    google_value(service, client_id)
}

impl Account {
    pub(super) fn require_id(&self, expected: Option<&str>) -> Result<()> {
        if expected.is_some_and(|id| id != self.id) {
            return Err("mail-account");
        }
        Ok(())
    }

    pub(super) fn new(provider: Provider, email: &str) -> Result<Self> {
        super::message::address(email)?;
        let email = email.to_ascii_lowercase();
        let kind = match provider {
            Provider::Imap => "imap",
            Provider::Google => "google",
            Provider::Microsoft => "microsoft",
        };
        let id = format!("{kind}-{}", URL_SAFE_NO_PAD.encode(&email));
        Ok(Self {
            id,
            email,
            provider,
        })
    }

    pub(super) fn parse(id: &str) -> Result<Self> {
        if id.len() > 400 {
            return Err("mail-account");
        }
        let (kind, addr) = id.split_once('-').ok_or("mail-account")?;
        let provider = match kind {
            "imap" => Provider::Imap,
            "google" => Provider::Google,
            "microsoft" => Provider::Microsoft,
            _ => return Err("mail-account"),
        };
        let email = URL_SAFE_NO_PAD.decode(addr).map_err(|_| "mail-account")?;
        let email = std::str::from_utf8(&email).map_err(|_| "mail-account")?;
        let account = Self::new(provider, email).map_err(|_| "mail-account")?;
        if account.id != id {
            return Err("mail-account");
        }
        Ok(account)
    }
}

pub(super) fn accounts(service: &str) -> Result<Vec<Account>> {
    let results = ItemSearchOptions::new()
        .class(ItemClass::generic_password())
        .service(service)
        .cloud_sync(CloudSync::MatchSyncNo)
        .load_attributes(true)
        .load_data(false)
        .limit(Limit::All)
        .search();
    let mut list = Vec::new();
    match results {
        Err(err) if err.code() == NOT_FOUND => (),
        Err(_) => return Err("mail-keychain"),
        Ok(items) => {
            for item in items {
                let attrs = item.simplify_dict().ok_or("mail-keychain")?;
                // kSecAttrAccount is exposed as 'acct' by Security.framework.
                let id = attrs.get("acct").ok_or("mail-keychain")?;
                list.push(Account::parse(id)?);
            }
        }
    }
    list.sort_unstable_by(|a, b| a.id.cmp(&b.id));
    Ok(list)
}

pub(super) fn get(service: &str, account: &Account) -> Result<Login> {
    let raw = generic_password(PasswordOptions::new_generic_password(service, &account.id))
        .map_err(|e| {
            if e.code() == NOT_FOUND {
                "mail-account"
            } else {
                "mail-keychain"
            }
        })?;
    let raw = Zeroizing::new(raw);
    let login = serde_json::from_slice::<Login>(&raw).map_err(|_| "mail-keychain")?;
    match (&login, account.provider) {
        (Login::Imap(c), Provider::Imap) if c.email.eq_ignore_ascii_case(&account.email) => (),
        (Login::OAuth { .. }, Provider::Google | Provider::Microsoft) => (),
        _ => return Err("mail-keychain"),
    }
    Ok(login)
}

pub(super) fn set(service: &str, account: &Account, login: &Login) -> Result<()> {
    super::native::invalidate(service, account);
    let data = Zeroizing::new(serde_json::to_vec(login).map_err(|_| "mail-keychain")?);
    set_generic_password(service, &account.id, &data).map_err(|_| "mail-keychain")
}

pub(super) fn remove(service: &str, account: &Account) -> Result<()> {
    super::native::invalidate(service, account);
    match delete_generic_password(service, &account.id) {
        Ok(()) => Ok(()),
        Err(e) if e.code() == NOT_FOUND => Ok(()),
        Err(_) => Err("mail-keychain"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reconnect_rejects_another_address_or_provider_before_writing() {
        let old = Account::new(Provider::Google, "a@example.test").unwrap();
        let other = Account::new(Provider::Google, "b@example.test").unwrap();
        let alternate = Account::new(Provider::Microsoft, "a@example.test").unwrap();
        assert!(old.require_id(None).is_ok());
        assert!(old.require_id(Some(&old.id)).is_ok());
        assert_eq!(other.require_id(Some(&old.id)), Err("mail-account"));
        assert_eq!(alternate.require_id(Some(&old.id)), Err("mail-account"));
    }

    #[test]
    fn separate_services_and_canonical_ids_without_loading_keychain() {
        let id = service("dev.mellorin.calendar");
        assert!(id.contains(".test."));
        assert_ne!(id, service("dev.mellorin.preview"));
        assert_ne!(id, google_service(&id));
        assert_ne!(
            google_service(&id),
            google_service(&service("dev.mellorin.preview"))
        );
        assert!(Account::parse(CURRENT).is_err());
        let a = Account::new(Provider::Google, "A+alias@example.test").unwrap();
        let b = Account::new(Provider::Imap, "a+alias@example.test").unwrap();
        assert_ne!(a.id, b.id);
        assert_eq!(Account::parse(&a.id).unwrap().email, "a+alias@example.test");
        assert!(Account::parse("imap-").is_err());
        assert!(Account::parse("other-dGVzdA").is_err());
        let client = serde_json::to_value(a).unwrap();
        assert_eq!(client.as_object().unwrap().len(), 3);
        assert_eq!(client["provider"], "google");
    }
}
