# What the compiler says about each mistake

The check of the types writes this file from `mistakes.ts`, and fails when the compiler says something else. For each mistake it has the line that fails and the first line of the compiler's answer, as an agent reads it. Where TypeScript starts with a line of its own, the line with Pakshi's sentence follows. A line longer than 420 characters is cut.

- 164 mistakes.
- 51 answer with a sentence of Pakshi's in the first line.
- 37 have the sentence in a later line.
- 76 are TypeScript's own message.

## 1. Code writes content

```ts
school.data.courses.create({ title: "Raag Yaman" });
```

```text
This expression is not callable.
Type 'Unavailable<"Only staff write content, in Studio. If your code writes this, make the collection with records().">' has no call signatures.
```

## 2. Code changes content

```ts
school.data.courses.update("id", { title: "Raag Yaman" });
```

```text
This expression is not callable.
Type 'Unavailable<"Only staff change content. Keep what your code changes in a collection made with records().">' has no call signatures.
```

## 3. A private field without asking for it

```ts
look((await school.data.courses.get("id"))!.modules[0]!.lessons[0]!.video);
```

```text
Property 'video' does not exist on type '{ readonly id: string; readonly title: string; }'.
```

## 4. No check for null

```ts
look((await school.data.courses.get("id")).title);
```

```text
Object is possibly 'null'.
```

## 5. A bare number as a price

```ts
await school.payments.start({ title: "Course", amount: 4999, returnTo: "/" });
```

```text
Type 'number' is not assignable to type 'Amount<"INR">'.
```

## 6. Access to a collection that doesn't exist

```ts
await school.access.has("course", "id");
```

```text
Argument of type '"course"' is not assignable to parameter of type '"courses" | "finishedLessons"'.
```

## 7. A feature that is off

```ts
await school.shop.checkout({ returnTo: "/" });
```

```text
Property 'checkout' does not exist on type 'TurnedOff<"Add shop: { deliverTo: [\"GB\"] } to defineSite in src/site.ts.">'.
```

## 8. An event of a feature that is off

```ts
school.on("order.paid", () => {});
```

```text
Argument of type '"order.paid"' is not assignable to parameter of type '"order.paid" & Problem<"Turn on shop in defineSite to get order.paid.">'.
```

## 9. `mine` on a collection that isn't owned

```ts
await food.data.stock.mine.list();
```

```text
Property 'list' does not exist on type 'Unavailable<"Add owned: true to this collection in src/site.ts, so that each record belongs to an account.">'.
```

## 10. No owner for an owned record

```ts
await food.data.referrals.create({ family: "Okafor", people: 4 });
```

```text
Property 'accountId' is missing in type '{ family: string; people: number; }' but required in type '{ readonly accountId: string; readonly family: string; readonly needs?: string | null | undefined; readonly people: number; readonly status?: "collected" | "packed" | "waiting" | undefined; }'.
```

## 11. No language on a site with several

```ts
await paper.data.articles.list({ limit: 10 });
```

```text
Argument of type '{ limit: number; }' is not assignable to parameter of type 'Filtered<Where<{ readonly title: Field<"text", string, string, false, false, false, false> & InLanguages<true, never>; readonly slug: Field<"slug", string, string, false, true, false, boolean> & InLanguages<...>; ... 6 more ...; readonly body: Field<...> & ... 1 more ... & InLanguages<...>; }> & ..., Where<...> & .....'.
```

## 12. A reference by its short name

```ts
await paper.data.articles.list({ language: "en", where: { section: "id" } });
```

```text
Object literal may only specify known properties, but 'section' does not exist in type 'Where<{ readonly title: Field<"text", string, string, false, false, false, false> & InLanguages<true, never>; readonly slug: Field<"slug", string, string, false, true, false, boolean> & InLanguages<...>; ... 6 more ...; readonly body: Field<...> & ... 1 more ... & InLanguages<...>; }> & ... & Checked<...>'. Did you mean to write ' […]
```

## 13. A read inside a batch

```ts
data.stock.get("id");
```

```text
Property 'get' does not exist on type 'BatchWrites<Collection<"records", { readonly name: Field<"text", string, string, false, false, false, false> & InLanguages<false, never>; readonly left: Field<"number", number, number, false, false, false, false> & ...; }, ... 4 more ..., boolean>, ..., false, false>'.
```

## 14. An async batch

```ts
await food.batch(async (data) => {
```

```text
Argument of type '(data: BatchClient<{ readonly referrals: import("/home/arishi/.t3/worktrees/pakshi/t3-8775b7ad-bfad7f224e84b4f1/packages/pakshi/dist/capacity-77775ea2").Collection<"records", { readonly family: import("/home/arishi/.t3/worktrees/pakshi/t3-8775b7ad-bfad7f224e84b4f1/packages/pakshi/dist/capacity-77775ea2").Field<"text...' is not assignable to parameter of type '(data: BatchClient<{ readonly referrals: […]
Property '[problem]' is missing in type 'Promise<void>' but required in type 'Problem<"The changes in a batch can't be async. Read and wait before site.batch, and only write in it.">'.
```

## 15. An option of a select that doesn't exist

```ts
await food.data.referrals.list({ where: { status: "done" } });
```

```text
Type '"done"' is not assignable to type 'Test<"collected" | "packed" | "waiting"> | undefined'.
```

## 16. A typo in an option

```ts
field.text({ optonal: true });
```

```text
Object literal may only specify known properties, but 'optonal' does not exist in type 'Common<false, false, false> & { default?: undefined; multiline?: boolean | undefined; format?: "email" | "phone" | "url" | undefined; maxLength?: number | undefined; translated?: false | undefined; }'. Did you mean to write 'optional'?
```

## 17. A typo in a feature

```ts
defineSite({ ...basics, data: {}, acounts: { join: "anyone" } });
```

```text
Type '{ join: "anyone"; }' is not assignable to type '{ readonly join: "anyone"; } & Problem<"Pakshi has no \"acounts\". Put another author's feature in extensions.">'.
```

## 18. A shop without payments

```ts
defineSite({ ...basics, data: {}, shop: { deliverTo: ["GB"] } });
```

```text
Argument of type '{ name: "x"; timeZone: "Europe/London"; languages: readonly ["en"]; email: { readonly from: "x@example.com"; }; data: {}; shop: { deliverTo: ["GB"]; }; }' is not assignable to parameter of type '{ readonly name: "x"; readonly timeZone: "Europe/London"; readonly languages: readonly ["en"]; readonly email: { readonly from: "x@example.com"; }; readonly data: {}; readonly shop: { readonly deliverTo: rea […]
[…] Problem<"shop needs payments. Add payments: { currencies: { GBP: \"stripe\" } }.">; }'.
```

## 19. A reference to a missing collection

```ts
data: { books: records({ fields: { authorId: field.reference({ to: "authors" }) } }) },
```

```text
Type 'Collection<"records", { readonly authorId: ReferenceField<"authors", false, false, false>; }, [], false, {}, "edit", boolean>' is not assignable to type 'Collection<"records", { readonly authorId: ReferenceField<"authors", false, false, false>; }, [], false, {}, "edit", boolean> & { fields: FieldProblems<..., ...> & NameProblems<...> & FromProblems<...> & DefaultProblems<...> & ReadOnlyProblems<...>; capacity:  […]
Property '[problem]' is missing in type 'ReferenceField<"authors", false, false, false>' but required in type 'Problem<"There is no collection \"authors\" in data.">'.
```

## 20. A reference that isn't called ...Id

```ts
books: records({ fields: { author: field.reference({ to: "authors" }) } }),
```

```text
Type 'Collection<"records", { readonly author: ReferenceField<"authors", false, false, false>; }, [], false, {}, "edit", boolean>' is not assignable to type 'Collection<"records", { readonly author: ReferenceField<"authors", false, false, false>; }, [], false, {}, "edit", boolean> & { fields: FieldProblems<{ readonly authors: Collection<...>; readonly books: Collection<...>; }, ...> & NameProblems<...> & FromProblems […]
Property '[problem]' is missing in type 'ReferenceField<"authors", false, false, false>' but required in type 'Problem<"Call this field authorId. It holds an ID, and include adds author.">'.
```

## 21. A typo in a unique rule

```ts
records({ fields: { email: field.text() }, unique: ["emial"] });
```

```text
Type '"emial"' is not assignable to type '"email" | readonly ["email", ..."email"[]]'. Did you mean '"email"'?
```

## 22. An unknown code

```ts
refused(new Error(), "conflict");
```

```text
Argument of type '"conflict"' is not assignable to parameter of type 'RefusalCode'.
```

## 24. A field that a report doesn't have

```ts
school.report("x", { label: "X", columns: { name: field.text() }, rows: () => [{ nam: "Asha" }] });
```

```text
Object literal may only specify known properties, but 'nam' does not exist in type '{ readonly name: string; }'. Did you mean to write 'name'?
```

## 25. Several fields forgotten

```ts
await wedding.data.households.create({ name: "The Mehtas" });
```

```text
Type '{ name: string; }' is missing the following properties from type '{ readonly email: string; readonly guests: readonly { readonly id?: string | undefined; readonly comesTo?: readonly ("Ceremony" | "Mehndi" | "Reception")[] | null | undefined; readonly eats?: "Everything" | "Jain" | "Vegan" | "Vegetarian" | null | undefined; readonly name: string; }[]; readonly invitation?: undefine...': email, guests
```

## 26. Increment, as in Prisma

```ts
await food.data.stock.update("id", { left: { increment: 1 } });
```

```text
Object literal may only specify known properties, and 'increment' does not exist in type '{ readonly add: number; }'.
```

## 27. An unknown thing to include

```ts
await paper.data.articles.get("id", { language: "en", include: { writer: true } });
```

```text
Object literal may only specify known properties, and 'writer' does not exist in type '{ readonly authors?: true | undefined; readonly section?: true | undefined; }'.
```

## 28. A single has no list

```ts
await wedding.data.wedding.list();
```

```text
Property 'list' does not exist on type 'SingleClient<Collection<"single", { readonly headline: Field<"text", string, string, false, true, false, false> & InLanguages<false, "Asha & Tom">; readonly story: Field<"richText", ... 5 more ..., false> & ... & InLanguages<...>; readonly photo: Field<...>; readonly replyBy: Field<...>; readonly places: ListField<....'.
```

## 31. A filter with a value that may be missing

```ts
await food.data.referrals.list({ where: { accountId: maybe } });
```

```text
Type 'string | undefined' is not assignable to type 'string & Problem<"accountId may be undefined, and that would match everything. Check it first.">'.
```

## 32. A typo in a filter, beside a good one

```ts
await food.data.referrals.list({ where: { status: "waiting", famly: "x" } });
```

```text
Type '"x"' is not assignable to type '"x" & Problem<"There is no \"famly\" to filter by.">'.
```

## 33. A condition with a value that may be missing

```ts
{ if: { version: maybe } },
```

```text
Type 'string | undefined' is not assignable to type 'string & Problem<"version may be undefined, and that would match everything. Check it first.">'.
```

## 34. A price in a currency that the site doesn't collect

```ts
await school.payments.start({ title: "Course", amount: money(20, "GBP"), returnTo: "/" });
```

```text
Type 'Amount<"GBP">' is not assignable to type 'Amount<"INR">'.
```

## 35. An event that doesn't exist

```ts
school.on("payment.payed", () => {});
```

```text
Argument of type '"payment.payed"' is not assignable to parameter of type '"payment.payed" & Problem<"There is no \"payment.payed\". There are payment.paid and payment.refunded. If nobody pays, what it would create is gone by itself. A failed renewal sends subscription.payment_failed.">'.
```

## 36. `refused` without a code

```ts
refused(new Error());
```

```text
Expected at least 2 arguments, but got 1.
```

## 29. A typo in the options of a feature

```ts
defineSite({ ...basics, data: {}, accounts: { join: "anyone", signinPage: "/in" } });
```

```text
Type '"/in"' is not assignable to type '"/in" & Problem<"accounts has no option \"signinPage\".">'.
```

## 30. A payment that nobody collects

```ts
defineSite({ ...basics, data: {}, payments: { currencies: { GBP: "paypal" } } });
```

```text
Type '"paypal"' is not assignable to type '"mips" | "razorpay" | "stripe" | PaymentProvider<Currency> | undefined'.
```

## 37. A capacity that names a missing field

```ts
bookings: records({
```

```text
Type 'Collection<"records", { readonly classId: ReferenceField<"classes", false, false, false>; }, [], false, { readonly max: { readonly classId: "seats"; }; }, "edit", boolean>' is not assignable to type 'Collection<"records", { readonly classId: ReferenceField<"classes", false, false, false>; }, [], false, { readonly max: { readonly classId: "seats"; }; }, "edit", boolean> & ...'.
Type 'string' is not assignable to type 'Problem<"\"classes\" has no field \"seats\".">'.
```

## 38. A capacity that isn't a number

```ts
bookings: records({
```

```text
Type 'Collection<"records", { readonly classId: ReferenceField<"classes", false, false, false>; }, [], false, { readonly max: { readonly classId: "title"; }; }, "edit", boolean>' is not assignable to type 'Collection<"records", { readonly classId: ReferenceField<"classes", false, false, false>; }, [], false, { readonly max: { readonly classId: "title"; }; }, "edit", boolean> & ...'.
Type 'string' is not assignable to type 'Problem<"\"title\" in \"classes\" isn't a required whole number.">'.
```

## 39. A capacity on something that isn't a reference

```ts
records({ fields: { name: field.text() }, capacity: { max: { name: "places" } } });
```

```text
Type '"places"' is not assignable to type '"places" & Problem<"\"name\" isn't a required reference in this collection.">'.
```

## 40. Changing content in a batch

```ts
data.classes.update("id", { places: { add: -1 } });
```

```text
This expression is not callable.
Type 'Unavailable<"Only staff change content. Keep what your code changes in a collection made with records().">' has no call signatures.
```

## 41. `left` without a capacity

```ts
await food.data.stock.left({ classId: "id" });
```

```text
This expression is not callable.
Type 'Unavailable<"Add capacity to this collection in src/site.ts, as in capacity: { max: { classId: \"places\" } }.">' has no call signatures.
```

## 42. A payment that creates content

```ts
creates: { classes: { title: "x" } },
```

```text
Object literal may only specify known properties, and 'classes' does not exist in type 'Problem<"for is a record that exists. Start another payment to create one."> | (Required<Pick<NewRecords<{ readonly home: Collection<"single", { readonly headline: Field<"text", string, string, false, true, false, false> & InLanguages<...>; }, ... 4 more ..., true>; readonly recipes: Collection<...>; readonly classe...'.
```

## 43. A payment that creates a record with a field missing

```ts
creates: { bookings: {} },
```

```text
Type '{}' is not assignable to type '{ readonly accountId?: string | undefined; readonly classId: string; } & { readonly [Symbol.iterator]?: undefined; }'.
```

## 44. A payment that creates nothing

```ts
await cookery.payments.start({ title: "x", amount: money(1, "GBP"), returnTo: "/", creates: {} });
```

```text
Type '{}' is not assignable to type 'Problem<"for is a record that exists. Start another payment to create one."> | (Required<Pick<NewRecords<{ readonly home: Collection<"single", { readonly headline: Field<"text", string, string, false, true, false, false> & InLanguages<...>; }, ... 4 more ..., true>; readonly recipes: Collection<...>; readonly classe...'.
```

## 45. An event for an unpaid payment

```ts
cookery.on("payment.failed", () => {});
```

```text
Argument of type '"payment.failed"' is not assignable to parameter of type '"payment.failed" & Problem<"There is no \"payment.failed\". There are payment.paid and payment.refunded. If nobody pays, what it would create is gone by itself. A failed renewal sends subscription.payment_failed.">'.
```

## 46. A read-only field that nobody can fill in

```ts
data: { classes: records({ fields: { left: field.number({ readOnly: true }) } }) },
```

```text
Type 'Collection<"records", { readonly left: Field<"number", number, number, false, false, false, true> & { readonly whole: true; }; }, [], false, {}, "edit", boolean>' is not assignable to type 'Collection<"records", { readonly left: Field<"number", number, number, false, false, false, true> & { readonly whole: true; }; }, [], false, {}, "edit", boolean> & ...'.
Property '[problem]' is missing in type 'Field<"number", number, number, false, false, false, true> & { readonly whole: true; }' but required in type 'Problem<"Staff can't fill in left when they add a record. Give it a default, optional: true, or set staff: \"read\".">'.
```

## 47. A read-only field on content

```ts
data: { articles: content({ fields: { views: field.number({ readOnly: true, default: 0 }) } }) },
```

```text
Type 'Collection<"content", { readonly views: Field<"number", number, number, false, true, false, true> & { readonly whole: true; }; }, [], false, {}, string, false>' is not assignable to type 'Collection<"content", { readonly views: Field<"number", number, number, false, true, false, true> & { readonly whole: true; }; }, [], false, {}, string, false> & ...'.
Property '[problem]' is missing in type 'Field<"number", number, number, false, true, false, true> & { readonly whole: true; }' but required in type 'Problem<"Only staff write content, so nobody could fill in views. Keep it in a collection made with records().">'.
```

## 48. `owned` without accounts

```ts
data: { notes: records({ owned: true, fields: { text: field.text() } }) },
```

```text
Type 'Collection<"records", { readonly text: Field<"text", string, string, false, false, false, false> & InLanguages<false, never>; }, [], true, {}, "edit", boolean>' is not assignable to type 'Collection<"records", { readonly text: Field<"text", string, string, false, false, false, false> & InLanguages<false, never>; }, [], true, {}, "edit", boolean> & ... & ...'.
Type 'Collection<"records", { readonly text: Field<"text", string, string, false, false, false, false> & InLanguages<false, never>; }, [], true, {}, "edit", boolean>' is not assignable to type '{ owned: Problem<"owned needs accounts. Add accounts to the site, or needs: [\"accounts\"] to the extension.">; }'.
```

## 49. Clearing a required reference

```ts
field.reference({ to: "classes", whenDeleted: "clear" });
```

```text
Type '"clear"' is not assignable to type '"delete" | "refuse" | undefined'.
```

## 50. A capacity that names two references

```ts
capacity: { max: { aId: "n", bId: "n" } },
```

```text
Type '{ aId: "n"; bId: "n"; }' is not assignable to type '{ readonly aId: "n"; readonly bId: "n"; } & Problem<"Name one reference in max.">'.
```

## 51. Counting something that isn't a number

```ts
capacity: { max: 3, per: ["day"], counts: "name" },
```

```text
Type '"name"' is not assignable to type '"name" & Problem<"\"name\" isn't a required whole number in this collection.">'.
```

## 52. A capacity for each of a missing field

```ts
records({ fields: { day: field.date() }, capacity: { max: 3, per: ["dat"] } });
```

```text
Type '["dat"]' is not assignable to type 'readonly ["dat"] & readonly "day"[]'.
```

## 53. A capacity from a number that may be empty

```ts
bookings: records({
```

```text
Type 'Collection<"records", { readonly classId: ReferenceField<"classes", false, false, false>; }, [], false, { readonly max: { readonly classId: "places"; }; }, "edit", boolean>' is not assignable to type 'Collection<"records", { readonly classId: ReferenceField<"classes", false, false, false>; }, [], false, { readonly max: { readonly classId: "places"; }; }, "edit", boolean> & ...'.
Type 'string' is not assignable to type 'Problem<"\"places\" in \"classes\" isn't a required whole number.">'.
```

## 54. Asking what is left without the day

```ts
await hostel.data.stays.left({ dormId: "x" });
```

```text
Property 'night' is missing in type '{ dormId: string; }' but required in type '{ readonly dormId: string; readonly night: string; }'.
```

## 55. A part of the money back in another currency

```ts
await cookery.payments.refund("id", { amount: money(1, "INR"), once: "x" });
```

```text
Type 'Amount<"INR">' is not assignable to type 'Amount<"GBP">'.
```

## 56. A part of the money back without `once`

```ts
await cookery.payments.refund("id", { amount: money(1, "GBP") });
```

```text
Argument of type '{ amount: Amount<"GBP">; }' is not assignable to parameter of type 'PartOfPayment<"GBP"> | undefined'.
```

## 57. Upsert by one rule, without the fields of the other

```ts
await hostel.data.stays.upsert({ night: "2027-01-01" }, { people: 2 });
```

```text
Property 'dormId' is missing in type '{ people: number; }' but required in type 'Omit<{ readonly dormId: string; readonly night: string; readonly people: number; }, "night">'.
```

## 58. Upsert of an owned record without its owner

```ts
await cookery.data.bookings.upsert({ classId: "x" }, {});
```

```text
Property 'accountId' is missing in type '{ classId: string; }' but required in type '{ readonly accountId: string; readonly classId: string; }'.
```

## 60. A period from a date to a time

```ts
capacity: { max: 1, during: ["from", "until"] },
```

```text
Type '["from", "until"]' is not assignable to type 'readonly ["from", "until"] & Problem<"during needs two dates or two times that every record has.">'.
```

## 61. A period that may be empty

```ts
capacity: { max: 1, during: ["from", "until"] },
```

```text
Type '["from", "until"]' is not assignable to type 'readonly ["from", "until"] & Problem<"during needs two dates or two times that every record has.">'.
```

## 62. A name that Pakshi uses

```ts
data: { stays: records({ fields: { paymentId: field.text({ optional: true }) } }) },
```

```text
Type 'Collection<"records", { readonly paymentId: Field<"text", string, string, true, false, false, false> & InLanguages<false, never>; }, [], false, {}, "edit", boolean>' is not assignable to type 'Collection<"records", { readonly paymentId: Field<"text", string, string, true, false, false, false> & InLanguages<false, never>; }, [], false, {}, "edit", boolean> & ...'.
Property '[problem]' is missing in type 'Field<"text", string, string, true, false, false, false> & InLanguages<false, never>' but required in type 'Problem<"Pakshi uses the name paymentId itself. Remove the field, or choose another name.">'.
```

## 63. A refund of nothing

```ts
await cookery.payments.refund({});
```

```text
Argument of type '{}' is not assignable to parameter of type 'string | ({ readonly bookings: string; } & {})'.
```

## 64. A payment for content

```ts
for: { classes: "x" },
```

```text
Object literal may only specify known properties, and 'classes' does not exist in type '{ readonly bookings: string; } & {}'.
```

## 65. A whole refund that says `once`

```ts
await cookery.payments.refund("id", { once: "x" });
```

```text
Argument of type '{ once: string; }' is not assignable to parameter of type 'PartOfPayment<"GBP"> | undefined'.
```

## 66. A misspelled option of capacity

```ts
capacity: { max: 3, per: ["day"], count: "dogs" },
```

```text
Type '"dogs"' is not assignable to type '"dogs" & Problem<"capacity has no option \"count\". It has name, max, per, during, counts and when.">'.
```

## 67. Counting a number that may be empty

```ts
capacity: { max: 3, per: ["day"], counts: "dogs" },
```

```text
Type '"dogs"' is not assignable to type '"dogs" & Problem<"\"dogs\" isn't a required whole number in this collection.">'.
```

## 68. A capacity without a number

```ts
records({ fields: { day: field.date() }, capacity: { max: {} } });
```

```text
Property '[problem]' is missing in type '{}' but required in type 'Problem<"max needs a number, or a reference and a number there, as in { classId: \"places\" }.">'.
```

## 69. A capacity for each of a day that may be empty

```ts
records({ fields: { day: field.date({ optional: true }) }, capacity: { max: 3, per: ["day"] } });
```

```text
Type '["day"]' is not assignable to type 'readonly ["day"] & readonly never[]'.
```

## 70. Giving back a part and saying `keep`

```ts
await cookery.payments.refund("id", { keep: true, amount: money(5, "GBP") });
```

```text
Type 'Amount<"GBP">' is not assignable to type 'undefined'.
```

## 71. Giving back a part of a booking without saying whether they still come

```ts
await cookery.payments.refund({ bookings: "id" }, { amount: money(20, "GBP") });
```

```text
Argument of type '{ amount: Amount<"GBP">; }' is not assignable to parameter of type 'PartOfRecord<"GBP"> | undefined'.
```

## 72. A bill that creates something else

```ts
creates: { bookings: { classId: "x" } },
```

```text
Object literal may only specify known properties, and 'bookings' does not exist in type 'Problem<"for is a record that exists. Start another payment to create one.">'.
```

## 73. A renewing payment that ends

```ts
await cookery.payments.start({
```

```text
Argument of type '{ title: string; amount: Amount<"GBP">; returnTo: "/"; every: "year"; opens: { recipes: string; }; until: Date; }' is not assignable to parameter of type 'Sale<{ readonly name: "Mill Street Cookery School"; readonly timeZone: "Europe/London"; readonly languages: readonly ["en-GB"]; readonly email: { readonly from: "hello@millstreet.example"; }; readonly data: ...; readonly accounts: ...; readonly pa […]
Property '[problem]' is missing in type 'Date' but required in type 'Problem<"A payment that renews has no end date. Leave every out, or cancel it later.">'.
```

## 74. A renewing payment for a list

```ts
await cookery.payments.start({
```

```text
Argument of type '{ title: string; amount: Amount<"GBP">; returnTo: "/"; every: "year"; creates: { bookings: { classId: string; }[]; }; }' is not assignable to parameter of type 'Sale<{ readonly name: "Mill Street Cookery School"; readonly timeZone: "Europe/London"; readonly languages: readonly ["en-GB"]; readonly email: { readonly from: "hello@millstreet.example"; }; readonly data: ...; readonly accounts: ...; reado […]
```

## 75. `once` without a record

```ts
await cookery.payments.start({
```

```text
Argument of type '{ title: string; amount: Amount<"GBP">; returnTo: "/"; opens: { recipes: string; }; once: string; }' is not assignable to parameter of type 'Sale<{ readonly name: "Mill Street Cookery School"; readonly timeZone: "Europe/London"; readonly languages: readonly ["en-GB"]; readonly email: { readonly from: "hello@millstreet.example"; }; readonly data: ...; readonly accounts: ...; readonly payments: ...; } […]
Type 'string' is not assignable to type 'Problem<"A subscription has no name: a new one for the same record takes over from the old one."> | Problem<"once names a bill: pass for, with the record that it is for."> | undefined'.
```

## 76. A typo in the record that was paid for

```ts
look(payment.for?.booking);
```

```text
Property 'booking' does not exist on type '{ readonly bookings: string; } & {}'. Did you mean 'bookings'?
```

## 77. Looking up by an empty value

```ts
await cookery.data.bookings.get({ accountId: undefined, classId: "x" });
```

```text
Type 'undefined' is not assignable to type 'string'.
```

## 78. Someone else's records through `mine`

```ts
await cookery.data.bookings.mine.list({ where: { accountId: "x" } });
```

```text
Object literal may only specify known properties, and 'accountId' does not exist in type 'Omit<Where<{ readonly classId: ReferenceField<"classes", false, false, false>; }> & { readonly id?: OneOf | undefined; readonly version?: string | undefined; readonly createdAt?: Range<...> | undefined; readonly updatedAt?: Range<...> | undefined; } & ... & ..., "accountId"> & Checked<...>'.
```

## 79. A private link without asking for it

```ts
look((await wedding.data.households.get("id"))!.invitation);
```

```text
Property 'invitation' does not exist on type '{ readonly id: string; readonly version: string; readonly createdAt: Date; readonly updatedAt: Date; readonly paymentId: string | null; readonly name: string; readonly email: string; readonly guests: ...; readonly repliedAt: Date | null; }'.
```

## 80. Access to a page that always exists

```ts
await cookery.access.has("home", "id");
```

```text
Argument of type '"home"' is not assignable to parameter of type '"bookings" | "classes" | "recipes"'.
```

## 81. A name that accounts already have

```ts
defineSite({ ...basics, data: {}, accounts: { join: "anyone", fields: { email: field.text() } } });
```

```text
Type 'Field<"text", string, string, false, false, false, false> & InLanguages<false, never>' is not assignable to type 'Field<"text", string, string, false, false, false, false> & InLanguages<false, never> & Problem<"Pakshi already keeps email here. Remove it.">'.
```

## 82. A read-only field in a list, which staff can't fill in

```ts
menus: records({
```

```text
Type 'Collection<"records", { readonly dishes: ListField<{ readonly sold: Field<"number", number, number, false, false, false, true> & { readonly whole: true; }; }, false, false, false>; }, ... 4 more ..., boolean>' is not assignable to type 'Collection<"records", { readonly dishes: ListField<{ readonly sold: Field<"number", number, number, false, false, false, true> & { readonly whole: true; }; }, false, false, fals […]
Property '[problem]' is missing in type 'Field<"number", number, number, false, false, false, true> & { readonly whole: true; }' but required in type 'Problem<"Staff can't fill in sold when they add a record. Give it a default, optional: true, or set staff: \"read\".">'.
```

## 85. A bill without a name

```ts
await bunkhouse.payments.start({ ...tidy, for: { stays: "id" } });
```

```text
Argument of type '{ title: "x"; amount: Amount<"GBP">; returnTo: "/"; for: { stays: string; }; }' is not assignable to parameter of type 'Sale<{ readonly name: "Cwm Glas Bunkhouse"; readonly timeZone: "Europe/London"; readonly languages: readonly ["en-GB"]; readonly email: { readonly from: "stay@cwmglas.example"; }; readonly data: { readonly home: Collection<...>; ... 4 more ...; readonly lockers: Collection<...>; }; […]
Property 'every' is missing in type '{ title: "x"; amount: Amount<"GBP">; returnTo: "/"; for: { stays: string; }; }' but required in type '{ every: "month" | "year"; opens?: TurnedOff<"Access belongs to accounts. Add accounts: { join: \"anyone\" } to defineSite in src/site.ts."> | undefined; once?: Problem<...> | undefined; }'.
```

## 86. A subscription with a name

```ts
await bunkhouse.payments.start({ ...tidy, for: { lockers: "id" }, every: "month", once: "locker" });
```

```text
Argument of type '{ title: "x"; amount: Amount<"GBP">; returnTo: "/"; for: { lockers: string; }; every: "month"; once: string; }' is not assignable to parameter of type 'Sale<{ readonly name: "Cwm Glas Bunkhouse"; readonly timeZone: "Europe/London"; readonly languages: readonly ["en-GB"]; readonly email: { readonly from: "stay@cwmglas.example"; }; readonly data: { readonly home: Collection<...>; ... 4 more ...; reado […]
Type 'string' is not assignable to type 'Problem<"A subscription has no name: a new one for the same record takes over from the old one.">'.
```

## 87. A subscription for a record that also creates one

```ts
creates: { lockers: { name: "x" } },
```

```text
Object literal may only specify known properties, and 'lockers' does not exist in type 'Problem<"for is a record that exists. Start another payment to create one.">'.
```

## 88. An end without access

```ts
await bunkhouse.payments.start({ ...tidy, until: new Date() });
```

```text
Argument of type '{ title: "x"; amount: Amount<"GBP">; returnTo: "/"; until: Date; }' is not assignable to parameter of type 'Sale<{ readonly name: "Cwm Glas Bunkhouse"; readonly timeZone: "Europe/London"; readonly languages: readonly ["en-GB"]; readonly email: { readonly from: "stay@cwmglas.example"; }; readonly data: { readonly home: Collection<...>; ... 4 more ...; readonly lockers: Collection<...>; }; readonly pa […]
Property 'opens' is missing in type '{ title: "x"; amount: Amount<"GBP">; returnTo: "/"; until: Date; }' but required in type '{ opens: TurnedOff<"Access belongs to accounts. Add accounts: { join: \"anyone\" } to defineSite in src/site.ts.">; until?: Date | undefined; }'.
```

## 89. A refund of a payment or a record, whichever there is

```ts
amount: money(5, "GBP"),
```

```text
Object literal may only specify known properties, and 'amount' does not exist in type 'Problem<"Pass a payment ID or a record, not either. They take different options.">'.
```

## 90. Counting by halves

```ts
capacity: { max: 8, per: ["day"], counts: "hours" },
```

```text
Type '"hours"' is not assignable to type '"hours" & Problem<"\"hours\" isn't a required whole number in this collection.">'.
```

## 91. A capacity for each of a list

```ts
capacity: { max: 1, per: ["fitterIds"] },
```

```text
Type '["fitterIds"]' is not assignable to type 'readonly ["fitterIds"] & readonly never[]'.
```

## 92. No two lists alike

```ts
records({ fields: { tags: field.select({ options: ["a", "b"], many: true }) }, unique: ["tags"] });
```

```text
Type 'string' is not assignable to type 'readonly [never, ...never[]]'.
```

## 93. A period between one field and itself

```ts
records({ fields: { day: field.date() }, capacity: { max: 1, during: ["day", "day"] } });
```

```text
Type '["day", "day"]' is not assignable to type 'readonly ["day", "day"] & Problem<"during needs two different fields: when it starts and when it ends.">'.
```

## 94. Making a record by its private link

```ts
await bunkhouse.data.stays.upsert({ link: "token" }, { name: "x" });
```

```text
Argument of type '{ link: string; }' is not assignable to parameter of type 'never'.
```

## 95. A read-only list on content

```ts
pages: content({
```

```text
Type 'Collection<"content", { readonly tags: ListField<{ readonly name: Field<"text", string, string, false, false, false, false> & InLanguages<false, never>; }, false, false, true>; }, ... 4 more ..., false>' is not assignable to type 'Collection<"content", { readonly tags: ListField<{ readonly name: Field<"text", string, string, false, false, false, false> & InLanguages<false, never>; }, false, false, true>; }, ... […]
Property '[problem]' is missing in type 'ListField<{ readonly name: Field<"text", string, string, false, false, false, false> & InLanguages<false, never>; }, false, false, true>' but required in type 'Problem<"Only staff write content, so nobody could fill in tags. Keep it in a collection made with records().">'.
```

## 96. A read-only field in a block

```ts
pages: content({
```

```text
Type 'Collection<"content", { readonly body: BlocksField<FieldsOfBlocks<{ readonly hero: { readonly views: Field<"number", number, number, false, false, false, true> & { readonly whole: true; }; }; }>, false, false, false>; }, ... 4 more ..., false>' is not assignable to type 'Collection<"content", { readonly body: BlocksField<FieldsOfBlocks<{ readonly hero: { readonly views: Field<"number", number, number, false, fa […]
Property '[problem]' is missing in type 'Field<"number", number, number, false, false, false, true> & { readonly whole: true; }' but required in type 'Problem<"Only staff write content, so nobody could fill in views. Keep it in a collection made with records().">'.
```

## 97. A block with a field called `type`

```ts
pages: content({
```

```text
Type 'Collection<"content", { readonly body: BlocksField<FieldsOfBlocks<{ readonly banner: { readonly type: Field<"number", number, number, false, false, false, false> & { readonly whole: true; }; }; }>, false, false, false>; }, ... 4 more ..., false>' is not assignable to type 'Collection<"content", { readonly body: BlocksField<FieldsOfBlocks<{ readonly banner: { readonly type: Field<"number", number, number, false, […]
Property '[problem]' is missing in type 'Field<"number", number, number, false, false, false, false> & { readonly whole: true; }' but required in type 'Problem<"Pakshi already keeps type here. Remove it.">'.
```

## 99. A buyer who may be somebody else

```ts
look((await bunkhouse.payments.list({ stays: "id" })).map(({ buyer }) => buyer.email));
```

```text
'buyer' is possibly 'null'.
```

## 100. A renewing payment for content

```ts
await bunkhouse.payments.start({ ...tidy, every: "month", for: { dorms: "id" } });
```

```text
Object literal may only specify known properties, and 'dorms' does not exist in type 'OneRecord<{ readonly name: "Cwm Glas Bunkhouse"; readonly timeZone: "Europe/London"; readonly languages: readonly ["en-GB"]; readonly email: { readonly from: "stay@cwmglas.example"; }; readonly data: { readonly home: Collection<"single", ... 5 more ..., true>; ... 4 more ...; readonly lockers: Collection<...>; }; re...'.
```

## 101. A mistake in the second of two capacities

```ts
{ max: 2, during: ["start", "ends"] },
```

```text
Type '["start", "ends"]' is not assignable to type 'readonly ["start", "ends"] & Problem<"during needs two dates or two times that every record has.">'.
```

## 102. A second capacity from a missing field

```ts
lessons: records({
```

```text
Type 'Collection<"records", { teacherId: ReferenceField<"teachers", false, false, false>; starts: Field<"datetime", Date, Date, false, false, false, false>; ends: Field<...>; }, ... 4 more ..., boolean>' is not assignable to type 'Collection<"records", { teacherId: ReferenceField<"teachers", false, false, false>; starts: Field<"datetime", Date, Date, false, false, false, false>; ends: Field<...>; }, ... 4 more ..., b […]
[…] Problem<"\"teachers\" has no field \"places\".">; }; }]'.
```

## 103. Access for a box that may be ticked

```ts
await cookery.payments.start({
```

```text
Argument of type '{ title: "x"; amount: Amount<"GBP">; returnTo: "/"; opens: { recipes: string; }; every?: "year" | undefined; }' is not assignable to parameter of type 'Sale<{ readonly name: "Mill Street Cookery School"; readonly timeZone: "Europe/London"; readonly languages: readonly ["en-GB"]; readonly email: { readonly from: "hello@millstreet.example"; }; readonly data: ...; readonly accounts: ...; readonly payme […]
[…] Problem<"for is a record that exists. Start another payment to create one."> | undefined; until?: undefined; }'.
```

## 104. A place for a box that may be ticked

```ts
await bunkhouse.payments.start({
```

```text
Argument of type '{ title: "x"; amount: Amount<"GBP">; returnTo: "/"; creates: { lockers: { name: string; }; }; every?: "month" | undefined; }' is not assignable to parameter of type 'Sale<{ readonly name: "Cwm Glas Bunkhouse"; readonly timeZone: "Europe/London"; readonly languages: readonly ["en-GB"]; readonly email: { readonly from: "stay@cwmglas.example"; }; readonly data: { readonly home: Collection<...>; ... 4 m […]
```

## 105. The notes of somebody else's payment

```ts
.map((payment) => payment.metadata);
```

```text
Property 'metadata' does not exist on type 'PaidFor<{ readonly name: "Cwm Glas Bunkhouse"; readonly timeZone: "Europe/London"; readonly languages: readonly ["en-GB"]; readonly email: { readonly from: "stay@cwmglas.example"; }; readonly data: { readonly home: Collection<"single", ... 5 more ..., true>; ... 4 more ...; readonly lockers: Collection<...>; }; read...'.
```

## 106. Two records without fields for one subscription

```ts
await permits.payments.start({ ...tidy, every: "year", creates: { permits: [{}, {}] } });
```

```text
Argument of type '{ title: "x"; amount: Amount<"GBP">; returnTo: "/"; every: "year"; creates: { permits: {}[]; }; }' is not assignable to parameter of type 'Sale<{ readonly name: "x"; readonly timeZone: "Europe/London"; readonly languages: readonly ["en"]; readonly email: { readonly from: "x@example.com"; }; readonly payments: { readonly currencies: { readonly GBP: "stripe"; }; }; readonly accounts: ...; readonly dat […]
```

## 107. A private link as the key of one's own record

```ts
await permits.data.addresses.mine.upsert({ link: "token" }, { street: "x" });
```

```text
Type '"token"' is not assignable to type '"token" & Problem<"\"link\" isn't part of a unique rule, so it can't be in the key.">'.
```

## 108. A rule without fields

```ts
records({ fields: { name: field.text() }, unique: [[]] });
```

```text
Type '[]' is not assignable to type '"name" | readonly ["name", ..."name"[]]'.
```

## 109. `answers` on a form where staff add questions

```ts
data: { enquiries: form({ staffQuestions: true, fields: { answers: field.text() } }) },
```

```text
Type 'Field<"text", string, string, false, false, false, false> & InLanguages<false, never>' is not assignable to type 'Field<"text", string, string, false, false, false, false> & InLanguages<false, never> & Problem<"Pakshi keeps the answers to staff's questions here. Choose another name.">'.
```

## 110. Asking what is left without the teacher

```ts
await school2.data.lessons.left({ starts: new Date(), ends: new Date() });
```

```text
Property 'teacherId' is missing in type '{ starts: Date; ends: Date; }' but required in type '{ readonly ends: Date; readonly starts: Date; readonly teacherId: string; }'.
```

## 111. An empty list of capacities

```ts
records({ fields: { day: field.date() }, capacity: [] });
```

```text
Type '[]' is not assignable to type '((CapacityRule | readonly [CapacityRule, ...CapacityRule[]]) & (readonly [RuleProblems<{ readonly day: Field<"date", string, string, false, false, false, false>; }, CapacityRule, false>, ...RuleProblems<...>[]] | RuleProblems<...>)) | undefined'.
Type '[]' is not assignable to type 'readonly [CapacityRule, ...CapacityRule[]] & { readonly name?: string | undefined; readonly max: Problem<"max needs a number, or a reference and a number there, as in { classId: \"places\" }.">; readonly per?: ... | undefined; readonly during?: unknown; readonly counts?: Problem<...> | undefined; readonly when?: Whe...'.
```

## 112. What is left, when the rules count different things

```ts
await pool.data.swims.left({ starts: new Date(), ends: new Date() });
```

```text
This expression is not callable.
Type 'Unavailable<"The rules of this capacity count different fields, so there isn't one number. Give each rule a name, as in { name: \"bus\", max: 48 }, and ask about one with left(\"bus\").">' has no call signatures.
```

## 113. Looking up one's own record by something that isn't a key

```ts
await permits.data.addresses.mine.get({ street: "x" });
```

```text
Type '"x"' is not assignable to type '"x" & Problem<"\"street\" isn't part of a unique rule, so it can't be in the key.">'.
```

## 114. The same with a date

```ts
await permits.data.addresses.mine.get(new Date());
```

```text
Argument of type 'Date' is not assignable to parameter of type 'Date & { readonly getDate: Problem<"\"getDate\" isn't part of a unique rule, so it can't be in the key.">; readonly getDay: Problem<"\"getDay\" isn't part of a unique rule, so it can't be in the key.">; ... 42 more ...; readonly [toPrimitive]: Problem<...>; }'.
```

## 115. Whether somebody else's payment belongs to a subscription

```ts
(await bunkhouse.payments.list({ stays: "id" })).some((payment) => payment.subscription !== null),
```

```text
Property 'subscription' does not exist on type 'PaidFor<{ readonly name: "Cwm Glas Bunkhouse"; readonly timeZone: "Europe/London"; readonly languages: readonly ["en-GB"]; readonly email: { readonly from: "stay@cwmglas.example"; }; readonly data: { readonly home: Collection<"single", ... 5 more ..., true>; ... 4 more ...; readonly lockers: Collection<...>; }; read...'.
```

## 116. A typo beside a good key

```ts
await cookery.data.bookings.get({ accountId: "a", classId: "x", clas: "y" });
```

```text
Type '"y"' is not assignable to type '"y" & Problem<"\"clas\" isn't part of a unique rule, so it can't be in the key.">'.
```

## 117. The name of an open bill, which may be somebody's email

```ts
look((await bunkhouse.payments.bills({ stays: "id" })).map((bill) => bill.once));
```

```text
Property 'once' does not exist on type 'OpenBill<"GBP">'.
```

## 118. Accounts without an address for the codes

```ts
defineSite({ ...silent, data: {}, accounts: { join: "anyone" } });
```

```text
Argument of type '{ name: "x"; timeZone: "Europe/London"; languages: readonly ["en"]; data: {}; accounts: { join: "anyone"; }; }' is not assignable to parameter of type '{ readonly name: "x"; readonly timeZone: "Europe/London"; readonly languages: readonly ["en"]; readonly data: {}; readonly accounts: { readonly join: "anyone"; }; } & UnknownKeys<{ readonly name: "x"; readonly timeZone: "Europe/London"; readonly lang […]
Property 'email' is missing in type '{ name: "x"; timeZone: "Europe/London"; languages: readonly ["en"]; data: {}; accounts: { join: "anyone"; }; }' but required in type '{ email: Problem<"accounts needs email, for sign-in codes. Add email: { from: \"hello@your-domain.example\" }.">; }'.
```

## 119. Payments without an address for the receipts

```ts
defineSite({ ...silent, data: {}, payments: { currencies: { GBP: "stripe" } } });
```

```text
Argument of type '{ name: "x"; timeZone: "Europe/London"; languages: readonly ["en"]; data: {}; payments: { currencies: { GBP: "stripe"; }; }; }' is not assignable to parameter of type '{ readonly name: "x"; readonly timeZone: "Europe/London"; readonly languages: readonly ["en"]; readonly data: {}; readonly payments: { readonly currencies: { readonly GBP: "stripe"; }; }; } & UnknownKeys<...> & ... & ... & UnknownOpti […]
Property 'email' is missing in type '{ name: "x"; timeZone: "Europe/London"; languages: readonly ["en"]; data: {}; payments: { currencies: { GBP: "stripe"; }; }; }' but required in type '{ email: Problem<"payments needs email, for receipts. Add email: { from: \"hello@your-domain.example\" }.">; }'.
```

## 120. An email from a site that sends none

```ts
await quiet.email.send({ to: "staff", subject: "x", text: "x" });
```

```text
Property 'send' does not exist on type 'TurnedOff<"Add email: { from: \"hello@your-domain.example\" } to defineSite in src/site.ts.">'.
```

## 121. Hiding a field that must be filled in

```ts
content({ fields: event, showIf: { title: { kind: "Online" } } });
```

```text
Object literal may only specify known properties, and 'kind' does not exist in type 'Problem<"title reads as null while it's hidden, so it must be optional.">'.
```

## 122. Showing a field for an option that doesn't exist

```ts
content({ fields: event, showIf: { venue: { kind: "Offline" } } });
```

```text
Type '"Offline"' is not assignable to type 'Test<"In person" | "Online"> | undefined'.
```

## 123. The address of an entry without a page

```ts
look((await paper.data.authors.get("id", { language: "en" }))!.url);
```

```text
Property 'url' does not exist on type '{ readonly id: string; readonly publishedAt: Date; readonly languages: readonly ("en" | "fr" | "mfe")[]; readonly name: string; readonly portrait: ImageValue | null; }'.
```

## 124. Search data of an entry without a page

```ts
look((await paper.data.authors.get("id", { language: "en" }))!.seo);
```

```text
Property 'seo' does not exist on type '{ readonly id: string; readonly publishedAt: Date; readonly languages: readonly ("en" | "fr" | "mfe")[]; readonly name: string; readonly portrait: ImageValue | null; }'.
```

## 125. Text with parts, without saying how they look

```ts
look(RichText({ value: story.body }));
```

```text
Argument of type '{ value: RichTextValue<BlockValues<FieldsOfBlocks<{ readonly photo: { photo: Field<"image", ImageValue, File | ImageValue, false, false, false, false>; caption: Field<"text", string, ... 4 more ..., false> & InLanguages<...>; }; readonly quote: { words: Field<...> & InLanguages<...>; who: Field<...> & InLanguages<.....' is not assignable to parameter of type '{ value: RichTextValue<BlockValues<Field […]
```

## 126. One of the parts forgotten

```ts
look(RichText({ value: story.body, blocks: { photo: () => null } }));
```

```text
Property 'quote' is missing in type '{ photo: () => null; }' but required in type '{ readonly photo: (block: { readonly id: string; readonly photo: ImageValue; readonly caption: string | null; }) => ReactNode; readonly quote: (block: { readonly id: string; readonly words: string; readonly who: string; }) => ReactNode; }'.
```

## 127. A field with the name of the search data

```ts
data: { pages: content({ path: "/$slug", fields: { seo: field.text() } }) },
```

```text
Type 'Collection<"content", { readonly seo: Field<"text", string, string, false, false, false, false> & InLanguages<false, never>; }, [], false, {}, string, true>' is not assignable to type 'Collection<"content", { readonly seo: Field<"text", string, string, false, false, false, false> & InLanguages<false, never>; }, [], false, {}, string, true> & ...'.
Property '[problem]' is missing in type 'Field<"text", string, string, false, false, false, false> & InLanguages<false, never>' but required in type 'Problem<"Pakshi uses the name seo itself. Remove the field, or choose another name.">'.
```

## 128. The time of the last change, by which Studio sorts what staff write

```ts
data: { notes: content({ fields: { updatedAt: field.datetime() } }) },
```

```text
Type 'Collection<"content", { readonly updatedAt: Field<"datetime", Date, Date, false, false, false, false>; }, [], false, {}, string, false>' is not assignable to type 'Collection<"content", { readonly updatedAt: Field<"datetime", Date, Date, false, false, false, false>; }, [], false, {}, string, false> & ...'.
Property '[problem]' is missing in type 'Field<"datetime", Date, Date, false, false, false, false>' but required in type 'Problem<"Pakshi uses the name updatedAt itself. Remove the field, or choose another name.">'.
```

## 129. Searching without the feature

```ts
await cookery.search.find("bread");
```

```text
Property 'find' does not exist on type 'TurnedOff<"Add search: { articles: [\"title\", \"body\"] } to defineSite in src/site.ts, with the collections and fields to look in.">'.
```

## 130. A field that doesn't exist

```ts
defineSite({ ...basics, data: library, search: { books: ["titel"] } });
```

```text
Type '"titel"' is not assignable to type '"titel" & Problem<"\"books\" has no field \"titel\".">'.
```

## 131. Showing words that may be private, without checking

```ts
look((await readers.search.find("x")).map(({ passage }) => passage.text.length));
```

```text
'passage.text' is possibly 'null'.
```

## 132. A field without words

```ts
defineSite({ ...basics, data: library, search: { books: ["pages"] } });
```

```text
Type '"pages"' is not assignable to type '"pages" & Problem<"Search needs words, and \"pages\" has none.">'.
```

## 133. Records, which nobody published

```ts
defineSite({ ...basics, data: library, search: { loans: ["name"] } });
```

```text
Type '["name"]' is not assignable to type 'readonly ["name"] & Problem<"Search looks in what staff publish. \"loans\" isn't content(), or a single() with a path.">'.
```

## 134. A collection that isn't searched

```ts
await archive.search.find("silence", { in: ["films"] });
```

```text
Type '"films"' is not assignable to type 'SearchNames<{ readonly name: "A teacher's archive"; readonly timeZone: "Asia/Kolkata"; readonly languages: readonly ["en-IN"]; readonly data: { readonly talks: Collection<"content", { readonly title: Field<"text", string, string, false, false, false, false> & InLanguages<...>; readonly slug: Field<...> & InLanguages...'.
```

## 135. A title on a quote, which has none

```ts
look((await archive.search.find("silence")).map(({ entry }) => entry.title));
```

```text
Property 'title' does not exist on type '{ readonly id: string; readonly publishedAt: Date; readonly languages: readonly "en-IN"[]; readonly url: string; readonly seo: Seo; readonly title: string; readonly slug: string; readonly video: FileValue; } | ... | ...'.
```

## 136. A capacity for an option that doesn't exist

```ts
capacity: { max: 1, during: ["starts", "ends"], when: { format: "Hall" } },
```

```text
Type '"Hall"' is not assignable to type '"Hall" & (Test<"In the hall" | "Online"> | undefined)'.
```

## 137. A capacity on content with a missing field

```ts
content({ fields: evening, capacity: { max: 1, during: ["starts", "end"] } });
```

```text
Type '["starts", "end"]' is not assignable to type 'readonly ["starts", "end"] & Problem<"during needs two dates or two times that every record has.">'.
```

## 138. A public transcript of a private video

```ts
talks: content({
```

```text
Type 'Collection<"content", { readonly video: Field<"file", FileValue, File | FileValue, false, false, true, false>; readonly words: Field<"transcript", TranscriptValue, ... 4 more ..., false> & ... & InLanguages<...>; }, ... 4 more ..., false>' is not assignable to type 'Collection<"content", { readonly video: Field<"file", FileValue, File | FileValue, false, false, true, false>; readonly words: Field<"transcript",  […]
Property '[problem]' is missing in type 'Field<"transcript", TranscriptValue, File | TranscriptValue, false, false, false, false> & { readonly from: "video"; } & InLanguages<...>' but required in type 'Problem<"video is private, and this would show every word of it. Add private: true.">'.
```

## 139. A transcript of something that isn't there

```ts
talks: content({ fields: { video: field.file(), words: field.transcript({ from: "film" }) } }),
```

```text
Type 'Collection<"content", { readonly video: Field<"file", FileValue, File | FileValue, false, false, false, false>; readonly words: Field<"transcript", TranscriptValue, ... 4 more ..., false> & ... & InLanguages<...>; }, ... 4 more ..., false>' is not assignable to type 'Collection<"content", { readonly video: Field<"file", FileValue, File | FileValue, false, false, false, false>; readonly words: Field<"transcript" […]
Property '[problem]' is missing in type 'Field<"transcript", TranscriptValue, File | TranscriptValue, false, false, false, false> & { readonly from: "film"; } & InLanguages<...>' but required in type 'Problem<"There is no field \"film\" beside this one.">'.
```

## 140. The whole transcript of every talk in a list

```ts
look((await archive.data.talks.list()).items.map((talk) => talk.transcript));
```

```text
Property 'transcript' does not exist on type '{ readonly id: string; readonly publishedAt: Date; readonly languages: readonly "en-IN"[]; readonly url: string; readonly seo: Seo; readonly title: string; readonly slug: string; readonly video: FileValue; }'.
```

## 141. A contact form that emails staff, on a site without a sender

```ts
defineSite({
```

```text
Argument of type '{ name: "x"; timeZone: "Europe/London"; languages: readonly ["en"]; data: { enquiries: Collection<"form", { readonly message: Field<"text", string, string, false, false, false, false> & InLanguages<false, never>; }, ... 4 more ..., boolean> & ...; }; }' is not assignable to parameter of type '{ readonly name: "x"; readonly timeZone: "Europe/London"; readonly languages: readonly ["en"]; readonly data […]
[…] Problem<"notify sends an email. Add email: { from: \"hello@your-domain.example\" }.">; }'.
```

## 142. A private part inside a text

```ts
field.richText({ blocks: { clip: { url: field.text({ private: true }) } } });
```

```text
Type 'Field<"text", string, string, false, false, true, false> & InLanguages<false, never>' is not assignable to type 'Field<"text", string, string, false, false, true, false> & InLanguages<false, never> & Problem<"A block in a text can't have a private field, because the text goes to the page as a whole. Make a private field beside it.">'.
```

## 143. More like nothing

```ts
await archive.search.like({});
```

```text
Argument of type '{}' is not assignable to parameter of type 'OneEntry<SearchNames<{ readonly name: "A teacher's archive"; readonly timeZone: "Asia/Kolkata"; readonly languages: readonly ["en-IN"]; readonly data: { readonly talks: Collection<"content", { readonly title: Field<"text", string, string, false, false, false, false> & InLanguages<...>; readonly slug: Field<...> & In...'.
```

## 144. The address of a product without a page

```ts
look((await defineSite({ ...bakery, shop: { deliverTo: ["GB"] } }).shop.products.get("id"))!.url);
```

```text
Property 'url' does not exist on type '{ readonly id: string; readonly slug: string; readonly title: string; readonly description: RichTextValue<{}>; readonly images: readonly ImageValue[]; readonly categories: ...; readonly from: Money; readonly options: ...; readonly variants: ...; }'.
```

## 145. A component that would lose the pictures and quotes

```ts
Plain({ value: (await paper.data.articles.get("id", { language: "en" }))!.body });
```

```text
Type 'RichTextValue<BlockValues<FieldsOfBlocks<{ readonly photo: { readonly photo: Field<"image", ImageValue, File | ImageValue, false, false, false, false>; readonly caption: Field<"text", string, ... 4 more ..., false> & InLanguages<...>; }; readonly quote: ...; }>>>' is not assignable to type 'RichTextValue<{}>'.
```

## 146. A name that Pakshi keeps, inside a text

```ts
posts: content({
```

```text
Type 'Collection<"content", { readonly body: Field<"richText", RichTextValue<BlockValues<FieldsOfBlocks<{ readonly part: { readonly id: Field<"text", string, string, false, false, false, false> & InLanguages<false, never>; }; }>>>, ... 4 more ..., false> & ... & InLanguages<...>; }, ... 4 more ..., false>' is not assignable to type 'Collection<"content", { readonly body: Field<"richText", RichTextValue<BlockValues<Fi […]
Property '[problem]' is missing in type 'Field<"text", string, string, false, false, false, false> & InLanguages<false, never>' but required in type 'Problem<"Pakshi already keeps id here. Remove it.">'.
```

## 147. Search in nothing

```ts
search: { posts: [] },
```

```text
Type '[]' is not assignable to type 'readonly [] & Problem<"Name the fields to look in.">'.
```

## 148. A question for staff about a collection that isn't there

```ts
input: { roomId: field.reference({ to: "rooms" }) },
```

```text
Type 'ReferenceField<"rooms", false, false, false>' is not assignable to type 'ReferenceField<"rooms", false, false, false> & Problem<"There is no collection \"rooms\" in data.">'.
```

## 149. A field that shows only when it has a value itself

```ts
content({ fields: event, showIf: { venue: { venue: "Hall" } } });
```

```text
Object literal may only specify known properties, and 'venue' does not exist in type 'Where<Omit<{ kind: Field<"select", "In person" | "Online", "In person" | "Online", false, false, false, false>; venue: Field<"text", string, string, true, false, false, false> & InLanguages<...>; title: Field<...> & InLanguages<...>; }, "venue">>'.
```

## 150. Hiding a field that every entry must have

```ts
showIf: { venue: { kind: "In person" } },
```

```text
Object literal may only specify known properties, and 'kind' does not exist in type 'Problem<"venue reads as null while it's hidden, so it must be optional.">'.
```

## 151. A reference inside a text

```ts
field.richText({ blocks: { related: { articleId: field.reference({ to: "articles" }) } } });
```

```text
Type 'ReferenceField<"articles", false, false, false>' is not assignable to type 'ReferenceField<"articles", false, false, false> & Problem<"include doesn't reach into a text. Make the reference a field beside it.">'.
```

## 152. A role that nobody can set

```ts
fields: { role: field.select({ options: ["member", "coach"], readOnly: true }) },
```

```text
Type 'Field<"select", "coach" | "member", "coach" | "member", false, false, false, true>' is not assignable to type 'Field<"select", "coach" | "member", "coach" | "member", false, false, false, true> & Problem<"A new account has no role yet, and visitors can't set it. Give it a default or optional: true.">'.
```

## 153. Search in a single without a page

```ts
search: { prices: ["note"] },
```

```text
Type '["note"]' is not assignable to type 'readonly ["note"] & Problem<"Search looks in what staff publish. \"prices\" isn't content(), or a single() with a path.">'.
```

## 154. A default that forgets a language

```ts
home: single({ fields: { title: field.text({ translated: true, default: { en: "Hello" } }) } }),
```

```text
Type 'Collection<"single", { readonly title: Field<"text", string, string, false, true, false, false> & InLanguages<true, { readonly en: "Hello"; }>; }, [], false, {}, string, false>' is not assignable to type 'Collection<"single", { readonly title: Field<"text", string, string, false, true, false, false> & InLanguages<true, { readonly en: "Hello"; }>; }, [], false, ..., string, false> & ...'.
Property '[problem]' is missing in type 'Field<"text", string, string, false, true, false, false> & InLanguages<true, { readonly en: "Hello"; }>' but required in type 'Problem<"The default of title has no text for pl. Add it.">'.
```

## 155. A default for each language, on a field that is the same in all of them

```ts
field.text({ default: { en: "Hello", pl: "Cześć" } });
```

```text
Type '{ en: "Hello"; pl: "Cześć"; }' is not assignable to type '{ readonly en: "Hello"; readonly pl: "Cześć"; } & Problem<"This field has one text for all languages. Add translated: true, or give it one text.">'.
```

## 156. A rule that nobody named so

```ts
await reception.data.guests.left("buss");
```

```text
No overload matches this call.
```

## 157. A rule without the place that it asks for

```ts
await reception.data.guests.left("tables");
```

```text
Argument of type 'string' is not assignable to parameter of type '{ readonly table: string; }'.
```

## 158. A limit for each account in a collection that belongs to nobody

```ts
capacity: { max: 2, per: ["accountId", "month"] },
```

```text
Type '["accountId", "month"]' is not assignable to type 'readonly ["accountId", "month"] & readonly "month"[]'.
```

## 159. A default that isn't a time

```ts
field.time({ default: "6.30pm" });
```

```text
Type '"6.30pm"' is not assignable to type '`${number}:${number}`'.
```

## 160. A private part inside a text, in a block with a label

```ts
blocks: { clip: { label: "Film", fields: { url: field.text({ private: true }) } } },
```

```text
Type 'Field<"text", string, string, false, false, true, false> & InLanguages<false, never>' is not assignable to type 'Field<"text", string, string, false, false, true, false> & InLanguages<false, never> & Problem<"A block in a text can't have a private field, because the text goes to the page as a whole. Make a private field beside it.">'.
```

## 161. Staff wait for an option that isn't there

```ts
records({ fields: request, waiting: { status: "Needs a yess" } });
```

```text
Type '"Needs a yess"' is not assignable to type 'Test<"Needs a yes" | "Yes"> | undefined'. Did you mean '"Needs a yes"'?
```

## 162. Staff wait for a field that isn't there

```ts
records({ fields: request, waiting: { state: "Yes" } });
```

```text
Object literal may only specify known properties, and 'state' does not exist in type 'Where<{ status: Field<"select", "Needs a yes" | "Yes", "Needs a yes" | "Yes", false, true, false, false>; }>'.
```

## 163. Something waits for staff where they can't see it

```ts
records({ fields: request, waiting: { status: "Needs a yes" }, staff: "hidden" });
```

```text
Type '{ status: "Needs a yes"; }' is not assignable to type 'Where<{ status: Field<"select", "Needs a yes" | "Yes", "Needs a yes" | "Yes", false, true, false, false>; }> & Problem<"staff: \"hidden\" keeps staff from seeing these records, so nobody would find what waits. Remove one of the two.">'.
```

## 164. Something waits in a form, where every new entry does

```ts
form({ fields: request, waiting: { status: "Needs a yes" } });
```

```text
Object literal may only specify known properties, and 'waiting' does not exist in type '{ label?: string | undefined; fields: { status: Field<"select", "Needs a yes" | "Yes", "Needs a yes" | "Yes", false, true, false, false>; }; staffQuestions?: false | undefined; notify?: undefined; }'.
```

## 165. The cart without a language, on a site with several

```ts
await boutique.cart.get();
```

```text
Expected 1 arguments, but got 0.
```

```ts
await boutique.cart.add("id");
```

```text
Expected 3 arguments, but got 1.
```

```ts
await boutique.checkout({ returnTo: "/order" });
```

```text
Property 'language' is missing in type '{ returnTo: "/order"; }' but required in type '{ returnTo: `/${string}`; language: "en" | "fr"; }'.
```

## 166. A language that the site doesn't have

```ts
await boutique.cart.set("id", 1, { language: "de" });
```

```text
Type '"de"' is not assignable to type '"en" | "fr"'.
```

## 167. A most for a field that holds only one

```ts
field.reference({ to: "pets", max: 4 });
```

```text
Type 'number' is not assignable to type 'undefined'.
```

## 168. A button that deals with a record, which isn't a message

```ts
dealsWithIt: true,
```

```text
Type 'boolean' is not assignable to type 'Problem<"Only a message from a form can be dealt with. Records leave Studio's first page when your code changes the field that is in their `waiting`.">'.
```

## 169. Records without an owner, that would keep an account

```ts
whenAccountDeleted: "refuse",
```

```text
Type 'string' is not assignable to type 'Problem<"These records belong to no account. Add owned: true.">'.
```
