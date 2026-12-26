import type { Migrations } from "@repo/module/runtime";

/** Money is whole smallest units with the currency beside it. Times are milliseconds since 1970. */
export const migrations: Migrations = [
  [
    /* Starts the name of everything that this site asks a provider for, because two sites can share
       an account. A restored backup brings the same one back. */
    `CREATE TABLE payments_site (tag TEXT NOT NULL) STRICT`,
    `INSERT INTO payments_site VALUES (lower(hex(randomblob(4))))`,

    /* One row for each payment as the site sees it. `price` is what it costs, and `amount` what
       this payment charges, which is less when unused time was taken off. `first_price` is what a
       plan costs the first time, if that is another amount. `terms` counts how often
       what is sold or its price changed, so that nobody pays for something else than they saw. `deal` is what a payment
       for a plan pays: which time, and which older plans stop. */
    `CREATE TABLE payments (
      id TEXT PRIMARY KEY, purchase TEXT, extension TEXT, secret TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL, price INTEGER NOT NULL CHECK (price >= 0),
      first_price INTEGER CHECK (first_price >= 0), amount INTEGER NOT NULL CHECK (amount >= 0), currency TEXT NOT NULL,
      credit INTEGER NOT NULL DEFAULT 0 CHECK (credit >= 0), terms INTEGER NOT NULL DEFAULT 0,
      refunded INTEGER NOT NULL DEFAULT 0 CHECK (refunded BETWEEN 0 AND amount),
      creates TEXT NOT NULL, held_until INTEGER,
      opens TEXT, opens_until INTEGER, every TEXT CHECK (every IN ('month', 'year')),
      for_collection TEXT, for_id TEXT, once TEXT,
      buyer_name TEXT, buyer_email TEXT, account_id TEXT, guest TEXT,
      metadata TEXT NOT NULL, return_to TEXT NOT NULL, came_from TEXT NOT NULL,
      language TEXT NOT NULL,
      state TEXT NOT NULL CHECK (state IN ('open', 'waiting', 'processing', 'paid', 'closed')),
      failed_at INTEGER, closed_because TEXT CHECK (closed_because IN ('other_buyer',
        'started_another', 'not_needed', 'cancelled', 'failed', 'record_deleted',
        'account_deleted', 'forgotten')),
      cancelled_at INTEGER, subscription_id TEXT,
      renewal INTEGER NOT NULL DEFAULT 0, deal TEXT, paid_by TEXT,
      created_at INTEGER NOT NULL, paid_at INTEGER, version INTEGER NOT NULL DEFAULT 0,
      CHECK ((state = 'closed') = (closed_because IS NOT NULL))) STRICT`,
    `CREATE UNIQUE INDEX payments_open_once ON payments (purchase) WHERE state = 'open'`,
    `CREATE INDEX payments_of_purchase ON payments (purchase) WHERE purchase IS NOT NULL`,
    `CREATE INDEX payments_of_account ON payments (account_id, created_at)`,
    `CREATE INDEX payments_of_guest ON payments (guest) WHERE guest IS NOT NULL`,
    `CREATE INDEX payments_of_email ON payments (lower(buyer_email))`,
    `CREATE INDEX payments_for ON payments (for_collection, for_id)`,
    `CREATE INDEX payments_of_subscription ON payments (subscription_id, created_at)`,
    `CREATE INDEX payments_latest ON payments (coalesce(paid_at, created_at), id)`,
    `CREATE INDEX payments_bills ON payments (coalesce(paid_at, created_at), id)
      WHERE state = 'open' AND (for_id IS NOT NULL OR renewal = 1)`,
    `CREATE INDEX payments_failed ON payments (coalesce(paid_at, created_at), id)
      WHERE failed_at IS NOT NULL`,
    `CREATE INDEX payments_refunded ON payments (coalesce(paid_at, created_at), id)
      WHERE refunded > 0`,
    `CREATE INDEX payments_arrived ON payments (paid_at, id) WHERE state = 'paid'`,

    /* The records that a payment created, until they are gone. */
    `CREATE TABLE payments_created (
      payment_id TEXT NOT NULL, collection TEXT NOT NULL, record_id TEXT NOT NULL,
      PRIMARY KEY (collection, record_id)) STRICT, WITHOUT ROWID`,
    `CREATE INDEX payments_created_by ON payments_created (payment_id)`,

    /* Who has which money. `source` is the payment whose card or account it came from. Taking unused
       time off a new plan moves money here, and nothing else does except a refund. */
    `CREATE TABLE payments_holdings (
      payment_id TEXT NOT NULL, source TEXT NOT NULL, amount INTEGER NOT NULL CHECK (amount >= 0),
      PRIMARY KEY (payment_id, source)) STRICT, WITHOUT ROWID`,
    `CREATE INDEX payments_holdings_source ON payments_holdings (source)`,

    /* What was asked of a provider. `id` is our name for it, and `asked` the question as it was.
       Pakshi looks at each one until it is paid or failed. */
    `CREATE TABLE payments_attempts (
      id TEXT PRIMARY KEY, payment_id TEXT, subscription_id TEXT,
      kind TEXT NOT NULL CHECK (kind IN ('checkout', 'charge', 'card')), number INTEGER NOT NULL,
      provider TEXT NOT NULL, account TEXT NOT NULL,
      amount INTEGER NOT NULL, currency TEXT NOT NULL, asked TEXT NOT NULL, deal TEXT,
      terms INTEGER NOT NULL,
      state TEXT NOT NULL
        CHECK (state IN ('asked', 'open', 'processing', 'paid', 'failed', 'late')),
      theirs TEXT, reference TEXT,
      expires_at INTEGER, look_at INTEGER, looks INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL, paid_at INTEGER, failed_at INTEGER,
      CHECK ((state IN ('paid', 'failed')) = (look_at IS NULL))) STRICT`,
    `CREATE INDEX payments_attempts_of ON payments_attempts (payment_id)`,
    `CREATE INDEX payments_attempts_paid ON payments_attempts (paid_at) WHERE state = 'paid'`,
    `CREATE INDEX payments_attempts_due ON payments_attempts (look_at) WHERE look_at IS NOT NULL`,
    `CREATE INDEX payments_attempts_reference ON payments_attempts (reference)
      WHERE reference IS NOT NULL`,

    /* What a buyer pays for again and again. The end of each period is counted from `counted_from`. While it
       waits for older plans to end, they name it in `replaced_by`, and `starts_at` says when. */
    `CREATE TABLE payments_subscriptions (
      id TEXT PRIMARY KEY, extension TEXT, secret TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL, price INTEGER NOT NULL, currency TEXT NOT NULL,
      every TEXT NOT NULL CHECK (every IN ('month', 'year')), opens TEXT,
      record_collection TEXT, record_id TEXT, made_record INTEGER NOT NULL DEFAULT 0,
      buyer_name TEXT, buyer_email TEXT, account_id TEXT, guest TEXT, metadata TEXT NOT NULL,
      language TEXT NOT NULL, return_to TEXT NOT NULL,
      state TEXT NOT NULL CHECK (state IN ('waiting', 'active', 'ended', 'replaced')),
      renews INTEGER NOT NULL DEFAULT 1, starts_at INTEGER NOT NULL,
      counted_from INTEGER NOT NULL, periods INTEGER NOT NULL,
      paid_from INTEGER NOT NULL, paid_until INTEGER NOT NULL,
      last_payment TEXT, next_payment TEXT, provider TEXT, account TEXT, method TEXT,
      failed_at INTEGER, failures INTEGER NOT NULL DEFAULT 0, reminders INTEGER NOT NULL DEFAULT 0,
      needs_buyer INTEGER NOT NULL DEFAULT 0,
      replaced_by TEXT, changing TEXT,
      ended_because TEXT CHECK (ended_because IN ('refunded', 'not_renewed', 'payment_failed',
        'removed')),
      ended_at INTEGER, removed TEXT,
      next_at INTEGER, created_at INTEGER NOT NULL, version INTEGER NOT NULL DEFAULT 0,
      CHECK ((state = 'ended') = (ended_because IS NOT NULL))) STRICT`,
    `CREATE INDEX payments_subscriptions_account ON payments_subscriptions (account_id)`,
    `CREATE INDEX payments_subscriptions_email ON payments_subscriptions (lower(buyer_email))`,
    `CREATE INDEX payments_subscriptions_latest ON payments_subscriptions (created_at, id)`,
    `CREATE INDEX payments_subscriptions_failing ON payments_subscriptions (created_at, id)
      WHERE failed_at IS NOT NULL`,
    `CREATE INDEX payments_subscriptions_record
      ON payments_subscriptions (record_collection, record_id)`,
    `CREATE INDEX payments_subscriptions_last_payment ON payments_subscriptions (last_payment)
      WHERE last_payment IS NOT NULL`,
    `CREATE INDEX payments_subscriptions_replaced ON payments_subscriptions (replaced_by)
      WHERE replaced_by IS NOT NULL`,
    `CREATE INDEX payments_subscriptions_due ON payments_subscriptions (next_at)
      WHERE next_at IS NOT NULL`,

    /* The cards that a provider keeps for this site, until it was told to forget them. */
    `CREATE TABLE payments_cards (
      method TEXT NOT NULL, provider TEXT NOT NULL, account TEXT NOT NULL,
      PRIMARY KEY (method, provider, account)) STRICT, WITHOUT ROWID`,

    /* Nothing uses it any more, and a migration only adds. */
    `CREATE TABLE payments_gone (collection TEXT NOT NULL, id TEXT NOT NULL) STRICT`,

    /* Money on its way back. `id` is our name for it, or the provider's own if we didn't ask. */
    `CREATE TABLE payments_refunds (
      id TEXT PRIMARY KEY, request TEXT NOT NULL, payment_id TEXT NOT NULL, source TEXT NOT NULL,
      attempt_id TEXT NOT NULL, amount INTEGER NOT NULL, currency TEXT NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('asked', 'undelivered', 'dispute', 'dashboard')),
      cause TEXT NOT NULL, target TEXT, once TEXT, asked INTEGER,
      state TEXT NOT NULL CHECK (state IN ('asked', 'processing', 'done', 'failed', 'by_hand')),
      name TEXT NOT NULL, tries INTEGER NOT NULL DEFAULT 0,
      look_at INTEGER, created_at INTEGER NOT NULL, done_at INTEGER) STRICT`,
    `CREATE INDEX payments_refunds_created ON payments_refunds (created_at)`,
    `CREATE INDEX payments_refunds_source ON payments_refunds (source)`,
    `CREATE INDEX payments_refunds_attempt ON payments_refunds (attempt_id)`,
    `CREATE INDEX payments_refunds_once ON payments_refunds (target, once) WHERE once IS NOT NULL`,
    `CREATE INDEX payments_refunds_due ON payments_refunds (look_at) WHERE look_at IS NOT NULL`,

    /* What the site and the buyer still have to hear. */
    `CREATE TABLE payments_news (
      id TEXT PRIMARY KEY, what TEXT NOT NULL, payment_id TEXT, subscription_id TEXT,
      details TEXT NOT NULL, created_at INTEGER NOT NULL, told_at INTEGER) STRICT`,
    `CREATE INDEX payments_news_untold ON payments_news (created_at) WHERE told_at IS NULL`,

    /* What happened, as `story.ts` names it. Staff read it in words. */
    `CREATE TABLE payments_story (
      number INTEGER PRIMARY KEY, payment_id TEXT, subscription_id TEXT, at INTEGER NOT NULL,
      note TEXT NOT NULL) STRICT`,
    `CREATE INDEX payments_story_payment ON payments_story (payment_id)`,
    `CREATE INDEX payments_story_subscription ON payments_story (subscription_id)`,

    /* What only a person can decide. `about` names the problem, so that it is there once. */
    `CREATE TABLE payments_attention (
      about TEXT PRIMARY KEY, payment_id TEXT, subscription_id TEXT, alert TEXT NOT NULL,
      at INTEGER NOT NULL, solved_at INTEGER) STRICT`,
    `CREATE INDEX payments_attention_open ON payments_attention (at) WHERE solved_at IS NULL`,

    /* Messages that a provider couldn't open yet. */
    `CREATE TABLE payments_notices (
      id TEXT PRIMARY KEY, provider TEXT NOT NULL, headers TEXT NOT NULL, body TEXT NOT NULL,
      tries INTEGER NOT NULL DEFAULT 0, arrived_at INTEGER NOT NULL) STRICT`,

    /* The webhook that Pakshi made at a provider, and the secret that signs its notices. */
    `CREATE TABLE payments_webhooks (
      provider TEXT NOT NULL, account TEXT NOT NULL, id TEXT NOT NULL, url TEXT NOT NULL,
      secret TEXT NOT NULL,
      PRIMARY KEY (provider, account)) STRICT, WITHOUT ROWID`,

    /* Until when Pakshi's books were compared with those of each provider. */
    `CREATE TABLE payments_compared (
      provider TEXT NOT NULL, account TEXT NOT NULL, until INTEGER NOT NULL,
      PRIMARY KEY (provider, account)) STRICT, WITHOUT ROWID`,
  ],
  [
    /* A sale of several things, and the ID of the order of the shop that a payment is for. */
    `ALTER TABLE payments ADD COLUMN lines TEXT NOT NULL DEFAULT '[]'`,
    `ALTER TABLE payments ADD COLUMN goods TEXT`,
    `CREATE INDEX payments_of_goods ON payments (goods) WHERE goods IS NOT NULL`,
  ],
  [
    /* A notice can have nothing but the provider's own ID for a checkout. */
    `CREATE INDEX payments_attempts_theirs ON payments_attempts (theirs) WHERE theirs IS NOT NULL`,
    /* Where the buyer pays, as the provider said it when it opened the checkout. */
    `ALTER TABLE payments_attempts ADD COLUMN page TEXT`,
  ],
  [
    /* When the books count a refund. */
    `ALTER TABLE payments_refunds ADD COLUMN counts_at INTEGER`,
    `CREATE INDEX payments_refunds_counted ON payments_refunds (counts_at)
      WHERE counts_at IS NOT NULL`,
    /* How often a bank refused it, apart from how often Pakshi looked. */
    `ALTER TABLE payments_refunds ADD COLUMN failures INTEGER NOT NULL DEFAULT 0`,
    /* Where money from outside was taken off, for when a dispute brings it back. */
    `ALTER TABLE payments_refunds ADD COLUMN took TEXT NOT NULL DEFAULT '[]'`,
    /* A plan that waits until staff have decided about its money. */
    `ALTER TABLE payments_subscriptions ADD COLUMN paused INTEGER NOT NULL DEFAULT 0`,
  ],
  [
    /* Where the buyer is, for the tax and the invoice, if the site or the buyer said it. */
    `ALTER TABLE payments ADD COLUMN buyer_place TEXT`,
    `ALTER TABLE payments_subscriptions ADD COLUMN buyer_place TEXT`,
    /* What the tax office calls the thing, for the invoice. */
    `ALTER TABLE payments ADD COLUMN tax_code TEXT`,
    `ALTER TABLE payments_subscriptions ADD COLUMN tax_code TEXT`,
  ],
  [
    /* The name of a bill that a person wrote, for nothing that the site sells itself. */
    `ALTER TABLE payments ADD COLUMN bill TEXT`,
    /* It takes the place of `payments_bills`, which stays because a migration only adds. */
    `CREATE INDEX payments_open_bills ON payments (coalesce(paid_at, created_at), id)
      WHERE state = 'open' AND (for_id IS NOT NULL OR renewal = 1 OR bill IS NOT NULL)`,
    `ALTER TABLE payments ADD COLUMN mistaken INTEGER NOT NULL DEFAULT 0`,
    `ALTER TABLE payments ADD COLUMN instead TEXT`,
    `ALTER TABLE payments_subscriptions ADD COLUMN owed_since INTEGER`,
  ],
  [
    /* Who agreed to pay. The payment gets its buyer from here once the money is there. */
    `ALTER TABLE payments_attempts ADD COLUMN payer TEXT`,
    `CREATE INDEX payments_attempts_of_guest ON payments_attempts (payer ->> 'guest')
      WHERE payer ->> 'guest' IS NOT NULL`,
    `CREATE INDEX payments_attempts_of_account ON payments_attempts (payer ->> 'accountId')
      WHERE payer ->> 'accountId' IS NOT NULL`,
  ],
  [
    /* Whether the name was written for this sale. Any other is from the account of the buyer. */
    `ALTER TABLE payments ADD COLUMN name_is_given INTEGER NOT NULL DEFAULT 0`,
    `ALTER TABLE payments_subscriptions ADD COLUMN name_is_given INTEGER NOT NULL DEFAULT 0`,
  ],
  [
    /* How often it comes back. The column `every` knows only months and years, and a migration can't
       teach it more, so it has the nearer one of the two for an older Runtime. */
    `ALTER TABLE payments ADD COLUMN span TEXT`,
    `ALTER TABLE payments_subscriptions ADD COLUMN span TEXT`,
    /* A price in parts. After `times` payments it is all paid. */
    `ALTER TABLE payments ADD COLUMN times INTEGER`,
    `ALTER TABLE payments_subscriptions ADD COLUMN times INTEGER`,
    `ALTER TABLE payments_subscriptions ADD COLUMN times_paid INTEGER NOT NULL DEFAULT 0`,
    /* The buyer gets an email before the next charge, because they may have forgotten it by then. */
    `ALTER TABLE payments_subscriptions ADD COLUMN warns INTEGER NOT NULL DEFAULT 0`,
    `ALTER TABLE payments_subscriptions ADD COLUMN paused_until INTEGER`,
  ],
  [
    /* The last day to pay a bill, and when its buyer hears of it again. */
    `ALTER TABLE payments ADD COLUMN due_on TEXT`,
    `ALTER TABLE payments ADD COLUMN remind_at INTEGER`,
    `CREATE INDEX payments_to_remind ON payments (remind_at) WHERE remind_at IS NOT NULL`,
  ],
  [
    /* What was in each payout to the owner's bank account, by the provider's own names. */
    `CREATE TABLE payments_settled (
      provider TEXT NOT NULL, account TEXT NOT NULL, id TEXT NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('payment', 'back', 'other')), payment TEXT, refund TEXT,
      amount INTEGER NOT NULL, fee INTEGER NOT NULL, currency TEXT NOT NULL, title TEXT,
      payout TEXT NOT NULL, paid_out_at INTEGER NOT NULL,
      PRIMARY KEY (provider, account, id)) STRICT, WITHOUT ROWID`,
    `CREATE INDEX payments_settled_payment ON payments_settled (payment) WHERE payment IS NOT NULL`,
    `CREATE INDEX payments_settled_at ON payments_settled (paid_out_at)`,
    `ALTER TABLE payments_compared ADD COLUMN payouts_until INTEGER`,
  ],
  [
    /* The name of what is paid in parts for a record. A membership has none. */
    `ALTER TABLE payments_subscriptions ADD COLUMN once TEXT`,
  ],
  [
    /* Nobody knows yet what the buyer reads, so the page for paying takes the language of the browser. */
    `ALTER TABLE payments ADD COLUMN follows_browser INTEGER NOT NULL DEFAULT 0`,
  ],
];
