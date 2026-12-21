// The frontend may request the upgrade for a known mailbox. It cannot
// supply a new host to which the saved password would then be forwarded.
use super::{imap_transport, keychain, Account, Config, Operation, Provider, Result};

fn prepare(config: &mut Config) -> Result<()> {
    let domain = config
        .email
        .rsplit_once('@')
        .map(|(_, d)| d.to_ascii_lowercase());
    if !matches!(
        domain.as_deref(),
        Some("mail.ru" | "list.ru" | "inbox.ru" | "bk.ru" | "internet.ru")
    ) || !config.imap_host.eq_ignore_ascii_case("imap.mail.ru")
        || config.imap_port != 993
    {
        return Err("mail-config-unrecognized");
    }
    config.smtp_host = "smtp.mail.ru".into();
    config.smtp_port = 465;
    config.read_only = false;
    config.validate()
}

fn verified_upgrade(
    mut config: Config,
    verify: impl FnOnce(&Config) -> Result<()>,
) -> Result<Config> {
    prepare(&mut config)?;
    verify(&config)?;
    Ok(config)
}

pub(super) fn enable(service: &str, id: &str) -> Result<Account> {
    let account = Account::parse(id)?;
    if account.provider != Provider::Imap {
        return Err("mail-config-unrecognized");
    }
    let _guard = Operation::acquire(id)?;
    let keychain::Login::Imap(config) = keychain::get(service, &account)? else {
        return Err("mail-config-unrecognized");
    };
    if !config.read_only {
        return Ok(account);
    }
    let verified = verified_upgrade(config, imap_transport::verify)?;
    keychain::set(service, &account, &keychain::Login::Imap(verified))?;
    Ok(account)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn sample() -> Config {
        Config {
            email: "reader@Mail.ru".into(),
            username: None,
            password: "sample".into(),
            imap_host: "imap.mail.ru".into(),
            imap_port: 993,
            read_only: true,
            smtp_host: String::new(),
            smtp_port: 0,
        }
    }
    #[test]
    fn only_a_known_pair_can_reuse_a_secret() {
        let c = verified_upgrade(sample(), |c| {
            assert_eq!(c.smtp_host, "smtp.mail.ru");
            assert_eq!(c.smtp_port, 465);
            assert!(!c.read_only);
            Ok(())
        })
        .unwrap();
        assert!(!c.read_only);
        for (domain, host) in [
            ("example.org", "imap.mail.ru"),
            ("mail.ru", "imap.example.org"),
            ("mail.ru.example.org", "imap.mail.ru"),
        ] {
            let mut c = sample();
            c.email = format!("user@{domain}");
            c.imap_host = host.into();
            assert!(matches!(
                verified_upgrade(c, |_| panic!()),
                Err("mail-config-unrecognized")
            ));
        }
    }
    #[test]
    fn failure_never_produces_an_upgraded_record() {
        assert!(matches!(
            verified_upgrade(sample(), |_| Err("mail-smtp-unavailable")),
            Err("mail-smtp-unavailable")
        ));
    }
}
