# What the compiler says about each mistake

The check of the types writes this file from `mistakes.ts`, and fails when the compiler says something else. For each mistake it has the line that fails and the first line of the compiler's answer. Where TypeScript starts with a line of its own, the line with Pakshi's sentence follows. A type is cut after 160 characters, about where TypeScript stops for an agent. The check cuts it itself, because TypeScript's own place depends on the folder of the repository.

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
Property '"seats needs payments. Add it to defineSite."' is missing in type 'Extension<{ buy(seat: { event: string; row: number; place: number; title: string; amount: Money; returnTo: `/${string}`; }): Promise<{ readonly url: string; }>;…' but required in type 'Problem<"seats needs payments. Add it to defineSite.">'.
```

## 83. An extension with owned records that doesn't ask for accounts

```ts
notes: records({ owned: true, whenAccountDeleted: "delete", fields: { text: field.text() } }),
```

```text
Type 'Collection<"records", { text: Field<"text", string, string, false, false, false, "edit", "edit"> & InLanguages<false, never>; }, [], true, {}, "edit", boolean, …' is not assignable to type 'Collection<"records", { text: Field<"text", string, string, false, false, false, "edit", "edit"> & InLanguages<false, never>; }, [], true, {}, "edit", boolean, …'.
Property '"owned needs accounts. Add accounts to the site, or needs: [\"accounts\"] to the extension."' is missing in type 'Collection<"records", { text: Field<"text", string, string, false, false, false, "edit", "edit"> & InLanguages<false, never>; }, [], true, {}, "edit", boolean, …' but required in type 'Problem<"owned needs accounts. Add accounts to the site, or needs: [\"accounts\"] to the extension.">'.
```

```ts
setup: (_own, _options: {}) => ({}),
```

```text
Type '(_own: Own<{ readonly notes: Collection<"records", { text: Field<"text", string, string, false, false, false, "edit", "edit"> & InLanguages<false, never>; }, []…' is not assignable to type '(own: Own<{ readonly notes: Collection<"records", { text: Field<"text", string, string, false, false, false, "edit", "edit"> & InLanguages<false, never>; }, [],…'.
```

## 84. An event that an extension doesn't have

```ts
pinged.on("ping.anything", { name: "x", run: () => {} });
```

```text
Argument of type '"ping.anything"' is not assignable to parameter of type '"ping.anything" & Problem<"There is no event \"ping.anything\". Pakshi sends content.published, form.submitted, account.created, account.joined, account.deleted, access.started, access.ended, payment.paid, payment.refunded, subscription.renewed, subscription.payment_failed, subscription.cancelled, subscription.ended, product.published, product.unpublished, stock.changed, order.placed, order.paid, order.ready, order.sent, order.collected, order.reverted, order.reported, order.returned and order.cancelled. Name one of your own in events of defineSite.">'.
```

## 98. An extension that adds accounts

```ts
setup: (own, _options: {}) => ({ invite: (email: string) => own.system.accounts.add({ email }) }),
```

```text
Property 'add' does not exist on type 'Omit<Directory<{ name: string; timeZone: string; languages: readonly [string]; data: {}; events: {}; } & { email: { from: string; }; } & { accounts: { join: "an…'.
```

## 128. An extension that sends emails without asking for it

```ts
hello: () => own.system.email.send({ to: { staff: "people.read" }, subject: "x", text: "x" }),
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
