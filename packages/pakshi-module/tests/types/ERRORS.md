# What the compiler says about each mistake

The check of the types writes this file from `mistakes.ts`, and fails when the compiler says something else. For each mistake it has the line that fails and the first line of the compiler's answer, as an agent reads it. Where TypeScript starts with a line of its own, the line with Pakshi's sentence follows. A line longer than 420 characters is cut.

- 8 mistakes.
- 4 answer with a sentence of Pakshi's in the first line.
- 1 have the sentence in a later line.
- 3 are TypeScript's own message.

## 23. A wrong argument of an outside feature

```ts
await seats.extensions.seats.buy({ event: "show", row: "12" });
```

```text
Type 'string' is not assignable to type 'number'.
```

## 59. An extension without the features that it needs

```ts
extensions: { seats: seatPackage({ rows: 1, perRow: 1 }) },
```

```text
Property '"seats needs payments. Add it to defineSite."' is missing in type 'Extension<{ buy(seat: { event: string; row: number; place: number; title: string; amount: Money; returnTo: `/${string}`; }): Promise<{ readonly url: string; }>; sold(event: string): Promise<...>; }, ..., "accounts" | "payments">' but required in type 'Problem<"seats needs payments. Add it to defineSite.">'.
```

## 83. An extension with owned records that doesn't ask for accounts

```ts
data: { notes: records({ owned: true, fields: { text: field.text() } }) },
```

```text
Type 'Collection<"records", { text: Field<"text", string, string, false, false, false, false> & InLanguages<false, never>; }, [], true, {}, "edit", boolean>' is not assignable to type 'Collection<"records", { text: Field<"text", string, string, false, false, false, false> & InLanguages<false, never>; }, [], true, {}, "edit", boolean> & Problem<...>'.
Property '"owned needs accounts. Add accounts to the site, or needs: [\"accounts\"] to the extension."' is missing in type 'Collection<"records", { text: Field<"text", string, string, false, false, false, false> & InLanguages<false, never>; }, [], true, {}, "edit", boolean>' but required in type 'Problem<"owned needs accounts. Add accounts to the site, or needs: [\"accounts\"] to the extension.">'.
```

```ts
setup: (_own, _options: {}) => ({}),
```

```text
Type '(_own: Own<{ readonly notes: Collection<"records", { text: Field<"text", string, string, false, false, false, false> & InLanguages<false, never>; }, [], true, {}, "edit", boolean>; }, ..., never>, _options: ...) => ...' is not assignable to type '(own: Own<{ readonly notes: Collection<"records", { text: Field<"text", string, string, false, false, false, false> & InLanguages<false, never>; }, [], true, {}, "edit […]
```

## 84. An event that an extension doesn't have

```ts
pinged.on("ping.anything", () => {});
```

```text
Argument of type '"ping.anything"' is not assignable to parameter of type '"ping.anything" & Problem<"There is no event \"ping.anything\". node_modules/pakshi/docs/events-and-jobs.md lists them.">'.
```

## 98. An extension that adds accounts

```ts
setup: (own, _options: {}) => ({ invite: (email: string) => own.accounts.add({ email }) }),
```

```text
Property 'add' does not exist on type 'Omit<Accounts<{ name: string; timeZone: string; languages: readonly [string]; data: {}; } & { email: { from: string; }; } & { accounts: { join: "anyone"; }; }>, "add">'.
```

## 128. An extension that sends emails without asking for it

```ts
hello: () => own.email.send({ to: "staff", subject: "x", text: "x" }),
```

```text
Property 'send' does not exist on type 'TurnedOff<"Add email: { from: \"hello@your-domain.example\" } to defineSite in src/site.ts.">'.
```

## 170. A currency that the provider doesn't collect

```ts
defineSite({ ...basics, data: {}, payments: { currencies: { GBP: kitepay } } });
```

```text
Property '"This provider doesn't collect GBP."' is missing in type 'PaymentProvider<"MUR">' but required in type 'Problem<"This provider doesn't collect GBP.">'.
```

## 171. An answer without the amount that the company has

```ts
account: "KITEPAY_MERCHANT",
```

```text
Type '"KITEPAY_MERCHANT"' is not assignable to type '"KITEPAY_KEY"'.
```

```ts
look: async () => ({ state: "paid", at: new Date(), reference: "1" }),
```

```text
Type 'Promise<{ state: "paid"; at: Date; reference: string; }>' is not assignable to type 'Promise<CheckoutAnswer | null>'.
```
