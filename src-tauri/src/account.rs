//! One local owner per calendar profile. This is a gate on native commands;
//! the calendar itself remains an ordinary SQLite database owned by the OS user.
use argon2::{
    password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString},
    Argon2, Params,
};
use rusqlite::{Connection, OpenFlags};
use serde::{Deserialize, Serialize};
use std::{
    fs::{self, File, OpenOptions},
    io::{self, Read},
    path::{Path, PathBuf},
    sync::{Arc, Mutex, MutexGuard, TryLockError},
};
use tauri::{Manager, State};
use tempfile::NamedTempFile;
use zeroize::Zeroizing;

const INVALID: &str = "account-invalid";
const STORAGE: &str = "account-storage";
const LOCKED: &str = "account-locked";
const BUSY: &str = "account-busy";
type Response = Result<Status, &'static str>;

// Only Status crosses the IPC boundary. Never derive Debug for the disk record.
#[derive(Serialize, Debug, PartialEq, Eq)]
pub(crate) struct Status {
    phase: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    email: Option<String>,
}

#[derive(Serialize, Deserialize)]
#[serde(tag = "state", rename_all = "lowercase", deny_unknown_fields)]
enum Profile {
    Legacy,
    Signup,
    Owner {
        email: String,
        verifier: String,
        active: bool,
    },
}

impl Profile {
    fn status(&self) -> Status {
        let (phase, email) = match self {
            Self::Legacy => ("legacy", None),
            Self::Signup => ("signup", None),
            Self::Owner { email, active, .. } => (
                if *active { "active" } else { "login" },
                Some(email.clone()),
            ),
        };
        Status { phase, email }
    }

    fn persist(&self, path: &Path) -> io::Result<()> {
        let dir = path.parent().ok_or_else(storage_error)?;
        let mut tmp = NamedTempFile::new_in(dir)?;
        serde_json::to_writer(&mut tmp, self).map_err(|_| storage_error())?;
        tmp.as_file().sync_all()?;
        tmp.persist(path).map_err(|_| storage_error())?;
        #[cfg(unix)]
        File::open(dir)?.sync_all()?;
        Ok(())
    }
}

fn storage_error() -> io::Error {
    io::Error::other(STORAGE)
}

fn normalize_email(input: &str) -> Option<String> {
    let email = input.trim();
    let (name, domain) = email.split_once('@')?;
    if email.len() > 254
        || name.is_empty()
        || name.len() > 64
        || domain.contains('@')
        || !domain.contains('.')
        || domain.split('.').any(str::is_empty)
        || email.chars().any(|c| c.is_control() || c.is_whitespace())
    {
        return None;
    }
    Some(email.to_ascii_lowercase())
}

fn valid_password(input: &str) -> bool {
    input.len() <= 4096 && (8..=1024).contains(&input.chars().count()) && !input.trim().is_empty()
}

// Only accept hashes in the format this version produces. A malformed record
// must not select arbitrary memory or time costs for password verification.
fn parse_verifier(input: &str) -> Result<PasswordHash<'_>, &'static str> {
    let hash = PasswordHash::new(input).map_err(|_| STORAGE)?;
    let params = Params::try_from(&hash).map_err(|_| STORAGE)?;
    if hash.algorithm.as_str() != "argon2id"
        || hash.version != Some(19)
        || hash.salt.is_none()
        || params.output_len() != Some(Params::DEFAULT_OUTPUT_LEN)
        || params.m_cost() != Params::DEFAULT_M_COST
        || params.t_cost() != Params::DEFAULT_T_COST
        || params.p_cost() != Params::DEFAULT_P_COST
    {
        return Err(STORAGE);
    }
    Ok(hash)
}

fn existing_calendar(path: &Path) -> io::Result<bool> {
    match fs::symlink_metadata(path) {
        Err(err) if err.kind() == io::ErrorKind::NotFound => return Ok(false),
        Err(err) => return Err(err),
        Ok(meta) if !meta.is_file() => return Err(storage_error()),
        Ok(meta) if meta.len() == 0 => return Ok(false),
        Ok(_) => {}
    }
    // Never use Connection::open here: creating the file on the initial
    // status check would turn a first run into a legacy profile.
    let db = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(|_| storage_error())?;
    db.query_row(
        "SELECT count(*) = 2 FROM sqlite_schema WHERE type='table' AND name IN ('calendar', 'meta')",
        [], |row| row.get(0)
    ).map_err(|_| storage_error())
}

struct Inner {
    path: PathBuf,
    profile: Mutex<Profile>,
    // A second process must not retain an independent, stale login state.
    _lock: File,
}

#[derive(Clone)]
pub(crate) struct Account(Arc<Inner>);

impl Account {
    pub(crate) fn open(folder: &Path, db: &Path) -> io::Result<Self> {
        let dir = folder.join("account");
        let mut builder = fs::DirBuilder::new();
        #[cfg(unix)]
        std::os::unix::fs::DirBuilderExt::mode(&mut builder, 0o700);
        let fresh = match builder.create(&dir) {
            Ok(()) => true,
            Err(err)
                if err.kind() == io::ErrorKind::AlreadyExists
                    && fs::symlink_metadata(&dir)?.is_dir() =>
            {
                false
            }
            Err(_) => return Err(storage_error()),
        };
        let mut options = OpenOptions::new();
        #[cfg(unix)]
        std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
        let lock = options
            .read(true)
            .write(true)
            .create(true)
            .truncate(false)
            .open(dir.join("owner.lock"))?;
        lock.try_lock()
            .map_err(|_| io::Error::new(io::ErrorKind::WouldBlock, BUSY))?;
        let path = dir.join("profile.json");
        let profile = match fs::symlink_metadata(&path) {
            Ok(meta) if meta.is_file() && meta.len() <= 4096 => {
                let profile = serde_json::from_reader(File::open(&path)?.take(4097))
                    .map_err(|_| storage_error())?;
                if let Profile::Owner {
                    email, verifier, ..
                } = &profile
                {
                    if normalize_email(email).as_ref() != Some(email) {
                        return Err(storage_error());
                    }
                    parse_verifier(verifier).map_err(|_| storage_error())?;
                }
                profile
            }
            Err(err) if err.kind() == io::ErrorKind::NotFound => {
                let initial = if existing_calendar(db)? {
                    // A missing owner file is not a new migration.
                    if !fresh {
                        return Err(storage_error());
                    }
                    Profile::Legacy
                } else {
                    Profile::Signup
                };
                // This marker must be on disk before setup creates SQLite.
                initial.persist(&path)?;
                initial
            }
            _ => return Err(storage_error()),
        };
        Ok(Self(Arc::new(Inner {
            path,
            profile: Mutex::new(profile),
            _lock: lock,
        })))
    }

    fn profile(&self) -> Result<MutexGuard<'_, Profile>, &'static str> {
        self.0.profile.try_lock().map_err(|err| match err {
            TryLockError::WouldBlock => BUSY,
            TryLockError::Poisoned(_) => STORAGE,
        })
    }

    fn change(&self, update: impl FnOnce(&Profile) -> Result<Profile, &'static str>) -> Response {
        let mut current = self.profile()?;
        let next = update(&current)?;
        next.persist(&self.0.path).map_err(|_| STORAGE)?;
        *current = next;
        Ok(current.status())
    }

    fn authenticate(&self, register: bool, input: &str, password: &str) -> Response {
        let email = normalize_email(input).ok_or(INVALID)?;
        if !valid_password(password) {
            return Err(INVALID);
        }
        self.change(|profile| {
            let verifier = match (register, profile) {
                (true, Profile::Signup | Profile::Legacy) => {
                    let mut random = [0; 16];
                    getrandom::fill(&mut random).map_err(|_| STORAGE)?;
                    let salt = SaltString::encode_b64(&random).map_err(|_| STORAGE)?;
                    Argon2::default()
                        .hash_password(password.as_bytes(), &salt)
                        .map_err(|_| STORAGE)?
                        .to_string()
                }
                (
                    false,
                    Profile::Owner {
                        email: owner,
                        verifier,
                        active: false,
                    },
                ) => {
                    let hash = parse_verifier(verifier)?;
                    Argon2::default()
                        .verify_password(password.as_bytes(), &hash)
                        .map_err(|_| INVALID)?;
                    if owner != &email {
                        return Err(INVALID);
                    }
                    verifier.clone()
                }
                _ => return Err(LOCKED),
            };
            Ok(Profile::Owner {
                email,
                verifier,
                active: true,
            })
        })
    }

    fn logout(&self) -> Response {
        self.change(|profile| match profile {
            Profile::Owner {
                email,
                verifier,
                active: true,
            } => Ok(Profile::Owner {
                email: email.clone(),
                verifier: verifier.clone(),
                active: false,
            }),
            _ => Err(LOCKED),
        })
    }
}

pub(crate) fn allowed(account: &Account) -> bool {
    account
        .profile()
        .is_ok_and(|p| matches!(*p, Profile::Legacy | Profile::Owner { active: true, .. }))
}

// Opening a profile can fail while a volume is unavailable or another
// process is holding the lock. Keep the shell alive so "Try again" can
// retry the same profile. Do not publish the owner until SQLite is ready.
#[derive(Default)]
pub(crate) struct Startup(Mutex<()>);

fn open_workspace(folder: &Path) -> Result<(Account, crate::CalendarDb), &'static str> {
    fs::create_dir_all(folder).map_err(|_| STORAGE)?;
    let db = folder.join("calendar.sqlite3");
    let account = Account::open(folder, &db).map_err(|err| {
        if err.kind() == io::ErrorKind::WouldBlock {
            BUSY
        } else {
            STORAGE
        }
    })?;
    let signup = matches!(*account.profile()?, Profile::Signup);
    let mut flags = OpenFlags::SQLITE_OPEN_READ_WRITE;
    // Never "recover" an existing owner into a blank calendar if the
    // database was moved or temporarily cannot be read.
    if !signup {
        if !existing_calendar(&db).map_err(|_| STORAGE)? {
            return Err(STORAGE);
        }
    } else {
        flags |= OpenFlags::SQLITE_OPEN_CREATE;
    }
    let conn = Connection::open_with_flags(db, flags).map_err(|_| STORAGE)?;
    crate::init(&conn).map_err(|_| STORAGE)?;
    Ok((account, crate::CalendarDb(Mutex::new(conn))))
}

pub(crate) fn profile_folder(app: &tauri::AppHandle) -> Result<PathBuf, &'static str> {
    let folder = app.path().app_local_data_dir().map_err(|_| STORAGE)?;
    #[cfg(debug_assertions)]
    let folder = folder.join("development");
    Ok(folder)
}

#[tauri::command]
pub(crate) async fn account_status(app: tauri::AppHandle) -> Response {
    tauri::async_runtime::spawn_blocking(move || {
        let startup = app.state::<Startup>();
        let _init = startup.0.lock().map_err(|_| STORAGE)?;
        if let Some(account) = app.try_state::<Account>() {
            return Ok(account.profile()?.status());
        }
        let (account, db) = open_workspace(&profile_folder(&app)?)?;
        let status = account.profile()?.status();
        app.manage(db);
        app.manage(account);
        Ok(status)
    })
    .await
    .map_err(|_| STORAGE)?
}

async fn authenticate(
    account: Account,
    register: bool,
    email: String,
    password: Zeroizing<String>,
) -> Response {
    tauri::async_runtime::spawn_blocking(move || account.authenticate(register, &email, &password))
        .await
        .map_err(|_| STORAGE)?
}

#[tauri::command]
pub(crate) async fn account_register(
    account: State<'_, Account>,
    email: String,
    password: Zeroizing<String>,
) -> Response {
    authenticate(account.inner().clone(), true, email, password).await
}

#[tauri::command]
pub(crate) async fn account_login(
    account: State<'_, Account>,
    email: String,
    password: Zeroizing<String>,
) -> Response {
    authenticate(account.inner().clone(), false, email, password).await
}

#[tauri::command]
pub(crate) fn account_logout(account: State<'_, Account>) -> Response {
    account.logout()
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;
    const EMAIL: &str = "person@example.org";
    const PASSWORD: &str = "local sample password";

    fn status(account: &Account) -> Status {
        account.profile().unwrap().status()
    }

    fn calendar(path: &Path) {
        let connection = Connection::open(path).unwrap();
        crate::init(&connection).unwrap();
    }

    #[test]
    fn new_install_does_not_turn_into_legacy_after_calendar_creation() {
        let home = tempdir().unwrap();
        let db = home.path().join("calendar.sqlite3");
        let account = Account::open(home.path(), &db).unwrap();
        assert!(!db.exists());
        assert_eq!(status(&account).phase, "signup");
        assert!(!allowed(&account));
        assert_eq!(account.authenticate(false, EMAIL, PASSWORD), Err(LOCKED));
        calendar(&db);
        drop(account);
        let reopened = Account::open(home.path(), &db).unwrap();
        assert_eq!(status(&reopened).phase, "signup");
        assert!(!allowed(&reopened));
    }

    #[test]
    fn only_a_mellorin_calendar_is_legacy_and_can_be_claimed_once() {
        let home = tempdir().unwrap();
        let db = home.path().join("calendar.sqlite3");
        calendar(&db);
        let account = Account::open(home.path(), &db).unwrap();
        assert_eq!(status(&account).phase, "legacy");
        assert!(allowed(&account));
        assert_eq!(account.logout(), Err(LOCKED));
        account.authenticate(true, EMAIL, PASSWORD).unwrap();
        assert_eq!(
            account.authenticate(true, "other@example.org", PASSWORD),
            Err(LOCKED)
        );
        let other = tempdir().unwrap();
        let unrelated = other.path().join("calendar.sqlite3");
        Connection::open(&unrelated)
            .unwrap()
            .execute_batch("CREATE TABLE unrelated(a INTEGER)")
            .unwrap();
        assert_eq!(
            status(&Account::open(other.path(), &unrelated).unwrap()).phase,
            "signup"
        );
    }

    #[test]
    fn local_sign_in_is_remembered_until_logout_and_only_status_crosses_ipc() {
        let home = tempdir().unwrap();
        let db = home.path().join("calendar.sqlite3");
        let open = || Account::open(home.path(), &db).unwrap();
        let account = open();
        let active = account
            .authenticate(true, " Person@Example.org ", PASSWORD)
            .unwrap();
        assert_eq!(
            serde_json::to_value(&active).unwrap(),
            serde_json::json!({"phase":"active","email":EMAIL})
        );
        let record = fs::read_to_string(&account.0.path).unwrap();
        assert!(!record.contains(PASSWORD));
        assert!(record.contains("$argon2id$v=19$"));
        assert!(allowed(&account));
        drop(account);
        let account = open();
        assert_eq!(status(&account), active);
        assert!(allowed(&account));
        assert_eq!(account.logout().unwrap().phase, "login");
        assert!(!allowed(&account));
        drop(account);
        let account = open();
        assert_eq!(status(&account).phase, "login");
        assert!(!allowed(&account));
        assert_eq!(
            account.authenticate(false, EMAIL, "wrong sample password"),
            Err(INVALID)
        );
        assert_eq!(
            account.authenticate(false, "other@example.org", PASSWORD),
            Err(INVALID)
        );
        assert_eq!(account.authenticate(true, EMAIL, PASSWORD), Err(LOCKED));
        assert!(!allowed(&account));
        assert_eq!(
            account.authenticate(false, EMAIL, PASSWORD).unwrap(),
            active
        );
        assert!(allowed(&account));
    }

    #[test]
    fn validation_and_busy_errors_leave_the_profile_untouched() {
        let home = tempdir().unwrap();
        let db = home.path().join("calendar.sqlite3");
        let account = Account::open(home.path(), &db).unwrap();
        for email in [
            "",
            "a@b",
            "a@@b.org",
            "space here@example.org",
            "person@.org",
        ] {
            assert_eq!(account.authenticate(true, email, PASSWORD), Err(INVALID));
        }
        for password in ["", "short", "        ", &"a".repeat(1025)] {
            assert_eq!(account.authenticate(true, EMAIL, password), Err(INVALID));
        }
        let guard = account.profile().unwrap();
        assert_eq!(account.authenticate(true, EMAIL, PASSWORD), Err(BUSY));
        assert!(Account::open(home.path(), &db).is_err());
        drop(guard);
        assert_eq!(status(&account).phase, "signup");
    }

    #[test]
    fn malformed_or_missing_owner_does_not_silently_grant_legacy_access() {
        let home = tempdir().unwrap();
        let db = home.path().join("calendar.sqlite3");
        let account = Account::open(home.path(), &db).unwrap();
        let path = account.0.path.clone();
        calendar(&db);
        drop(account);
        fs::write(
            &path,
            br#"{"state":"owner","email":"person@example.org","verifier":"broken","active":true}"#,
        )
        .unwrap();
        assert!(Account::open(home.path(), &db).is_err());
        fs::rename(&path, home.path().join("damaged")).unwrap();
        assert!(Account::open(home.path(), &db).is_err());
    }

    #[test]
    fn unavailable_calendar_retries_without_creating_a_blank_replacement() {
        let home = tempdir().unwrap();
        let db = home.path().join("calendar.sqlite3");
        let open = || open_workspace(home.path());
        let (account, calendar) = open().unwrap();
        assert_eq!(open().err(), Some(BUSY));
        account.authenticate(true, EMAIL, PASSWORD).unwrap();
        let revision = 27;
        calendar
            .0
            .lock()
            .unwrap()
            .execute("UPDATE meta SET revision = ?1", [revision])
            .unwrap();
        drop((account, calendar));

        let unavailable = home.path().join("held");
        fs::rename(&db, &unavailable).unwrap();
        assert_eq!(open().err(), Some(STORAGE));
        assert!(!db.exists());
        fs::rename(&unavailable, &db).unwrap();
        let (owner, calendar) = open().unwrap();
        assert_eq!(status(&owner).phase, "active");
        assert_eq!(
            crate::revision(&calendar.0.lock().unwrap()).unwrap(),
            revision
        );
    }

    #[test]
    fn owner_files_are_private_and_equal_passwords_get_independent_salts() {
        fn stored() -> String {
            let home = tempdir().unwrap();
            let account =
                Account::open(home.path(), &home.path().join("calendar.sqlite3")).unwrap();
            account.authenticate(true, EMAIL, PASSWORD).unwrap();
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                let path = &account.0.path;
                assert_eq!(
                    fs::metadata(path).unwrap().permissions().mode() & 0o777,
                    0o600
                );
                assert_eq!(
                    fs::metadata(path.parent().unwrap())
                        .unwrap()
                        .permissions()
                        .mode()
                        & 0o777,
                    0o700
                );
            }
            fs::read_to_string(&account.0.path).unwrap()
        }
        assert!(stored() != stored());
    }
}
