import type { Migrations } from "@repo/module/runtime";

export const migrations: Migrations = [
  [
    // Sites sharing a provider account need distinct request ID prefixes that survive restores.
    `CREATE TABLE payments_site (tag TEXT NOT NULL) STRICT`,
    `INSERT INTO payments_site VALUES (lower(hex(randomblob(4))))`,

    // Credit for unused time can reduce the amount charged below the price.
    `CREATE TABLE payments (
      id TEXT PRIMARY KEY, purchase TEXT, extension TEXT, secret TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL, price INTEGER NOT NULL CHECK (price >= 0),
      first_price INTEGER CHECK (first_price >= 0),
      amount INTEGER NOT NULL CHECK (amount >= 0), currency TEXT NOT NULL,
      credit INTEGER NOT NULL DEFAULT 0 CHECK (credit >= 0),
      terms TEXT NOT NULL,
      refunded INTEGER NOT NULL DEFAULT 0 CHECK (refunded BETWEEN 0 AND amount),
      creates TEXT NOT NULL, held_until INTEGER,
      opens TEXT, opens_until INTEGER, every TEXT CHECK (every IN ('week', 'month', 'quarter', 'year')),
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
      lines TEXT NOT NULL DEFAULT '[]', goods TEXT, buyer_place TEXT, billing TEXT, tax_code TEXT, tax TEXT,
      bill TEXT, mistaken INTEGER NOT NULL DEFAULT 0, instead TEXT,
      name_is_given INTEGER NOT NULL DEFAULT 0,
      times INTEGER CHECK (times IS NULL OR (every IS NOT NULL AND times >= 2)),
      due_on TEXT, remind_at INTEGER, follows_browser INTEGER NOT NULL DEFAULT 0,
      CHECK ((state = 'closed') = (closed_because IS NOT NULL))) STRICT`,
    `CREATE UNIQUE INDEX payments_open_once ON payments (purchase) WHERE state = 'open'`,
    `CREATE INDEX payments_of_purchase ON payments (purchase) WHERE purchase IS NOT NULL`,
    `CREATE INDEX payments_of_account ON payments (account_id, created_at)`,
    `CREATE INDEX payments_of_guest ON payments (guest) WHERE guest IS NOT NULL`,
    `CREATE INDEX payments_of_email ON payments (lower(buyer_email))`,
    `CREATE INDEX payments_for ON payments (for_collection, for_id)`,
    `CREATE INDEX payments_of_subscription ON payments (subscription_id, created_at)`,
    `CREATE INDEX payments_latest ON payments (coalesce(paid_at, created_at), id)`,
    `CREATE INDEX payments_failed ON payments (coalesce(paid_at, created_at), id)
      WHERE failed_at IS NOT NULL`,
    `CREATE INDEX payments_refunded ON payments (coalesce(paid_at, created_at), id)
      WHERE refunded > 0`,
    `CREATE INDEX payments_arrived ON payments (paid_at, id) WHERE state = 'paid'`,
    `CREATE INDEX payments_of_goods ON payments (goods) WHERE goods IS NOT NULL`,
    `CREATE INDEX payments_open_bills ON payments (coalesce(paid_at, created_at), id)
      WHERE state = 'open' AND (for_id IS NOT NULL OR renewal = 1 OR bill IS NOT NULL)`,
    `CREATE INDEX payments_to_remind ON payments (remind_at) WHERE remind_at IS NOT NULL`,

    `CREATE TABLE payments_created (
      payment_id TEXT NOT NULL, collection TEXT NOT NULL, record_id TEXT NOT NULL,
      PRIMARY KEY (collection, record_id)) STRICT, WITHOUT ROWID`,
    `CREATE INDEX payments_created_by ON payments_created (payment_id)`,

    // Refunds follow the original payment even when its credit moves to another plan.
    `CREATE TABLE payments_holdings (
      payment_id TEXT NOT NULL, source TEXT NOT NULL, amount INTEGER NOT NULL CHECK (amount >= 0),
      PRIMARY KEY (payment_id, source)) STRICT, WITHOUT ROWID`,
    `CREATE INDEX payments_holdings_source ON payments_holdings (source)`,

    `CREATE TABLE payments_terms (
      payment_id TEXT NOT NULL REFERENCES payments(id) ON DELETE CASCADE,
      terms TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL, tax_code TEXT, tax TEXT,
      price INTEGER NOT NULL CHECK (price >= 0), currency TEXT NOT NULL,
      first_price INTEGER CHECK (first_price IS NULL OR (every IS NOT NULL AND first_price >= 0)),
      every TEXT CHECK (every IN ('week', 'month', 'quarter', 'year')),
      times INTEGER CHECK (times IS NULL OR (every IS NOT NULL AND times >= 2)),
      opens TEXT, opens_until INTEGER,
      account_id TEXT, buyer_email TEXT,
      CHECK (account_id IS NULL OR buyer_email IS NULL),
      PRIMARY KEY (payment_id, terms)) STRICT, WITHOUT ROWID`,

    `CREATE TABLE payments_attempts (
      id TEXT PRIMARY KEY, payment_id TEXT, subscription_id TEXT,
      kind TEXT NOT NULL CHECK (kind IN ('checkout', 'charge', 'card', 'scheduled')), number INTEGER NOT NULL,
      provider TEXT NOT NULL, account TEXT NOT NULL,
      amount INTEGER NOT NULL CHECK (amount >= 0), currency TEXT NOT NULL, asked TEXT NOT NULL, deal TEXT,
      terms TEXT,
      agreement_after INTEGER CHECK (agreement_after IS NULL OR (agreement_after >= 0 AND kind IN ('checkout', 'card'))),
      state TEXT NOT NULL
        CHECK (state IN ('asked', 'open', 'processing', 'paid', 'failed', 'late')),
      theirs TEXT, reference TEXT,
      expires_at INTEGER, look_at INTEGER, looks INTEGER NOT NULL DEFAULT 0,
      silent_since INTEGER, created_at INTEGER NOT NULL, paid_at INTEGER, failed_at INTEGER, declined INTEGER NOT NULL DEFAULT 0,
      page TEXT, payer TEXT,
      CHECK ((kind = 'card') = (payment_id IS NULL) AND (payment_id IS NULL) = (terms IS NULL)),
      FOREIGN KEY (payment_id, terms) REFERENCES payments_terms(payment_id, terms),
      CHECK ((state IN ('paid', 'failed')) = (look_at IS NULL))) STRICT`,
    `CREATE INDEX payments_attempts_of ON payments_attempts (payment_id)`,
    `CREATE INDEX payments_attempts_paid ON payments_attempts (paid_at) WHERE state = 'paid'`,
    `CREATE INDEX payments_attempts_due ON payments_attempts (look_at) WHERE look_at IS NOT NULL`,
    `CREATE INDEX payments_attempts_reference ON payments_attempts (reference)
      WHERE reference IS NOT NULL`,
    `CREATE INDEX payments_attempts_theirs ON payments_attempts (theirs) WHERE theirs IS NOT NULL`,
    `CREATE INDEX payments_attempts_of_guest ON payments_attempts (payer ->> 'guest')
      WHERE payer ->> 'guest' IS NOT NULL`,
    `CREATE INDEX payments_attempts_of_account ON payments_attempts (payer ->> 'accountId')
      WHERE payer ->> 'accountId' IS NOT NULL`,

    `CREATE TABLE payments_receipts (
      provider TEXT NOT NULL, account TEXT NOT NULL, reference TEXT NOT NULL,
      attempt_id TEXT REFERENCES payments_attempts(id), scheduled_payment TEXT,
      amount INTEGER NOT NULL CHECK (amount >= 0), currency TEXT NOT NULL, paid_at INTEGER NOT NULL,
      CHECK (attempt_id IS NOT NULL OR scheduled_payment IS NOT NULL),
      PRIMARY KEY (provider, account, reference)) STRICT, WITHOUT ROWID`,
    `CREATE INDEX payments_receipts_attempt ON payments_receipts (attempt_id)`,

    `CREATE TABLE payments_subscriptions (
      id TEXT PRIMARY KEY, extension TEXT, secret TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL, price INTEGER NOT NULL, currency TEXT NOT NULL,
      every TEXT NOT NULL CHECK (every IN ('week', 'month', 'quarter', 'year')), opens TEXT,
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
      approved_by TEXT REFERENCES payments_attempts(id) CHECK (approved_by IS NULL OR method IS NOT NULL),
      schedule_zone TEXT, schedule_reference TEXT, schedule_check INTEGER, schedule_unsettled INTEGER NOT NULL,
      replaced_by TEXT, changing TEXT,
      ended_because TEXT CHECK (ended_because IN ('refunded', 'not_renewed', 'payment_failed',
        'removed')),
      ended_at INTEGER, removed TEXT,
      next_at INTEGER, created_at INTEGER NOT NULL, version INTEGER NOT NULL DEFAULT 0,
      paused INTEGER NOT NULL DEFAULT 0, buyer_place TEXT, billing TEXT, tax_code TEXT,
      owed_since INTEGER, name_is_given INTEGER NOT NULL DEFAULT 0,
      times INTEGER CHECK (times >= 2), times_paid INTEGER NOT NULL DEFAULT 0,
      warns INTEGER NOT NULL DEFAULT 0, paused_until INTEGER, once TEXT,
      CHECK (schedule_zone IS NOT NULL OR (schedule_reference IS NULL AND schedule_check IS NULL)),
      CHECK (schedule_check IS NULL OR (provider IS NOT NULL AND account IS NOT NULL AND method IS NOT NULL)),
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
    `CREATE INDEX payments_subscriptions_changing ON payments_subscriptions (changing)
      WHERE changing IS NOT NULL`,
    `CREATE INDEX payments_subscriptions_method ON payments_subscriptions (method)
      WHERE method IS NOT NULL`,
    `CREATE INDEX payments_subscriptions_replaced ON payments_subscriptions (replaced_by)
      WHERE replaced_by IS NOT NULL`,
    `CREATE INDEX payments_subscriptions_due ON payments_subscriptions (next_at)
      WHERE next_at IS NOT NULL`,

    `CREATE INDEX payments_schedules_due ON payments_subscriptions (schedule_check)
      WHERE schedule_check IS NOT NULL`,
    `CREATE UNIQUE INDEX payments_provider_schedule ON payments_subscriptions (provider, account, schedule_reference)
      WHERE schedule_reference IS NOT NULL`,

    `CREATE TABLE payments_cards (
      method TEXT NOT NULL, provider TEXT NOT NULL, account TEXT NOT NULL,
      PRIMARY KEY (method, provider, account)) STRICT, WITHOUT ROWID`,

    `CREATE TABLE payments_refund_approvals (
      id TEXT PRIMARY KEY, cause TEXT NOT NULL, at INTEGER NOT NULL) STRICT`,
    `CREATE TABLE payments_refund_requests (
      id TEXT PRIMARY KEY, approval TEXT REFERENCES payments_refund_approvals(id),
      target TEXT NOT NULL, once TEXT, terms TEXT NOT NULL, removed TEXT NOT NULL,
      UNIQUE (target, once)) STRICT`,
    `CREATE INDEX payments_requests_approval ON payments_refund_requests (approval)`,

    // A cancellation without money has no source or route.
    `CREATE TABLE payments_refund_parts (
      request TEXT NOT NULL REFERENCES payments_refund_requests(id), payment_id TEXT NOT NULL,
      source TEXT, attempt_id TEXT, amount INTEGER NOT NULL, currency TEXT NOT NULL,
      CHECK ((amount = 0 AND source IS NULL AND attempt_id IS NULL) OR
             (amount > 0 AND source IS NOT NULL AND attempt_id IS NOT NULL)),
      UNIQUE (request, payment_id, source)) STRICT`,
    `CREATE INDEX payments_refund_parts_holder ON payments_refund_parts (payment_id)`,
    `CREATE INDEX payments_refund_parts_source ON payments_refund_parts (source)`,

    `CREATE TABLE payments_refunds (
      id TEXT PRIMARY KEY, request TEXT NOT NULL, payment_id TEXT NOT NULL, source TEXT NOT NULL,
      attempt_id TEXT NOT NULL, amount INTEGER NOT NULL, currency TEXT NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('asked', 'undelivered', 'dispute', 'dashboard')),
      cause TEXT NOT NULL,
      state TEXT NOT NULL CHECK (state IN ('asked', 'processing', 'done', 'failed', 'by_hand')),
      generation INTEGER NOT NULL CHECK (generation >= 0),
      name TEXT NOT NULL, tries INTEGER NOT NULL DEFAULT 0,
      look_at INTEGER, created_at INTEGER NOT NULL, done_at INTEGER,
      counts_at INTEGER, failures INTEGER NOT NULL DEFAULT 0,
      took TEXT NOT NULL DEFAULT '[]') STRICT`,
    `CREATE INDEX payments_refunds_created ON payments_refunds (created_at)`,
    `CREATE INDEX payments_refunds_holder ON payments_refunds (payment_id)`,
    `CREATE INDEX payments_refunds_source ON payments_refunds (source)`,
    `CREATE INDEX payments_refunds_disputes ON payments_refunds (source) WHERE kind = 'dispute'`,
    `CREATE INDEX payments_refunds_attempt ON payments_refunds (attempt_id)`,
    `CREATE INDEX payments_refunds_due ON payments_refunds (look_at) WHERE look_at IS NOT NULL`,
    `CREATE INDEX payments_refunds_counted ON payments_refunds (counts_at)
      WHERE counts_at IS NOT NULL`,

    // A returned transfer and its replacement can share a refund, but never a provider operation.
    `CREATE TABLE payments_refund_transfers (
      reference TEXT PRIMARY KEY, refund TEXT NOT NULL REFERENCES payments_refunds(id),
      amount INTEGER NOT NULL CHECK (amount > 0), currency TEXT NOT NULL, at INTEGER NOT NULL) STRICT`,
    `CREATE INDEX payments_transfers_refund ON payments_refund_transfers (refund)`,

    `CREATE TABLE payments_news (
      id TEXT PRIMARY KEY, what TEXT NOT NULL, payment_id TEXT, subscription_id TEXT,
      details TEXT NOT NULL, created_at INTEGER NOT NULL, told_at INTEGER) STRICT`,
    `CREATE INDEX payments_news_untold ON payments_news (created_at) WHERE told_at IS NULL`,

    `CREATE TABLE payments_story (
      number INTEGER PRIMARY KEY, payment_id TEXT, subscription_id TEXT, at INTEGER NOT NULL,
      note TEXT NOT NULL) STRICT`,
    `CREATE INDEX payments_story_payment ON payments_story (payment_id)`,
    `CREATE INDEX payments_story_subscription ON payments_story (subscription_id)`,

    `CREATE TABLE payments_attention (
      about TEXT PRIMARY KEY, payment_id TEXT, subscription_id TEXT, alert TEXT NOT NULL,
      at INTEGER NOT NULL, solved_at INTEGER) STRICT`,
    `CREATE INDEX payments_mismatches ON payments_attention (subscription_id)
      WHERE alert ->> '_tag' = 'schedule_mismatch'`,
    `CREATE INDEX payments_attention_open ON payments_attention (at) WHERE solved_at IS NULL`,

    `CREATE TABLE payments_notices (
      id TEXT PRIMARY KEY, provider TEXT NOT NULL, headers TEXT NOT NULL, body TEXT NOT NULL,
      tries INTEGER NOT NULL DEFAULT 0, arrived_at INTEGER NOT NULL) STRICT`,

    `CREATE TABLE payments_webhooks (
      provider TEXT NOT NULL, account TEXT NOT NULL, id TEXT NOT NULL, url TEXT NOT NULL,
      secret TEXT NOT NULL,
      PRIMARY KEY (provider, account)) STRICT, WITHOUT ROWID`,

    `CREATE TABLE payments_compared (
      provider TEXT NOT NULL, account TEXT NOT NULL, until INTEGER NOT NULL, payouts_until INTEGER,
      PRIMARY KEY (provider, account)) STRICT, WITHOUT ROWID`,

    // What a provider says it paid out, and what its bank and staff say about that since.
    `CREATE TABLE payments_payouts (
      id TEXT PRIMARY KEY, provider TEXT NOT NULL, account TEXT NOT NULL, reference TEXT NOT NULL,
      paid_out_at INTEGER NOT NULL, failed_at INTEGER,
      checked TEXT CHECK (checked IN ('arrived', 'missing')), checked_by TEXT, checked_at INTEGER,
      CHECK ((checked IS NULL) = (checked_at IS NULL)),
      UNIQUE (provider, account, reference)) STRICT`,
    `CREATE INDEX payments_payouts_at ON payments_payouts (paid_out_at)`,
    `CREATE INDEX payments_payouts_failed ON payments_payouts (failed_at)
      WHERE failed_at IS NOT NULL`,
    `CREATE TABLE payments_settled (
      provider TEXT NOT NULL, account TEXT NOT NULL, id TEXT NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('payment', 'back', 'other')), payment TEXT, refund TEXT,
      amount INTEGER NOT NULL, fee INTEGER NOT NULL, currency TEXT NOT NULL, title TEXT,
      payout TEXT NOT NULL REFERENCES payments_payouts(id),
      PRIMARY KEY (provider, account, id)) STRICT, WITHOUT ROWID`,
    `CREATE INDEX payments_settled_payment ON payments_settled (payment) WHERE payment IS NOT NULL`,
    `CREATE INDEX payments_settled_payout ON payments_settled (payout)`,
  ],
  ["ALTER TABLE payments_compared ADD COLUMN pending_since INTEGER"],
];
