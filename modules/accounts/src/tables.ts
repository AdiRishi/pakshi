import { textIndex } from "@repo/fields";
import type { Migrations } from "@repo/module/runtime";

export const migrations: Migrations = [
  [
    /*
     * Everybody whom the site knows, also somebody who only ordered. Those with `may_sign_in` have an
     * account. `email_proven` says that they have read an email there, and `joined_at` when they first
     * signed in. Somebody with `unfinished_since` has proven their address and still has to answer the
     * site's questions. On a site for the people of some domains, one with `is_exception` can sign in
     * with any address. Nobody with `blocked_at` can. The email is in lower case, and `fields` holds the site's own fields as JSON.
     * `version` and `updated_at` are others once something is that staff see.
     */
    `CREATE TABLE accounts (
      id TEXT PRIMARY KEY, user_id TEXT UNIQUE, email TEXT, name TEXT, phone TEXT, language TEXT,
      fields TEXT NOT NULL DEFAULT '{}',
      email_proven INTEGER NOT NULL DEFAULT 0 CHECK (email_proven IN (0, 1)),
      may_sign_in INTEGER NOT NULL DEFAULT 0 CHECK (may_sign_in IN (0, 1)),
      is_exception INTEGER NOT NULL DEFAULT 0 CHECK (is_exception IN (0, 1)), blocked_at INTEGER,
      joined_at INTEGER, invited_at INTEGER, unfinished_since INTEGER,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1,
      folded TEXT NOT NULL DEFAULT '{}',
      CHECK (may_sign_in = 0 OR email IS NOT NULL OR user_id IS NOT NULL)) STRICT`,
    "CREATE UNIQUE INDEX accounts_address ON accounts (email) WHERE user_id IS NULL",
    "CREATE INDEX accounts_by_email ON accounts (email)",
    "CREATE INDEX accounts_blocked ON accounts (id, blocked_at) WHERE blocked_at IS NOT NULL",
    /* The addresses that somebody had before. An email to one of them can still fail, and an erase has
       to find it. */
    `CREATE TABLE accounts_former_addresses (
      account_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
      address TEXT NOT NULL, PRIMARY KEY (account_id, address)) STRICT, WITHOUT ROWID`,
    "CREATE INDEX accounts_former_by_address ON accounts_former_addresses (address)",
    `CREATE TABLE accounts_merged_guests (
      guest_id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
      CHECK (guest_id <> account_id)) STRICT, WITHOUT ROWID`,
    "CREATE INDEX accounts_merged_guests_of ON accounts_merged_guests (account_id)",
    /* The mailboxes of whoever is blocked. One has many addresses, and none makes a new account. */
    `CREATE TABLE accounts_blocked_inboxes (
      inbox TEXT NOT NULL,
      account_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
      PRIMARY KEY (inbox, account_id)) STRICT, WITHOUT ROWID`,
    `CREATE INDEX accounts_newest ON accounts (created_at, id)`,
    `CREATE INDEX accounts_unfinished ON accounts (unfinished_since)
      WHERE unfinished_since IS NOT NULL`,
    /*
     * Better Auth reads and writes these three, and makes a person who signs in for the first time.
     * Its times are texts. The cookie of a session is signed, so its token alone opens nothing, and a
     * code is encrypted. So nobody can sign in with a copy of the database.
     */
    `CREATE TABLE accounts_sessions (
      id TEXT PRIMARY KEY, token TEXT NOT NULL UNIQUE,
      account_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL) STRICT`,
    `CREATE INDEX accounts_sessions_of ON accounts_sessions (account_id)`,
    `CREATE INDEX accounts_sessions_expire ON accounts_sessions (expires_at)`,
    `CREATE TABLE accounts_logins (
      id TEXT PRIMARY KEY, provider TEXT NOT NULL, provider_account_id TEXT NOT NULL,
      account_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      UNIQUE (provider, provider_account_id)) STRICT`,
    `CREATE INDEX accounts_logins_of ON accounts_logins (account_id)`,
    `CREATE TABLE accounts_codes (
      id TEXT PRIMARY KEY, identifier TEXT NOT NULL, value TEXT NOT NULL,
      expires_at TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL) STRICT`,
    `CREATE INDEX accounts_codes_for ON accounts_codes (identifier)`,
    `CREATE INDEX accounts_codes_expire ON accounts_codes (expires_at)`,
    /*
     * Better Auth writes these too. `made` says in JSON where a passkey was made, so both are one
     * write. The key is the public one, so nobody can sign in with a copy of the database.
     */
    `CREATE TABLE accounts_passkeys (
      id TEXT PRIMARY KEY, made TEXT NOT NULL, public_key TEXT NOT NULL,
      account_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
      credential_id TEXT NOT NULL UNIQUE, counter INTEGER NOT NULL, device_type TEXT NOT NULL,
      backed_up INTEGER NOT NULL, transports TEXT, created_at TEXT NOT NULL, aaguid TEXT) STRICT`,
    `CREATE INDEX accounts_passkeys_of ON accounts_passkeys (account_id)`,
    /* Marks of the browsers and networks from which somebody has signed in. Whoever comes from one of
       them still gets a code after strangers have asked for too many. */
    `CREATE TABLE accounts_places (
      account_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
      place TEXT NOT NULL, last_at INTEGER NOT NULL,
      PRIMARY KEY (account_id, place)) STRICT, WITHOUT ROWID`,
    `CREATE INDEX accounts_places_last_at ON accounts_places (last_at)`,
    /* The codes of the last day that nobody has typed. "mark" is of the address and of the browser that
       asked, and "network" of its network, so nobody can read them. */
    `CREATE TABLE accounts_open_codes (
      id TEXT PRIMARY KEY, mark TEXT NOT NULL, network TEXT NOT NULL,
      asked_at INTEGER NOT NULL) STRICT, WITHOUT ROWID`,
    `CREATE INDEX accounts_open_codes_asked_at ON accounts_open_codes (asked_at)`,
    `CREATE INDEX accounts_open_codes_mark ON accounts_open_codes (mark)`,
    /* Staff make them, such as "Wholesale". */
    `CREATE TABLE accounts_groups (id TEXT PRIMARY KEY, name TEXT NOT NULL) STRICT, WITHOUT ROWID`,
    `CREATE TABLE accounts_in_groups (
      group_id TEXT NOT NULL REFERENCES accounts_groups (id) ON DELETE CASCADE,
      account_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
      PRIMARY KEY (group_id, account_id)) STRICT, WITHOUT ROWID`,
    `CREATE INDEX accounts_in_groups_of ON accounts_in_groups (account_id)`,
    "CREATE INDEX accounts_to_index ON accounts (id) WHERE folded = '{}'",
    ...textIndex("accounts"),
    "CREATE TABLE accounts_erased (id TEXT PRIMARY KEY) STRICT, WITHOUT ROWID",
  ],
];
