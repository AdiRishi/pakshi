import { Database, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import type { PaymentProvider } from "../provider/index.ts";
import { noticesTo, Providers, providerTitle, traceProvider } from "../providers.ts";

const Webhook = Schema.Struct({
  provider: Schema.String,
  account: Schema.String,
  id: Schema.String,
  url: Schema.String,
});
const readWebhooks = rowsOf(Webhook);
const readKept = rowsOf(
  Schema.Struct({ ...Webhook.fields, secret: Schema.RedactedFromValue(Schema.String) }),
);

/** The webhook that Pakshi made at a provider, or `null`. */
export const findWebhook = Effect.fnUntraced(function* (
  name: string,
  { webhooks, account }: PaymentProvider,
) {
  if (!webhooks) return null;
  const { sql } = yield* Database;
  const [kept] = yield* readKept(sql`
    SELECT * FROM payments_webhooks WHERE provider = ${name} AND account = ${account}`);
  return kept ?? null;
}, Effect.orDie);

/**
 * Checks the keys of a provider, and tells it where this site wants its notices, if it lets us. A
 * site does this each time a release goes live.
 */
export const connectProvider = Effect.fn("payments.connectProvider")(function* (name: string) {
  const { get } = yield* Providers;
  const provider = yield* get(name);
  yield* traceProvider(name, provider.account);
  yield* provider.check;
  if (!provider.webhooks) return;
  const { href } = yield* noticesTo(name);
  const made = yield* provider.webhooks.connect(href, yield* findWebhook(name, provider));
  if (!made) return;
  const { sql } = yield* Database;
  yield* sql`INSERT INTO payments_webhooks (provider, account, id, url, secret)
    VALUES (${name}, ${provider.account}, ${made.id}, ${made.url}, ${Redacted.value(made.secret)})
    ON CONFLICT (provider, account) DO UPDATE
    SET id = excluded.id, url = excluded.url, secret = excluded.secret`;
});

const remove = Effect.fn("payments.disconnectProvider")(
  function* ({ provider: name, account, id }: typeof Webhook.Type) {
    const { get } = yield* Providers;
    const provider = yield* get(name);
    yield* traceProvider(name, account);
    if (!provider.webhooks || provider.account !== account) return false;
    // A company also says that a webhook of somebody else isn't there.
    yield* provider.check;
    yield* provider.webhooks.disconnect(id);
    const { sql } = yield* Database;
    yield* sql`DELETE FROM payments_webhooks WHERE provider = ${name} AND account = ${account}`;
    return true;
  },
  Effect.catchTag(["ProviderRefused", "ProviderUnclear"], () => Effect.succeed(false)),
);

/**
 * Takes away what `connectProvider` made, before the site goes. Answers with what stays, because the
 * keys are gone or for another account now, or because the company can't be asked.
 */
export const disconnectProviders = Effect.gen(function* () {
  const { sql } = yield* Database;
  const rows = yield* readWebhooks(sql`SELECT provider, account, id, url FROM payments_webhooks`);
  const left = yield* Effect.filter(rows, (row) => Effect.map(remove(row), (isGone) => !isGone));
  return yield* Effect.forEach(left, ({ provider, account, url }) =>
    Effect.map(providerTitle(provider), (title) => ({ provider: title, account, url })),
  );
});
