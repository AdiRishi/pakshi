import { million } from "@repo/definition/numbers";
import { exact, moneyOf, proportion, sumOf, sumOfMoney } from "@repo/definition/numbers/server";
import { strictly } from "@repo/definition/schema";
import {
  handlerName,
  type SiteTaxProvider,
  type TaxAction,
  type TaxLookup,
  type TaxQuote,
  type TaxRequest,
} from "@repo/definition/wire";
import { taxTotal } from "@repo/invoices/amounts";
import { Call, Settings, Site } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

const minor = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const rate = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: million }));
const text = Schema.NonEmptyString.check(Schema.isTrimmed());
const Quote = Schema.Struct({
  reference: text,
  expiresAt: Schema.optionalKey(minor),
  currency: text,
  total: minor,
  lines: Schema.Array(
    Schema.Struct({
      id: text,
      taxes: Schema.Array(
        Schema.Struct({ name: text, ppm: rate, of: rate, base: minor, amount: minor }),
      ),
      noTax: Schema.NullOr(Schema.Literals(["exempt", "export", "reverse_charge"])),
    }),
  ),
}) satisfies Schema.Codec<TaxQuote>;

const readQuote = Schema.decodeUnknownEffect(Quote, strictly);

/** Components of one rate share a base. The provider may round each amount up or down. */
function fits(value: number, { taxes, noTax }: TaxQuote["lines"][number]) {
  if (!taxes.length) return noTax !== null;
  if (noTax !== null) return false;
  let left = value;
  for (const [of, parts] of Map.groupBy(taxes, (part) => part.of)) {
    const base = parts[0]!.base;
    if (base > left || taxTotal(parts) > base || sumOf(parts.map((part) => part.ppm)) !== of)
      return false;
    left = exact(left).minus(base).units;
    const divisor = million + of;
    for (const part of parts) {
      if (part.base !== base) return false;
      const [least, most] = (["down", "up"] as const).map((rounding) =>
        proportion(base, part.ppm, divisor, rounding),
      );
      if (part.amount !== least && part.amount !== most) return false;
    }
  }
  return left === 0;
}

const askProvider = Effect.fnUntraced(function* (
  id: string,
  provider: SiteTaxProvider,
  request: TaxRequest | TaxAction | null,
) {
  const { get } = yield* Settings;
  const secrets = yield* Effect.all(
    Object.fromEntries(
      Object.keys(provider.secrets).map(
        (name) => [name, Effect.map(get(name), Redacted.value)] as const,
      ),
    ),
  );
  const site = yield* Site;
  const reply = yield* site
    .run(handlerName("provider", `tax.${id}`), { request, secrets })
    .pipe(Effect.timeout("5 seconds"));
  return { reply, secrets };
});

const readStatus = Schema.decodeUnknownEffect(Schema.Literals(["ready", "test", "refused"]));

export const missingKeys = Effect.fnUntraced(function* ({ secrets }: SiteTaxProvider) {
  const { get } = yield* Settings;
  const names = yield* Effect.filter(Object.keys(secrets), (key) => Effect.isFailure(get(key)));
  return names.map((name) => ({ name, help: secrets[name]! }));
});

export const providerStatus = Effect.fnUntraced(function* ([id, provider]: [
  string,
  SiteTaxProvider,
]) {
  const missing = yield* missingKeys(provider);
  const state = missing.length
    ? ("missing" as const)
    : yield* askProvider(id, provider, null).pipe(
        Effect.flatMap(({ reply }) => readStatus(reply)),
        Effect.orElseSucceed(() => "unclear" as const),
      );
  return { id, title: provider.title, missing, state };
});

export const quoteThroughSite = Effect.fnUntraced(
  function* (id: string, request: TaxRequest) {
    const providers = (yield* Call).release.definition.shop?.taxProviders;
    if (!providers || !Object.hasOwn(providers, id)) return null;
    const provider = providers[id]!;
    const { reply, secrets } = yield* askProvider(id, provider, request);
    const quote = yield* readQuote(reply);
    if (quote.currency !== request.currency || quote.lines.length !== request.lines.length)
      return null;
    if (Object.values(secrets).includes(quote.reference)) return null;
    const byId = new Map(quote.lines.map((line) => [line.id, line]));
    const lines = [];
    const taxes = [];
    const net = [];
    for (const { id, value, isGoods } of request.lines) {
      const line = byId.get(id);
      if (!line || !fits(value, line)) return null;
      lines.push({ source: null, taxes: line.taxes, noTax: line.noTax });
      const tax = moneyOf(taxTotal(line.taxes), request.currency);
      taxes.push(tax);
      if (isGoods) net.push(moneyOf(value, request.currency).minus(tax));
    }
    if (sumOfMoney(quote.currency, taxes).units !== quote.total) return null;
    return {
      lines,
      goodsNet: sumOfMoney(request.currency, net).units,
      reference: quote.reference,
      expiresAt: quote.expiresAt ?? null,
      ...(provider.recording && { recording: provider.recording }),
    };
  },
  Effect.orElseSucceed(() => null),
);

const Receipt = Schema.Union([
  Schema.Struct({ reference: text }),
  Schema.Struct({ pending: Schema.Literal(true) }),
  Schema.Struct({ absent: Schema.Literal(true) }),
]) satisfies Schema.Codec<TaxLookup>;
const readReceipt = Schema.decodeUnknownEffect(Receipt, strictly);

export const postThroughSite = Effect.fnUntraced(
  function* (id: string, request: TaxAction) {
    const provider = (yield* Call).release.definition.shop?.taxProviders?.[id];
    if (!provider?.recording) return null;
    const { reply, secrets } = yield* askProvider(id, provider, request);
    const answer = yield* readReceipt(reply);
    if ("reference" in answer && Object.values(secrets).includes(answer.reference)) return null;
    return answer;
  },
  Effect.orElseSucceed(() => null),
);
