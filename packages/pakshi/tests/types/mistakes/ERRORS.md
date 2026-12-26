# What the compiler says about each mistake

The check of the types writes this file from `mistakes.ts`, and fails when the compiler says something else. For each mistake it has the line that fails and the first line of the compiler's answer. Where TypeScript starts with a line of its own, the line with Pakshi's sentence follows. A type is cut after 160 characters, about where TypeScript stops for an agent. The check cuts it itself, because TypeScript's own place depends on the folder of the repository.

- 310 mistakes.
- 180 answer with a sentence of Pakshi's in the first line.
- 10 have the sentence in a later line.
- 120 are TypeScript's own message.

## 1. Code writes content

```ts
school.system.data.courses.create({ title: "Raag Yaman" });
```

```text
Object literal may only specify known properties, and 'title' does not exist in type 'Problem<"Only staff publish content, in Studio. Your code prepares a draft with site.system.data.<name>.drafts.create({ ... }). For entries that your code owns, make the collection with records().">'.
```

## 2. Code changes content

```ts
school.system.data.courses.update("id", { title: "Raag Yaman" });
```

```text
Argument of type 'string' is not assignable to parameter of type 'Problem<"Only staff change what is online. Your code prepares a draft with site.system.data.<name>.drafts.update(id, { ... }). Keep what your code owns in a collection made with records().">'.
```

## 3. A private field without asking for it

```ts
look((await school.system.data.courses.get({ id: "id" }))!.modules[0]!.lessons[0]!.video);
```

```text
Property 'video' does not exist on type '{ readonly id: string; readonly title: string; }'.
```

## 4. No check for null

```ts
look((await school.system.data.courses.get({ id: "id" })).title);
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
await school.shop.checkout();
```

```text
Property 'checkout' does not exist on type 'TurnedOff<"Add shop: { deliverTo: [\"GB\"] } to defineSite in src/site.ts.">'.
```

## 8. An event of a feature that is off

```ts
school.on("order.paid", { name: "x", run: () => {} });
```

```text
Argument of type '"order.paid"' is not assignable to parameter of type '"order.paid" & Problem<"Turn on shop in defineSite to get order.paid.">'.
```

## 9. Records without an owner, for the visitor

```ts
await food.data.lots.list({ limit: 5 });
```

```text
Object literal may only specify known properties, and 'limit' does not exist in type 'Problem<"lots has no owner, so only the business reaches its records. Use site.system.data.lots, and return only what this visitor may see. Add owned: true if each one belongs to the visitor who made it.">'.
```

## 10. No owner for an owned record

```ts
await food.system.data.referrals.create({ family: "Okafor", people: 4 });
```

```text
Property 'accountId' is missing in type '{ family: string; people: number; }' but required in type '{ readonly accountId: string; readonly family: string; readonly needs?: string | null | undefined; readonly people: number; readonly status?: "collected" | "pac…'.
```

## 11. A language that the site doesn't have

```ts
await paper.data.articles.list({ language: "de", limit: 10 });
```

```text
Type '"de"' is not assignable to type '"en" | "fr" | "mfe" | undefined'.
```

## 12. A reference by its short name

```ts
await paper.data.articles.list({ language: "en", where: { section: "id" }, limit: 5 });
```

```text
Type '"id"' is not assignable to type '"id" & Problem<"section follows a reference. Write section: { ... } with the fields of what it points at, or filter by sectionId.">'.
```

## 13. A read inside a batch

```ts
data.lots.get({ id: "id" });
```

```text
Property 'get' does not exist on type 'BatchWrites<Collection<"records", { name: Field<"text", string, string, false, false, false, "edit", "edit"> & InLanguages<false, never>; left: Field<"number", …'.
```

## 14. An async batch

```ts
await food.system.batch(async (data) => {
```

```text
Argument of type '(data: BatchClient<{ readonly referrals: Collection<"records", { family: Field<"text", string, string, false, false, false, "edit", "edit"> & InLanguages<false,…' is not assignable to parameter of type '(data: BatchClient<{ readonly referrals: Collection<"records", { family: Field<"text", string, string, false, false, false, "edit", "edit"> & InLanguages<false,…'.
Property '"The changes in a batch can't be async. Read and wait before site.batch, and only write in it."' is missing in type 'Promise<void>' but required in type 'Problem<"The changes in a batch can't be async. Read and wait before site.batch, and only write in it.">'.
```

## 15. An option of a select that doesn't exist

```ts
await food.system.data.referrals.list({ where: { status: "done" }, limit: 5 });
```

```text
Type '"done"' is not assignable to type 'Test<"collected" | "packed" | "waiting"> | undefined'.
```

## 16. A typo in an option

```ts
field.text({ optonal: true });
```

```text
Object literal may only specify known properties, but 'optonal' does not exist in type 'Common<false, false, "edit", "edit"> & { default?: undefined; multiline?: boolean | undefined; format?: "email" | "phone" | "url" | undefined; maxLength?: numbe…'. Did you mean to write 'optional'?
```

## 17. A typo in a feature

```ts
defineSite({ ...basics, data: {}, acounts: { join: "anyone" } });
```

```text
Object literal may only specify known properties, and 'join' does not exist in type 'Problem<"Pakshi has no \"acounts\". Put another author's feature in modules or extensions.">'.
```

## 18. A shop without payments

```ts
defineSite({ ...basics, data: {}, shop: { deliverTo: ["GB"] } });
```

```text
Object literal may only specify known properties, and 'deliverTo' does not exist in type 'Problem<"shop needs payments. Add payments: { currencies: { GBP: \"stripe\" } } to defineSite.">'.
```

## 19. A reference to a missing collection

```ts
data: { books: records({ fields: { authorId: field.reference({ to: "authors" }) } }) },
```

```text
Property '"authorId points at \"authors\", and data has no collection of that name."' is missing in type 'Collection<"records", { authorId: ReferenceField<"authors", false, false, "edit", "edit">; }, [], false, {}, "edit", boolean, true, false, false>' but required in type 'Problem<"authorId points at \"authors\", and data has no collection of that name.">'.
```

## 20. A reference that isn't called ...Id

```ts
books: records({ fields: { author: field.reference({ to: "authors" }) } }),
```

```text
Property '"Call this field authorId. It holds an ID, and include adds author."' is missing in type 'ReferenceField<"authors", false, false, "edit", "edit">' but required in type 'Problem<"Call this field authorId. It holds an ID, and include adds author.">'.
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
rows: () => [{ nam: "Asha" }],
```

```text
Object literal may only specify known properties, but 'nam' does not exist in type '{ readonly name: string; }'. Did you mean to write 'name'?
```

## 25. Several fields forgotten

```ts
await wedding.system.data.households.create({ name: "The Mehtas" });
```

```text
Type '{ name: string; }' is missing the following properties from type '{ readonly email: string; readonly guests: readonly { readonly id?: string | undefined; readonly comesTo?: readonly ("Ceremony" | "Mehndi" | "Reception")[] | nu…': email, guests
```

## 26. Increment, as in Prisma

```ts
await food.system.data.lots.update("id", { left: { increment: 1 } });
```

```text
Object literal may only specify known properties, and 'increment' does not exist in type '{ readonly add: number; }'.
```

## 27. An unknown thing to include

```ts
await paper.data.articles.get({ id: "id" }, { language: "en", include: { writer: true } });
```

```text
Object literal may only specify known properties, and 'writer' does not exist in type '{ readonly authors?: true | undefined; readonly section?: true | undefined; }'.
```

## 28. A single has no list

```ts
await wedding.data.wedding.list();
```

```text
Property 'list' does not exist on type 'SingleClient<Collection<"single", { headline: Field<"text", string, string, false, true, false, "edit", "edit"> & InLanguages<false, "Asha & Tom">; story: Field…'.
```

## 31. A filter with a value that may be missing

```ts
await food.system.data.referrals.list({ where: { accountId: maybe }, limit: 5 });
```

```text
Type 'string | undefined' is not assignable to type 'string & Problem<"accountId may be undefined, and that would match everything. Check it first.">'.
```

## 32. A typo in a filter, beside a good one

```ts
await food.system.data.referrals.list({ where: { status: "waiting", famly: "x" }, limit: 5 });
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
school.on("payment.payed", { name: "x", run: () => {} });
```

```text
Argument of type '"payment.payed"' is not assignable to parameter of type '"payment.payed" & Problem<"There is no \"payment.payed\". There are payment.paid and payment.refunded. If nobody pays, what it would create is gone by itself. A renewal sends subscription.renewed or subscription.payment_failed.">'.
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
Type 'string' is not assignable to type 'Problem<"accounts has no option \"signinPage\".">'.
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
Property '"The capacity counts \"seats\", and \"classes\" has no such field."' is missing in type 'Collection<"records", { classId: ReferenceField<"classes", false, false, "edit", "edit">; }, [], false, { readonly max: { readonly classId: "seats"; }; }, "edit…' but required in type 'Problem<"The capacity counts \"seats\", and \"classes\" has no such field.">'.
```

## 38. A capacity that isn't a number

```ts
bookings: records({
```

```text
Property '"The capacity counts \"title\" in \"classes\", which isn't a required whole number."' is missing in type 'Collection<"records", { classId: ReferenceField<"classes", false, false, "edit", "edit">; }, [], false, { readonly max: { readonly classId: "title"; }; }, "edit…' but required in type 'Problem<"The capacity counts \"title\" in \"classes\", which isn't a required whole number.">'.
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
Argument of type 'string' is not assignable to parameter of type 'Problem<"Only staff change what is online. Your code prepares a draft with site.system.data.<name>.drafts.update(id, { ... }). Keep what your code owns in a collection made with records().">'.
```

## 41. `left` without a capacity

```ts
food.system.data.lots.left({ classId: "id" });
```

```text
Object literal may only specify known properties, and 'classId' does not exist in type 'Problem<"Add capacity to this collection in src/site.ts, as in capacity: { max: { classId: \"places\" } }.">'.
```

## 42. A payment that creates content

```ts
creates: { classes: { title: "x" } },
```

```text
Object literal may only specify known properties, and 'classes' does not exist in type 'Problem<"for is a record that exists. Start another payment to create one."> | (Required<Pick<NewRecords<{ readonly home: Collection<"single", { headline: Field…'.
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
Type '{}' is not assignable to type 'Problem<"for is a record that exists. Start another payment to create one."> | (Required<Pick<NewRecords<{ readonly home: Collection<"single", { headline: Field…'.
```

## 45. An event for an unpaid payment

```ts
cookery.on("payment.failed", { name: "x", run: () => {} });
```

```text
Argument of type '"payment.failed"' is not assignable to parameter of type '"payment.failed" & Problem<"There is no \"payment.failed\". There are payment.paid and payment.refunded. If nobody pays, what it would create is gone by itself. A renewal sends subscription.renewed or subscription.payment_failed.">'.
```

## 46. A read-only field that nobody can fill in

```ts
data: { classes: records({ fields: { left: field.number({ staff: "read" }) } }) },
```

```text
Property '"Staff can't fill in left when they add a record. Give it a default, optional: true, or set staff: \"read\" on the collection."' is missing in type 'Field<"number", number, number, false, false, false, "read", "edit"> & { readonly whole: true; }' but required in type 'Problem<"Staff can't fill in left when they add a record. Give it a default, optional: true, or set staff: \"read\" on the collection.">'.
```

## 47. A read-only field on content

```ts
data: { articles: content({ fields: { views: field.number({ staff: "read", default: 0 }) } }) },
```

```text
Property '"Only staff write content, so nobody could fill in views. Keep it in a collection made with records()."' is missing in type 'Field<"number", number, number, false, true, false, "read", "edit"> & { readonly whole: true; }' but required in type 'Problem<"Only staff write content, so nobody could fill in views. Keep it in a collection made with records().">'.
```

## 48. `owned` without accounts

```ts
notes: records({ owned: true, whenAccountDeleted: "delete", fields: { text: field.text() } }),
```

```text
Property '"owned needs accounts. Add accounts to the site, or needs: [\"accounts\"] to the extension."' is missing in type 'Collection<"records", { text: Field<"text", string, string, false, false, false, "edit", "edit"> & InLanguages<false, never>; }, [], true, {}, "edit", boolean, …' but required in type 'Problem<"owned needs accounts. Add accounts to the site, or needs: [\"accounts\"] to the extension.">'.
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
Property '"The capacity counts \"places\" in \"classes\", which isn't a required whole number."' is missing in type 'Collection<"records", { classId: ReferenceField<"classes", false, false, "edit", "edit">; }, [], false, { readonly max: { readonly classId: "places"; }; }, "edi…' but required in type 'Problem<"The capacity counts \"places\" in \"classes\", which isn't a required whole number.">'.
```

## 54. Asking what is left without the day

```ts
await hostel.system.data.stays.left({ dormId: "x" });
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
await hostel.system.data.stays.upsert({ night: "2027-01-01" }, { people: 2 });
```

```text
Property 'dormId' is missing in type '{ people: number; }' but required in type 'Omit<{ readonly dormId: string; readonly night: string; readonly people: number; }, "night">'.
```

## 58. Upsert of an owned record without its owner

```ts
await cookery.system.data.bookings.upsert({ classId: "x" }, {});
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
Property '"Pakshi uses the name paymentId itself. Remove the field, or choose another name."' is missing in type 'Field<"text", string, string, true, false, false, "edit", "edit"> & InLanguages<false, never>' but required in type 'Problem<"Pakshi uses the name paymentId itself. Remove the field, or choose another name.">'.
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
Type 'string' is not assignable to type 'Problem<"classes has no owner, so only the business starts a payment for its records. Use site.system.payments.start.">'.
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
Type '"dogs"' is not assignable to type '"dogs" & Problem<"capacity has no option \"count\". It has name, max, per, during, counts and where.">'.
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
Property '"max needs a number, or a reference and a number there, as in { classId: \"places\" }."' is missing in type '{}' but required in type 'Problem<"max needs a number, or a reference and a number there, as in { classId: \"places\" }.">'.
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
Argument of type '{ title: string; amount: Amount<"GBP">; returnTo: "/"; every: "year"; opens: { recipes: string; }; until: Date; }' is not assignable to parameter of type 'Sale<{ name: "Mill Street Cookery School"; timeZone: "Europe/London"; languages: readonly ["en-GB"]; email: { readonly from: "hello@millstreet.example"; }; data…'.
Property '"A payment that renews has no end date. Leave every out, or cancel it later."' is missing in type 'Date' but required in type 'Problem<"A payment that renews has no end date. Leave every out, or cancel it later.">'.
```

## 74. A renewing payment for a list

```ts
await cookery.payments.start({
```

```text
Argument of type '{ title: string; amount: Amount<"GBP">; returnTo: "/"; every: "year"; creates: { bookings: { classId: string; }[]; }; }' is not assignable to parameter of type 'Sale<{ name: "Mill Street Cookery School"; timeZone: "Europe/London"; languages: readonly ["en-GB"]; email: { readonly from: "hello@millstreet.example"; }; data…'.
```

## 75. `once` without a record

```ts
await cookery.payments.start({
```

```text
Argument of type '{ title: string; amount: Amount<"GBP">; returnTo: "/"; opens: { recipes: string; }; once: string; }' is not assignable to parameter of type 'Sale<{ name: "Mill Street Cookery School"; timeZone: "Europe/London"; languages: readonly ["en-GB"]; email: { readonly from: "hello@millstreet.example"; }; data…'.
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
await cookery.system.data.bookings.get({ accountId: undefined, classId: "x" });
```

```text
Type 'undefined' is not assignable to type 'string'.
```

## 78. Someone else's records in a page

```ts
await cookery.data.bookings.list({ where: { accountId: "x" }, limit: 5 });
```

```text
Type '"x"' is not assignable to type '"x" & Problem<"In a page, nothing filters by accountId: the visitor's own records need no filter, and nobody learns whose the others are. Use site.system.data, in a collection with owned: true.">'.
```

## 79. A private link without asking for it

```ts
look((await wedding.system.data.households.get({ id: "id" }))!.invitation);
```

```text
Property 'invitation' does not exist on type '{ readonly id: string; readonly version: string; readonly createdAt: Date; readonly updatedAt: Date; readonly paymentId: string | null; readonly name: string; r…'.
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
Property '"Pakshi already keeps email here. Remove it."' is missing in type 'Field<"text", string, string, false, false, false, "edit", "edit"> & InLanguages<false, never>' but required in type 'Problem<"Pakshi already keeps email here. Remove it.">'.
```

## 82. A read-only field in a list, which staff can't fill in

```ts
fields: { dishes: field.list({ fields: { sold: field.number({ staff: "read" }) } }) },
```

```text
Property '"Staff can't fill in sold when they add a record. Give it a default, optional: true, or set staff: \"read\" on the collection."' is missing in type 'ListField<{ readonly sold: Field<"number", number, number, false, false, false, "read", "edit"> & { readonly whole: true; }; }, false, false, "edit"> & InLangua…' but required in type 'Problem<"Staff can't fill in sold when they add a record. Give it a default, optional: true, or set staff: \"read\" on the collection.">'.
```

## 85. A bill without a name

```ts
await bunkhouse.system.payments.start({ ...tidy, for: { stays: "id" } });
```

```text
Argument of type '{ title: "x"; amount: Amount<"GBP">; returnTo: "/"; for: { stays: string; }; }' is not assignable to parameter of type 'Sale<{ name: "Cwm Glas Bunkhouse"; timeZone: "Europe/London"; languages: readonly ["en-GB"]; email: { readonly from: "stay@cwmglas.example"; }; data: { readonly…'.
Type '{ title: "x"; amount: Amount<"GBP">; returnTo: "/"; for: { stays: string; }; }' is missing the following properties from type '{ every: Every; times: number; opens?: TurnedOff<"Access belongs to accounts. Add accounts: { join: \"anyone\" } to defineSite in src/site.ts."> | undefined; on…': every, times, once
```

## 86. A subscription with a name

```ts
await bunkhouse.system.payments.start({
```

```text
Argument of type '{ title: "x"; amount: Amount<"GBP">; returnTo: "/"; for: { lockers: string; }; every: "month"; once: string; }' is not assignable to parameter of type 'Sale<{ name: "Cwm Glas Bunkhouse"; timeZone: "Europe/London"; languages: readonly ["en-GB"]; email: { readonly from: "stay@cwmglas.example"; }; data: { readonly…'.
Property 'times' is missing in type '{ title: "x"; amount: Amount<"GBP">; returnTo: "/"; for: { lockers: string; }; every: "month"; once: string; }' but required in type '{ every: Every; times: number; opens?: TurnedOff<"Access belongs to accounts. Add accounts: { join: \"anyone\" } to defineSite in src/site.ts."> | undefined; on…'.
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
Argument of type '{ title: "x"; amount: Amount<"GBP">; returnTo: "/"; until: Date; }' is not assignable to parameter of type 'Sale<{ name: "Cwm Glas Bunkhouse"; timeZone: "Europe/London"; languages: readonly ["en-GB"]; email: { readonly from: "stay@cwmglas.example"; }; data: { readonly…'.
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
await bunkhouse.system.data.stays.upsert({ link: "token" }, { name: "x" });
```

```text
Argument of type '{ link: string; }' is not assignable to parameter of type 'never'.
```

## 95. A read-only list on content

```ts
fields: { tags: field.list({ staff: "read", fields: { name: field.text() } }) },
```

```text
Property '"Only staff write content, so nobody could fill in tags. Keep it in a collection made with records()."' is missing in type 'ListField<{ readonly name: Field<"text", string, string, false, false, false, "edit", "edit"> & InLanguages<false, never>; }, false, false, "read"> & InLanguage…' but required in type 'Problem<"Only staff write content, so nobody could fill in tags. Keep it in a collection made with records().">'.
```

## 96. A read-only field in a block

```ts
body: field.blocks({ types: { hero: { views: field.number({ staff: "read" }) } } }),
```

```text
Property '"Only staff write content, so nobody could fill in views. Keep it in a collection made with records()."' is missing in type 'BlocksField<FieldsOfBlocks<{ readonly hero: { readonly views: Field<"number", number, number, false, false, false, "read", "edit"> & { readonly whole: true; }; …' but required in type 'Problem<"Only staff write content, so nobody could fill in views. Keep it in a collection made with records().">'.
```

## 97. A block with a field called `type`

```ts
fields: { body: field.blocks({ types: { banner: { type: field.number() } } }) },
```

```text
Property '"Pakshi already keeps type here. Remove it."' is missing in type 'BlocksField<FieldsOfBlocks<{ readonly banner: { readonly type: Field<"number", number, number, false, false, false, "edit", "edit"> & { readonly whole: true; };…' but required in type 'Problem<"Pakshi already keeps type here. Remove it.">'.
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
await bunkhouse.system.payments.start({ ...tidy, every: "month", for: { dorms: "id" } });
```

```text
Object literal may only specify known properties, and 'dorms' does not exist in type 'OneRecord<{ name: "Cwm Glas Bunkhouse"; timeZone: "Europe/London"; languages: readonly ["en-GB"]; email: { readonly from: "stay@cwmglas.example"; }; data: { rea…'.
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
Property '"The capacity counts \"places\", and \"teachers\" has no such field."' is missing in type 'Collection<"records", { teacherId: ReferenceField<"teachers", false, false, "edit", "edit">; starts: Field<"datetime", Date, Date, false, false, false, "edit", …' but required in type 'Problem<"The capacity counts \"places\", and \"teachers\" has no such field.">'.
```

## 103. Access for a box that may be ticked

```ts
await cookery.payments.start({
```

```text
Argument of type '{ title: "x"; amount: Amount<"GBP">; returnTo: "/"; opens: { recipes: string; }; every?: "year" | undefined; }' is not assignable to parameter of type 'Sale<{ name: "Mill Street Cookery School"; timeZone: "Europe/London"; languages: readonly ["en-GB"]; email: { readonly from: "hello@millstreet.example"; }; data…'.
```

## 104. A place for a box that may be ticked

```ts
await bunkhouse.payments.start({
```

```text
Argument of type '{ title: "x"; amount: Amount<"GBP">; returnTo: "/"; creates: { lockers: { name: string; }; }; every?: "month" | undefined; }' is not assignable to parameter of type 'Sale<{ name: "Cwm Glas Bunkhouse"; timeZone: "Europe/London"; languages: readonly ["en-GB"]; email: { readonly from: "stay@cwmglas.example"; }; data: { readonly…'.
```

## 105. The notes of somebody else's payment

```ts
.map((payment) => payment.metadata);
```

```text
Property 'metadata' does not exist on type 'PaidFor<{ name: "Cwm Glas Bunkhouse"; timeZone: "Europe/London"; languages: readonly ["en-GB"]; email: { readonly from: "stay@cwmglas.example"; }; data: { reado…'.
```

## 106. Two records without fields for one subscription

```ts
await permits.payments.start({ ...tidy, every: "year", creates: { permits: [{}, {}] } });
```

```text
Argument of type '{ title: "x"; amount: Amount<"GBP">; returnTo: "/"; every: "year"; creates: { permits: {}[]; }; }' is not assignable to parameter of type 'Sale<{ name: "x"; timeZone: "Europe/London"; languages: readonly ["en"]; email: { readonly from: "x@example.com"; }; payments: { readonly currencies: { readonly…'.
```

## 107. A private link as the key of one's own record

```ts
await permits.data.addresses.upsert({ link: "token" }, { street: "x" });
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
Property '"Pakshi keeps the answers to staff's questions here. Choose another name."' is missing in type 'Field<"text", string, string, false, false, false, "edit", "edit"> & InLanguages<false, never>' but required in type 'Problem<"Pakshi keeps the answers to staff's questions here. Choose another name.">'.
```

## 110. Asking what is left without the teacher

```ts
await school2.system.data.lessons.left({ starts: new Date(), ends: new Date() });
```

```text
Property 'teacherId' is missing in type '{ starts: Date; ends: Date; }' but required in type '{ readonly ends: Date; readonly starts: Date; readonly teacherId: string; }'.
```

## 111. An empty list of capacities

```ts
records({ fields: { day: field.date() }, capacity: [] });
```

```text
Type '[]' is not assignable to type '((CapacityRule | readonly [CapacityRule, ...CapacityRule[]]) & (readonly [RuleProblems<NoInfer<{ day: Field<"date", string, string, false, false, false, "edit",…'.
Type '[]' is not assignable to type 'readonly [CapacityRule, ...CapacityRule[]] & { readonly name?: string | undefined; readonly max: Problem<"max needs a number, or a reference and a number there, as in { classId: \"places\" }.">…'.
```

## 112. What is left, when the rules count different things

```ts
pool.system.data.swims.left({ starts: new Date(), ends: new Date() });
```

```text
Object literal may only specify known properties, and 'starts' does not exist in type 'Problem<"The rules of this capacity count different fields, so there isn't one number. Give each rule a name, as in { name: \"bus\", max: 48 }, and ask about one with left(\"bus\").">'.
```

## 113. Looking up one's own record by something that isn't a key

```ts
await permits.data.addresses.get({ street: "x" });
```

```text
Type '"x"' is not assignable to type '"x" & Problem<"\"street\" isn't part of a unique rule, so it can't be in the key.">'.
```

## 114. The same with a date

```ts
await permits.data.addresses.get(new Date());
```

```text
Argument of type 'Date' is not assignable to parameter of type 'Date & { readonly getDate: Problem<"\"getDate\" isn't part of a unique rule, so it can't be in the key.">; readonly getDay: Problem<"\"getDay\" isn't part of a …'.
```

## 115. Whether somebody else's payment belongs to a subscription

```ts
(await bunkhouse.payments.list({ stays: "id" })).some((payment) => payment.subscription !== null),
```

```text
Property 'subscription' does not exist on type 'PaidFor<{ name: "Cwm Glas Bunkhouse"; timeZone: "Europe/London"; languages: readonly ["en-GB"]; email: { readonly from: "stay@cwmglas.example"; }; data: { reado…'.
```

## 116. A typo beside a good key

```ts
await cookery.system.data.bookings.get({ accountId: "a", classId: "x", clas: "y" });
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
Object literal may only specify known properties, and 'join' does not exist in type 'Problem<"accounts needs email, for sign-in codes. Add email: { from: \"hello@your-domain.example\" } to defineSite.">'.
```

## 119. Payments without an address for the receipts

```ts
defineSite({ ...silent, data: {}, payments: { currencies: { GBP: "stripe" } } });
```

```text
Object literal may only specify known properties, and 'currencies' does not exist in type 'Problem<"payments needs email, for receipts. Add email: { from: \"hello@your-domain.example\" } to defineSite.">'.
```

## 120. An email from a site that sends none

```ts
await quiet.system.email.send({ to: { staff: "people.read" }, subject: "x", text: "x" });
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
look((await paper.data.authors.get({ id: "id" }, { language: "en" }))!.url);
```

```text
Property 'url' does not exist on type '{ readonly id: string; readonly publishedAt: Date; readonly updatedAt: Date; readonly language: "en" | "fr" | "mfe"; readonly languages: readonly ("en" | "fr" |…'.
```

## 124. Search data of an entry without a page

```ts
look((await paper.data.authors.get({ id: "id" }, { language: "en" }))!.seo);
```

```text
Property 'seo' does not exist on type '{ readonly id: string; readonly publishedAt: Date; readonly updatedAt: Date; readonly language: "en" | "fr" | "mfe"; readonly languages: readonly ("en" | "fr" |…'.
```

## 125. Text with parts, without saying how they look

```ts
look(RichText({ value: story.body }));
```

```text
Argument of type '{ value: RichTextValue<BlockValues<FieldsOfBlocks<{ readonly photo: { photo: Field<"image", ImageValue, File | ImageValue, false, false, false, "edit", "edit">;…' is not assignable to parameter of type '{ value: RichTextValue<BlockValues<FieldsOfBlocks<{ readonly photo: { readonly photo: Field<"image", ImageValue, File | ImageValue, false, false, false, "edit",…'.
```

## 126. One of the parts forgotten

```ts
look(RichText({ value: story.body, blocks: { photo: () => null } }));
```

```text
Property 'quote' is missing in type '{ photo: () => null; }' but required in type '{ readonly photo: (block: { readonly id: string; readonly photo: ImageValue; readonly caption: string | null; }) => ReactNode; readonly quote: (block: { readonl…'.
```

## 127. A field with the name of the search data

```ts
data: { pages: content({ path: "/$slug", fields: { seo: field.text() } }) },
```

```text
Property '"Pakshi uses the name seo itself. Remove the field, or choose another name."' is missing in type 'Field<"text", string, string, false, false, false, "edit", "edit"> & InLanguages<false, never>' but required in type 'Problem<"Pakshi uses the name seo itself. Remove the field, or choose another name.">'.
```

## 128. The time of the last change, by which Studio sorts what staff write

```ts
data: { notes: content({ fields: { updatedAt: field.datetime() } }) },
```

```text
Property '"Pakshi uses the name updatedAt itself. Remove the field, or choose another name."' is missing in type 'Field<"datetime", Date, Date, false, false, false, "edit", "edit">' but required in type 'Problem<"Pakshi uses the name updatedAt itself. Remove the field, or choose another name.">'.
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
Type 'string' is not assignable to type 'Problem<"\"books\" has no field \"titel\".">'.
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
Type 'string' is not assignable to type 'Problem<"Search needs words, and \"pages\" has none.">'.
```

## 133. Records, which nobody published

```ts
defineSite({ ...basics, data: library, search: { loans: ["name"] } });
```

```text
Property '"Search looks in what staff publish. \"loans\" isn't content(), or a single() with a path."' is missing in type 'string[]' but required in type 'Problem<"Search looks in what staff publish. \"loans\" isn't content(), or a single() with a path.">'.
```

## 134. A collection that isn't searched

```ts
await archive.search.find("silence", { in: ["films"] });
```

```text
Type '"films"' is not assignable to type 'SearchNames<{ name: "A teacher's archive"; timeZone: "Asia/Kolkata"; languages: readonly ["en-IN"]; data: { readonly talks: Collection<"content", { title: Field…'.
```

## 135. A title on a quote, which has none

```ts
look((await archive.search.find("silence")).map(({ entry }) => entry.title));
```

```text
Property 'title' does not exist on type '{ readonly id: string; readonly publishedAt: Date; readonly updatedAt: Date; readonly language: "en-IN"; readonly languages: readonly "en-IN"[]; readonly url: s…'.
```

## 136. A capacity for an option that doesn't exist

```ts
capacity: { max: 1, during: ["starts", "ends"], where: { format: "Hall" } },
```

```text
Object literal may only specify known properties, and 'format' does not exist in type 'never'.
```

## 137. A capacity on content with a missing field

```ts
content({ fields: evening, capacity: { max: 1, during: ["starts", "end"] } });
```

```text
Type '1' is not assignable to type '1 & Problem<"This collection has a field with options. Say which ones take a place, as in where: { status: \"booked\" }, so that a cancelled one frees its place. where: \"all\" means every one.">'.
```

```ts
content({ fields: evening, capacity: { max: 1, during: ["starts", "end"] } });
```

```text
Type '["starts", "end"]' is not assignable to type 'readonly ["starts", "end"] & Problem<"during needs two dates or two times that every record has.">'.
```

## 138. A public transcript of a private video

```ts
fields: { video: field.file({ private: true }), words: field.transcript({ from: "video" }) },
```

```text
Property '"video is private, and this would show every word of it. Add private: true."' is missing in type 'Field<"transcript", TranscriptValue, File | TranscriptValue, false, false, false, "edit", "edit"> & { readonly from: "video"; } & InLanguages<false, never>' but required in type 'Problem<"video is private, and this would show every word of it. Add private: true.">'.
```

## 139. A transcript of something that isn't there

```ts
talks: content({ fields: { video: field.file(), words: field.transcript({ from: "film" }) } }),
```

```text
Property '"There is no field \"film\" beside this one."' is missing in type 'Field<"transcript", TranscriptValue, File | TranscriptValue, false, false, false, "edit", "edit"> & { readonly from: "film"; } & InLanguages<false, never>' but required in type 'Problem<"There is no field \"film\" beside this one.">'.
```

## 140. The whole transcript of every talk in a list

```ts
look((await archive.data.talks.list({ limit: 5 })).items.map((talk) => talk.transcript));
```

```text
Property 'transcript' does not exist on type '{ readonly id: string; readonly publishedAt: Date; readonly updatedAt: Date; readonly language: "en-IN"; readonly languages: readonly "en-IN"[]; readonly url: s…'.
```

## 141. A contact form that emails staff, on a site without a sender

```ts
data: { enquiries: form({ fields: { message: field.text() }, notify: "staff" }) },
```

```text
Property '"notify sends an email. Add email: { from: \"hello@your-domain.example\" } to defineSite."' is missing in type 'Collection<"form", { message: Field<"text", string, string, false, false, false, "edit", "edit"> & InLanguages<false, never>; }, [], false, {}, string, boolean,…' but required in type 'Problem<"notify sends an email. Add email: { from: \"hello@your-domain.example\" } to defineSite.">'.
```

## 142. A private part inside a text

```ts
field.richText({ blocks: { clip: { url: field.text({ private: true }) } } });
```

```text
Type 'Field<"text", string, string, false, false, true, "edit", "edit"> & InLanguages<false, never>' is not assignable to type 'Field<"text", string, string, false, false, true, "edit", "edit"> & InLanguages<false, never> & Problem<"A block in a text can't have a private field, because the text goes to the page as a whole. Make a private field beside it.">'.
```

## 143. More like nothing

```ts
await archive.search.like({});
```

```text
Argument of type '{}' is not assignable to parameter of type 'OneEntry<SearchNames<{ name: "A teacher's archive"; timeZone: "Asia/Kolkata"; languages: readonly ["en-IN"]; data: { readonly talks: Collection<"content", { tit…'.
```

## 144. The address of a product without a page

```ts
look(baked!.url);
```

```text
Property 'url' does not exist on type '{ readonly id: string; readonly slug: string; readonly title: string; readonly description: RichTextValue<{}>; readonly images: readonly ImageValue[]; readonly …'.
```

## 145. A component that would lose the pictures and quotes

```ts
Plain({ value: (await paper.data.articles.get({ id: "id" }, { language: "en" }))!.body });
```

```text
Type 'RichTextValue<BlockValues<FieldsOfBlocks<{ readonly photo: { readonly photo: Field<"image", ImageValue, File | ImageValue, false, false, false, "edit", "edit">;…' is not assignable to type 'RichTextValue<{}>'.
```

## 146. A name that Pakshi keeps, inside a text

```ts
fields: { body: field.richText({ blocks: { part: { id: field.text() } } }) },
```

```text
Property '"Pakshi already keeps id here. Remove it."' is missing in type 'Field<"richText", RichTextValue<BlockValues<FieldsOfBlocks<{ readonly part: { readonly id: Field<"text", string, string, false, false, false, "edit", "edit"> & …' but required in type 'Problem<"Pakshi already keeps id here. Remove it.">'.
```

## 147. Search in nothing

```ts
search: { posts: [] },
```

```text
Property '"Name the fields to look in."' is missing in type 'never[]' but required in type 'Problem<"Name the fields to look in.">'.
```

## 148. A question for staff about a collection that isn't there

```ts
input: { roomId: field.reference({ to: "rooms" }) },
```

```text
Property '"roomId points at \"rooms\", and data has no collection of that name."' is missing in type 'ReferenceField<"rooms", false, false, "edit", "edit">' but required in type 'Problem<"roomId points at \"rooms\", and data has no collection of that name.">'.
```

## 149. A field that shows only when it has a value itself

```ts
content({ fields: event, showIf: { venue: { venue: "Hall" } } });
```

```text
Object literal may only specify known properties, and 'venue' does not exist in type 'Where<Omit<NoInfer<{ kind: Field<"select", "In person" | "Online", "In person" | "Online", false, false, false, "edit", "edit">; venue: Field<"text", string, st…'.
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
Type 'ReferenceField<"articles", false, false, "edit", "edit">' is not assignable to type 'ReferenceField<"articles", false, false, "edit", "edit"> & Problem<"include doesn't reach into a text. Make the reference a field beside it.">'.
```

## 152. A role that nobody can set

```ts
fields: { role: field.select({ options: ["member", "coach"], visitor: "hidden" }) },
```

```text
Property '"A new account has no role yet, and visitors can't set it. Give it a default or optional: true."' is missing in type 'Field<"select", "coach" | "member", "coach" | "member", false, false, false, "edit", "hidden">' but required in type 'Problem<"A new account has no role yet, and visitors can't set it. Give it a default or optional: true.">'.
```

## 153. Search in a single without a page

```ts
search: { prices: ["note"] },
```

```text
Property '"Search looks in what staff publish. \"prices\" isn't content(), or a single() with a path."' is missing in type 'string[]' but required in type 'Problem<"Search looks in what staff publish. \"prices\" isn't content(), or a single() with a path.">'.
```

## 154. A default that forgets a language

```ts
home: single({ fields: { title: field.text({ translated: true, default: { en: "Hello" } }) } }),
```

```text
Property '"The default of title has no text for pl. Add it."' is missing in type 'Collection<"single", { title: Field<"text", string, string, false, true, false, "edit", "edit"> & InLanguages<true, { readonly en: "Hello"; }>; }, [], false, {}…' but required in type 'Problem<"The default of title has no text for pl. Add it.">'.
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
await reception.system.data.guests.left("buss");
```

```text
No overload matches this call.
```

## 157. A rule without the place that it asks for

```ts
await reception.system.data.guests.left("tables");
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
Type 'Field<"text", string, string, false, false, true, "edit", "edit"> & InLanguages<false, never>' is not assignable to type 'Field<"text", string, string, false, false, true, "edit", "edit"> & InLanguages<false, never> & Problem<"A block in a text can't have a private field, because the text goes to the page as a whole. Make a private field beside it.">'.
```

## 161. Something to do with an option that isn't there

```ts
records({ fields: request, todo: { status: "Needs a yess" } });
```

```text
Type '"Needs a yess"' is not assignable to type 'Test<"Needs a yes" | "Yes"> | undefined'. Did you mean '"Needs a yes"'?
```

## 162. Staff wait for a field that isn't there

```ts
records({ fields: request, todo: { state: "Yes" } });
```

```text
Object literal may only specify known properties, and 'state' does not exist in type 'Where<NoInfer<{ status: Field<"select", "Needs a yes" | "Yes", "Needs a yes" | "Yes", false, true, false, "edit", "edit">; }>> & {}'.
```

## 163. Something waits for staff where they can't see it

```ts
records({ fields: request, todo: { status: "Needs a yes" }, staff: "hidden" });
```

```text
Type '{ status: "Needs a yes"; }' is not assignable to type 'Where<NoInfer<{ status: Field<"select", "Needs a yes" | "Yes", "Needs a yes" | "Yes", false, true, false, "edit", "edit">; }>> & {} & Problem<"staff: \"hidden\" keeps staff from seeing these records, so nobody would find what waits. Remove one of the two.">'.
```

## 164. What a visitor sent waits for staff, who can't change it

```ts
form({ fields: request, todo: { status: "Needs a yes" } });
```

```text
Type '"Needs a yes"' is not assignable to type '(Test<"Needs a yes" | "Yes"> & Problem<"A visitor sends status, and staff can't change that, so it would wait for ever. Name a field with visitor: \"hidden\".">…'.
```

## 166. A language that the site doesn't have

```ts
await boutique.cart.set("id", 1, { language: "de" });
```

```text
Type '"de"' is not assignable to type '"en" | "fr" | undefined'.
```

## 167. A most for a field that holds only one

```ts
field.reference({ to: "pets", max: 4 });
```

```text
Type 'number' is not assignable to type 'undefined'.
```

## 169. Records without an owner, that would keep an account

```ts
whenAccountDeleted: "refuse",
```

```text
Type '"refuse"' is not assignable to type '"refuse" & Problem<"These records belong to no account. Add owned: true.">'.
```

## 172. A key of the definition with a letter wrong

```ts
timezone: "Europe/London",
```

```text
Type 'string' is not assignable to type 'Problem<"Write timeZone, with a capital Z.">'.
```

## 173. A definition without its languages

```ts
defineSite({ name: "x", timeZone: "Europe/London", data: {} });
```

```text
Argument of type '{ name: "x"; timeZone: "Europe/London"; data: {}; }' is not assignable to parameter of type 'Check<{ name: "x"; timeZone: "Europe/London"; data: {}; }> & { readonly languages: Problem<"Say which languages the site is in, as in languages: [\"en-GB\"]. The first is the main one.">…'.
```

## 174. field.email

```ts
records({ fields: { email: field.email() } });
```

```text
Property 'kind' is missing in type 'Unavailable<"Use field.text({ format: \"email\" }).">' but required in type '{ readonly kind: string; }'.
```

## 175. field.string

```ts
records({ fields: { name: field.string({ optional: true }) } });
```

```text
Property 'kind' is missing in type 'Unavailable<"Use field.text().">' but required in type '{ readonly kind: string; }'.
```

```ts
records({ fields: { name: field.string({ optional: true }) } });
```

```text
Object literal may only specify known properties, and 'optional' does not exist in type 'Problem<"Use field.text().">'.
```

## 176. field.enum

```ts
records({ fields: { kind: field.enum(["a", "b"]) } });
```

```text
Property 'kind' is missing in type 'Unavailable<"Use field.select({ options: [\"a\", \"b\"] }).">' but required in type '{ readonly kind: string; }'.
```

```ts
records({ fields: { kind: field.enum(["a", "b"]) } });
```

```text
Property '"Use field.select({ options: [\"a\", \"b\"] })."' is missing in type 'string[]' but required in type 'Problem<"Use field.select({ options: [\"a\", \"b\"] }).">'.
```

## 177. field.relation

```ts
records({ fields: { courseId: field.relation("courses") } });
```

```text
Property 'kind' is missing in type 'Unavailable<"Use field.reference({ to: \"collection\" }), in a field called like courseId.">' but required in type '{ readonly kind: string; }'.
```

```ts
records({ fields: { courseId: field.relation("courses") } });
```

```text
Argument of type 'string' is not assignable to parameter of type 'Problem<"Use field.reference({ to: \"collection\" }), in a field called like courseId.">'.
```

## 178. "collections" for data

```ts
defineSite({ ...basics, data: {}, collections: {} });
```

```text
Property '"Pakshi calls this \"data\". Write data: { ... }."' is missing in type '{}' but required in type 'Problem<"Pakshi calls this \"data\". Write data: { ... }.">'.
```

## 179. "auth" for accounts

```ts
defineSite({ ...basics, data: {}, auth: { providers: ["google"] } });
```

```text
Object literal may only specify known properties, and 'providers' does not exist in type 'Problem<"Pakshi calls this \"accounts\". Write accounts: { join: \"anyone\" }.">'.
```

## 180. findMany

```ts
await school.system.data.courses.findMany({ where: { title: "x" } });
```

```text
Object literal may only specify known properties, and 'where' does not exist in type 'Problem<"Use list({ where, limit }), or all({ where }) for every match.">'.
```

## 181. find

```ts
await school.system.data.courses.find({ slug: "raag-yaman" });
```

```text
Object literal may only specify known properties, and 'slug' does not exist in type 'Problem<"Use get({ slug }) for one, and list({ where, limit }) for several.">'.
```

## 182. findFirst

```ts
await food.system.data.referrals.findFirst({ where: { family: "Okafor" } });
```

```text
Object literal may only specify known properties, and 'where' does not exist in type 'Problem<"Use list({ where, limit: 1 }), and take items[0].">'.
```

## 183. insert

```ts
await food.system.data.referrals.insert({ family: "Okafor", people: 4 });
```

```text
Object literal may only specify known properties, and 'family' does not exist in type 'Problem<"Use create({ ... }).">'.
```

## 184. remove

```ts
await food.system.data.referrals.remove("id");
```

```text
Argument of type 'string' is not assignable to parameter of type 'Problem<"Use delete(id).">'.
```

## 185. take

```ts
await school.system.data.courses.list({ take: 5, limit: 5 });
```

```text
Type 'number' is not assignable to type 'Problem<"Use limit.">'.
```

## 186. skip

```ts
await school.system.data.courses.list({ limit: 10, skip: 10 });
```

```text
Type 'number' is not assignable to type 'Problem<"Use page: 2 for page numbers, or cursor for Show more.">'.
```

## 187. sort

```ts
await school.system.data.courses.list({ sort: { title: "asc" }, limit: 5 });
```

```text
Object literal may only specify known properties, and 'title' does not exist in type 'Problem<"Use orderBy, as in orderBy: { day: \"asc\" }.">'.
```

## 188. populate

```ts
await food.system.data.referrals.list({ populate: ["account"], limit: 5 });
```

```text
Property '"Use include, as in include: { course: true }."' is missing in type 'string[]' but required in type 'Problem<"Use include, as in include: { course: true }.">'.
```

## 189. filter

```ts
await food.system.data.referrals.list({ filter: { family: "Okafor" }, limit: 5 });
```

```text
Object literal may only specify known properties, and 'family' does not exist in type 'Problem<"Use where.">'.
```

## 190. A button that doesn't say who may press it

```ts
school.action("finishedLessons", "undo", { label: "Undo", run: () => {} });
```

```text
Property 'needs' is missing in type '{ label: string; run: () => void; }' but required in type '{ label: string; when?: (Where<{ courseId: ReferenceField<"courses", false, false, "edit", "edit">; lesson: Field<"text", string, string, false, false, false, "…'.
```

## 191. A name that Pakshi doesn't have

```ts
needs: "money",
```

```text
Type '"money"' is not assignable to type '"money" & Problem<"Studio calls it \"See money\", and the permission is \"payments.read\".">'.
```

## 192. The same in the code of a button

```ts
run: ({ staff }) => void staff.can("finishedLessons.delete"),
```

```text
Argument of type '"finishedLessons.delete"' is not assignable to parameter of type 'PermissionOf<{ name: "Saanjh School of Singing"; timeZone: "Asia/Kolkata"; languages: readonly ["en-IN"]; email: { readonly from: "hello@saanjh.example"; }; dat…'.
```

## 193. A role with what only an owner has

```ts
helper: { label: "Helper", can: ["notes.edit", "staff.edit"] },
```

```text
Type '"staff.edit"' is not assignable to type '"activity.read" | "notes.edit" | "notes.read" | "people.edit" | "people.export" | "people.read" | "settings.edit"'.
```

## 194. A permission with a letter missing, among several

```ts
needs: ["finishedLessons.edit", "finishedLesson.read"],
```

```text
Type '"finishedLesson.read"' is not assignable to type '"finishedLesson.read" & Problem<"\"finishedLesson.read\" isn't a permission of this site. A permission is \"<collection or part>.<verb>\", as in \"bookings.edit\" or \"payments.read\". \"any staff\" is for everybody in Studio.">'.
```

## 195. A report for a role, which is no permission

```ts
needs: "bookkeeper",
```

```text
Type '"bookkeeper"' is not assignable to type '"bookkeeper" & Problem<"\"bookkeeper\" isn't a permission of this site. A permission is \"<collection or part>.<verb>\", as in \"bookings.edit\" or \"payments.read\". \"any staff\" is for everybody in Studio.">'.
```

## 356. A field for staff in a form, with nothing in it when the form is sent

```ts
form({ fields: { message: field.text(), answeredAt: field.datetime({ visitor: "hidden" }) } });
```

```text
Property '"Nothing is in answeredAt when the form is sent. Give it a default, or optional: true."' is missing in type 'Field<"datetime", Date, Date, false, false, false, "edit", "hidden">' but required in type 'Problem<"Nothing is in answeredAt when the form is sent. Give it a default, or optional: true.">'.
```

## 196. A capacity beside a status, without saying which records take a place

```ts
capacity: { max: 12, per: ["classId"] },
```

```text
Type '12' is not assignable to type '12 & Problem<"This collection has a field with options. Say which ones take a place, as in where: { status: \"booked\" }, so that a cancelled one frees its place. where: \"all\" means every one.">'.
```

## 197. A filter of a capacity by its old name

```ts
capacity: { max: 12, per: ["classId"], when: { paid: true } },
```

```text
Type '{ paid: true; }' is not assignable to type '{ readonly paid: true; } & Problem<"A filter is called where, here too: where: { status: \"booked\" }.">'.
```

## 198. Records of an account, and nothing about a deleted account

```ts
records({ owned: true, fields: { title: field.text() } });
```

```text
Type 'true' is not assignable to type 'true & Problem<"Say what happens to these records when their account is deleted. Add whenAccountDeleted: \"delete\", \"keep\" or \"refuse\".">'.
```

## 199. What a person may do with a field, on a record

```ts
records({ fields: { note: field.text({ optional: true, visitor: "read" }) } });
```

```text
Property '"visitor belongs to a field of accounts or of a form. Remove it from note: owned says whose a record is, and staff what staff may do."' is missing in type 'Field<"text", string, string, true, false, false, "edit", "read"> & InLanguages<false, never>' but required in type 'Problem<"visitor belongs to a field of accounts or of a form. Remove it from note: owned says whose a record is, and staff what staff may do.">'.
```

## 200. A value that staff would lose with the list around it

```ts
lines: field.list({ fields: { cost: field.number({ optional: true, staff: "hidden" }) } }),
```

```text
Property '"cost is hidden from staff inside a list, a group or a text, and staff save that as a whole, so its value would be lost. Put the field beside it."' is missing in type 'ListField<{ readonly cost: Field<"number", number, number, true, false, false, "hidden", "edit"> & { readonly whole: true; }; }, false, false, "edit"> & InLangu…' but required in type 'Problem<"cost is hidden from staff inside a list, a group or a text, and staff save that as a whole, so its value would be lost. Put the field beside it.">'.
```

## 201. A field of accounts that staff couldn't change

```ts
accounts: { join: "invited", fields: { number: field.text({ optional: true, staff: "read" }) } },
```

```text
Property '"Staff change what the site keeps about a person. Remove staff from number. To leave a field to some of them, use changeNeeds."' is missing in type 'Field<"text", string, string, true, false, false, "read", "edit"> & InLanguages<false, never>' but required in type 'Problem<"Staff change what the site keeps about a person. Remove staff from number. To leave a field to some of them, use changeNeeds.">'.
```

## 202. A price of a single, sold before staff have published it

```ts
amount: (await club.data.fees.get()).year,
```

```text
Type 'Amount<"GBP"> | null' is not assignable to type 'Amount<"GBP"> | undefined'.
```

## 203. Something to do that names a field which staff can't see

```ts
todo: { risk: "high" },
```

```text
Type '"high"' is not assignable to type '(Test<"high" | "low"> & Problem<"Staff can't see risk, so they couldn't find what waits. Name a field that they see.">) | undefined'.
```

## 204. A price without its amount in one of the currencies

```ts
await courses.create({ price: { INR: money(4999, "INR") } });
```

```text
Property 'GBP' is missing in type '{ INR: Amount<"INR">; }' but required in type '{ readonly GBP: Amount<"GBP">; readonly INR: Amount<"INR">; }'.
```

## 205. A filter by a price

```ts
await courses.list({ where: { price: { lte: money(50, "GBP") } }, limit: 5 });
```

```text
Object literal may only specify known properties, and 'lte' does not exist in type 'Problem<"A price has an amount for each currency, so nothing filters by price. Sort by it with orderBy and currency, or filter in your code.">'.
```

## 206. An amount in a currency that the field doesn't have

```ts
paid: money(1, "USD"),
```

```text
Type 'Amount<"USD">' is not assignable to type 'Amount<"GBP"> | Amount<"INR"> | null | undefined'.
```

## 207. The smallest units of an amount by their old name

```ts
look(money(25, "GBP").minor + 1);
```

```text
Operator '+' cannot be applied to types 'Unavailable<"Money has no minor. Show it with price.text. For sums use money.add and money.times, and minorUnits where a number is needed.">' and 'number'.
```

## 208. A field that names a person, and isn't called ...Id

```ts
cook: field.account(),
```

```text
Property '"Call this field cookId. It holds the ID of an account, and include adds cook."' is missing in type 'Field<"account", string, string, false, false, false, "edit", May>' but required in type 'Problem<"Call this field cookId. It holds the ID of an account, and include adds cook.">'.
```

## 209. A time to keep records that isn't a number of days, months or years

```ts
retain: "a year",
```

```text
Type '"a year"' is not assignable to type '`${number} day` | `${number} days` | `${number} month` | `${number} months` | `${number} year` | `${number} years` | undefined'.
```

## 210. An amount added to a price that can be in another currency

```ts
money.add(priced.price, money(5, "GBP"));
```

```text
Argument of type 'Amount<"GBP">' is not assignable to parameter of type 'Amount<"GBP"> & Problem<"Both amounts have to be in one currency, and one of these can be in another. Look first, as in if (price.currency === \"GBP\").">'.
```

## 211. A read in a currency that no price of the site has

```ts
await courses.list({ currency: "EUR", orderBy: { price: "asc" }, limit: 5 });
```

```text
Type '"EUR"' is not assignable to type '"GBP" | "INR" | undefined'.
```

## 212. A filter by an amount that can be in several currencies

```ts
await courses.list({ where: { paid: money(25, "GBP") }, limit: 5 });
```

```text
Property '"paid can be in several currencies, and an amount in one is neither more nor less than one in another. Filter in your code."' is missing in type 'Amount<"GBP">' but required in type 'Problem<"paid can be in several currencies, and an amount in one is neither more nor less than one in another. Filter in your code.">'.
```

## 213. A field that names a person, in a site without accounts

```ts
data: { meals: records({ fields: { cookId: field.account() } }) },
```

```text
Property '"cookId names a person with an account. Add accounts to the site, or needs: [\"accounts\"] to the extension."' is missing in type 'Collection<"records", { cookId: Field<"account", string, string, false, false, false, "edit", May>; }, [], false, {}, "edit", boolean, true, false, false>' but required in type 'Problem<"cookId names a person with an account. Add accounts to the site, or needs: [\"accounts\"] to the extension.">'.
```

## 214. A filter by the person and not by the field that holds the ID

```ts
await cooked.list({ where: { cook: "u1" }, limit: 5 });
```

```text
Type 'string' is not assignable to type 'Problem<"Filter by cookId.">'.
```

## 215. An order by an amount that can be in several currencies

```ts
await courses.list({ orderBy: { paid: "asc" }, limit: 5 });
```

```text
Type 'string' is not assignable to type 'Problem<"paid can be in several currencies, and an amount in one is neither more nor less than one in another. Sort in your code.">'.
```

## 216. A price in a form, which has one input for each field

```ts
gift: field.money({ currency: ["INR", "GBP"] }),
```

```text
Property '"A form has one input for gift, so it takes an amount in one currency, as in field.money({ currency: \"GBP\" })."' is missing in type 'Field<"amount", Amount<"GBP"> | Amount<"INR">, Amount<"GBP"> | Amount<"INR">, false, false, false, "edit", "edit">' but required in type 'Problem<"A form has one input for gift, so it takes an amount in one currency, as in field.money({ currency: \"GBP\" }).">'.
```

## 217. A group without one of its fields

```ts
hours: { opens: "09:00" },
```

```text
Property 'closes' is missing in type '{ opens: string; }' but required in type '{ readonly closes: string; readonly opens: string; }'.
```

## 218. An address without a country

```ts
address: { line1: "1 The Headrow", city: "Leeds" },
```

```text
Property 'country' is missing in type '{ line1: string; city: string; }' but required in type 'NewAddress'.
```

## 219. A filter by a part of an address

```ts
await shops.list({ where: { address: { city: "Leeds" } }, limit: 5 });
```

```text
Object literal may only specify known properties, and 'city' does not exist in type 'Problem<"Nothing filters by what is inside address. Put what you filter by into a field of its own.">'.
```

## 220. A Date in a JSON value

```ts
answer: field.json<{ asked: Date }>(),
```

```text
Type 'JsonField<{ asked: Date; }, false, false>' is not assignable to type 'Problem<"answer keeps plain data, and a Date or a File in it would come back as something else. Write a day as a text, or use field.datetime() or field.file().">'.
```

## 221. JSON in a form, where nobody could type it

```ts
answer: field.json(),
```

```text
Type 'JsonField<Json, false, false>' is not assignable to type 'Problem<"Nobody types JSON into a form. Remove answer, or write records() from your own code.">'.
```

## 222. A group by the name that it has elsewhere

```ts
records({ fields: { hours: field.object({ opens: field.time() }) } });
```

```text
Property 'kind' is missing in type 'Unavailable<"Use field.group({ fields: { ... } }).">' but required in type '{ readonly kind: string; }'.
```

```ts
records({ fields: { hours: field.object({ opens: field.time() }) } });
```

```text
Object literal may only specify known properties, and 'opens' does not exist in type 'Problem<"Use field.group({ fields: { ... } }).">'.
```

## 223. A string where formatted text belongs

```ts
await notes.create({ body: "## Morning" });
```

```text
Type 'string' is not assignable to type 'Problem<"Write formatted text with markdown() or html()."> | RichTextValue<BlockValues<FieldsOfBlocks<{}>>>'.
```

## 224. A formatted default without one of the languages

```ts
rules: single({
```

```text
Property '"The default of body has no text for fr. Add it."' is missing in type 'Collection<"single", { body: Field<"richText", RichTextValue<BlockValues<FieldsOfBlocks<{}>>>, RichTextValue<BlockValues<FieldsOfBlocks<{}>>>, false, true, fals…' but required in type 'Problem<"The default of body has no text for fr. Add it.">'.
```

## 225. A string as the default of formatted text

```ts
records({ fields: { body: field.richText({ default: "**Soon**" }) } });
```

```text
Type '"**Soon**"' is not assignable to type '"**Soon**" & Problem<"Write formatted text with markdown() or html().">'.
```

## 226. An address by another name

```ts
records({ fields: { where: field.location() } });
```

```text
Property 'kind' is missing in type 'Unavailable<"Use field.address(), or two field.number() for a point on a map.">' but required in type '{ readonly kind: string; }'.
```

## 227. A Date in a JSON value inside a group

```ts
last: field.group({ fields: { answer: field.json<{ asked: Date }>() } }),
```

```text
Property '"answer keeps plain data, and a Date or a File in it would come back as something else. Write a day as a text, or use field.datetime() or field.file()."' is missing in type 'GroupField<{ readonly answer: JsonField<{ asked: Date; }, false, false>; }, false, false, "edit">' but required in type 'Problem<"answer keeps plain data, and a Date or a File in it would come back as something else. Write a day as a text, or use field.datetime() or field.file().">'.
```

## 228. An email to the owner of a record, who may have no address

```ts
to: booking.account.email,
```

```text
Type 'string | null' is not assignable to type 'string & Problem<"This person may have no email address. Write to them only if there is one.">'.
```

## 229. A translated text in a block of a formatted text

```ts
body: field.richText({ blocks: { quote: { words: field.text({ translated: true }) } } }),
```

```text
Type 'Field<"text", string, string, false, false, false, "edit", "edit"> & InLanguages<true, never>' is not assignable to type 'Field<"text", string, string, false, false, false, "edit", "edit"> & InLanguages<true, never> & Problem<"A text goes to a language as a whole, with its blocks. Set translated: true on the field.richText.">'.
```

## 230. A list without a number

```ts
look((await food.system.data.referrals.list()).items);
```

```text
Property 'items' does not exist on type 'Unavailable<"A list says how many: list({ limit: 20 }). For all of them use all().">'.
```

## 231. A list with a filter and without a number

```ts
await food.system.data.referrals.list({ where: { status: "waiting" } });
```

```text
Argument of type '{ where: { status: "waiting"; }; }' is not assignable to parameter of type 'ReadIn<"en-GB"> & Filtered<Filters<{ readonly referrals: Collection<"records", { family: Field<"text", string, string, false, false, false, "edit", "edit"> & In…'.
Property '"A list says how many: list({ limit: 20 }). For all of them use all()."' is missing in type '{ where: { status: "waiting"; }; }' but required in type 'Problem<"A list says how many: list({ limit: 20 }). For all of them use all().">'.
```

## 232. A text that could be an ID or a slug

```ts
await food.system.data.referrals.get("okafor");
```

```text
Argument of type '"okafor"' is not assignable to parameter of type '"okafor" & Problem<"A text could be an ID or a slug. Write get({ id }) or get({ slug }).">'.
```

## 233. The number of all matches, without asking for it

```ts
look((await food.system.data.referrals.list({ limit: 5 })).total);
```

```text
Property 'total' does not exist on type '{ readonly items: readonly { readonly id: string; readonly version: string; readonly createdAt: Date; readonly updatedAt: Date; readonly paymentId: string | nul…'.
```

## 234. offset

```ts
await food.system.data.referrals.list({ limit: 5, offset: 5 });
```

```text
Type 'number' is not assignable to type 'Problem<"Use page: 2 for page numbers, or cursor for Show more.">'.
```

## 235. All of them without `await`

```ts
look(food.system.data.referrals.all().length);
```

```text
Property 'length' does not exist on type 'Everything<{ readonly id: string; readonly version: string; readonly createdAt: Date; readonly updatedAt: Date; readonly paymentId: string | null; readonly acco…'.
```

## 236. An account by a text

```ts
await food.system.accounts.get("asha@example.com");
```

```text
Argument of type 'string' is not assignable to parameter of type '{ readonly id: string; } | { readonly email: string; }'.
```

## 240. A menu that begins with a page that the site doesn't have

```ts
defineSite({ ...bilingual, menus: { main: { label: "Main", default: [{ page: "abuot" }] } } });
```

```text
Type 'string' is not assignable to type 'Problem<"There is no page \"abuot\". Name a single() that has a path.">'.
```

## 241. A menu whose label isn't there in every language

```ts
menus: { main: { label: "Main", default: [{ path: "/news", label: { en: "News" } }] } },
```

```text
Object literal may only specify known properties, and 'en' does not exist in type 'Problem<"This label has no text for fr. Add it.">'.
```

## 242. A menu that isn't there

```ts
await guided.menus.get("mian");
```

```text
Argument of type '"mian"' is not assignable to parameter of type '"mian" & Problem<"There is no menu \"mian\". Add it to menus in defineSite.">'.
```

## 244. Menus of a site that has none

```ts
await food.menus.get("main");
```

```text
Property 'get' does not exist on type 'TurnedOff<"Add menus: { main: { label: \"Main menu\" } } to defineSite in src/site.ts.">'.
```

## 245. A third level in a menu

```ts
items: [{ page: "about" }],
```

```text
Property '"A menu has two levels. Move these up."' is missing in type '{ page: string; }[]' but required in type 'Problem<"A menu has two levels. Move these up.">'.
```

## 250. A list in an order that doesn't say how many

```ts
await food.system.data.referrals.list({ orderBy: { createdAt: "desc" } });
```

```text
Argument of type '{ orderBy: { createdAt: "desc"; }; }' is not assignable to parameter of type 'ReadIn<"en-GB"> & Filtered<Filters<{ readonly referrals: Collection<"records", { family: Field<"text", string, string, false, false, false, "edit", "edit"> & In…'.
Property '"A list says how many: list({ limit: 20 }). For all of them use all()."' is missing in type '{ orderBy: { createdAt: "desc"; }; }' but required in type 'Problem<"A list says how many: list({ limit: 20 }). For all of them use all().">'.
```

## 251. A key of which half is missing

```ts
await food.system.data.referrals.get({ family: "Okafor" });
```

```text
Object literal may only specify known properties, and 'family' does not exist in type '{ readonly id: string; }'.
```

## 301. Another library's schema as the input of a query

```ts
query({ input: { slug: { parse: String } }, run: ({ input }) => input });
```

```text
Object literal may only specify known properties, and 'parse' does not exist in type 'Problem<"Describe the input with field, as in { email: field.text({ format: \"email\" }) }. The same fields describe collections.">'.
```

## 302. The name that other tools have for run

```ts
action({ handler: async () => {} });
```

```text
Type '() => Promise<void>' is not assignable to type 'Problem<"The function is called run: { run: async ({ input }) => ... }.">'.
```

## 303. The account in an action that doesn't ask for one

```ts
action({ run: ({ account }) => account.id });
```

```text
Property 'id' does not exist on type 'Unavailable<"Say signedIn: true on this query or action. Pakshi then asks before run, and run gets the account.">'.
```

## 304. A reason that isn't among the refusals

```ts
action({ refusals: { too_late: "Too late." }, run: ({ refuse }) => refuse("closed") });
```

```text
Argument of type '"closed"' is not assignable to parameter of type '"not_found" | "sign_in" | "too_late"'.
```

## 305. The answer of an action as if it were the value

```ts
look<string>(await sendOne({ photo: new File([], "x"), glaze: "Celadon" }));
```

```text
Argument of type 'Answer<string, "too_late", "Check answer.ok first. Then it has a value, and otherwise a message.">' is not assignable to parameter of type 'string'.
```

## 306. The value before somebody looks whether it worked

```ts
look((await sendOne({ photo: new File([], "x"), glaze: "Celadon" })).value);
```

```text
Property 'value' does not exist on type 'Answer<string, "too_late", "Check answer.ok first. Then it has a value, and otherwise a message.">'.
```

## 307. A query without what it needs

```ts
await readOne();
```

```text
Expected 1 arguments, but got 0.
```

## 308. A misspelt input

```ts
await sendOne({ photo: new File([], "x"), glase: "Celadon" });
```

```text
Object literal may only specify known properties, but 'glase' does not exist in type '{ readonly glaze: string; readonly photo: File; }'. Did you mean to write 'glaze'?
```

## 309. A limit as a number

```ts
action({ limit: 5, run: () => {} });
```

```text
Type 'number' is not assignable to type '{ readonly times: number; readonly per: "day" | "hour" | "minute"; }'.
```

## 310. A slug as what a page passes

```ts
query({ input: { slug: field.slug({ from: "title" }) }, run: ({ input }) => input.slug });
```

```text
Property '"A page can't pass this kind of field. For a slug, a token or a longer text write field.text()."' is missing in type 'Field<"slug", string, string, false, true, false, May, May> & InLanguages<false, never>' but required in type 'Problem<"A page can't pass this kind of field. For a slug, a token or a longer text write field.text().">'.
```

## 311. go() as the router's own function

```ts
go({ to: "/thanks" });
```

```text
Argument of type '{ to: string; }' is not assignable to parameter of type 'string'.
```

## 312. How long to keep what a query reads

```ts
query({ cache: "5 minutes", run: () => 1 });
```

```text
Type 'string' is not assignable to type 'Problem<"Remove cache. Pakshi keeps what staff published by itself, for each language and currency, and clears it when they publish.">'.
```

## 313. A reason without its sentence

```ts
action({ refusals: { closed: true }, run: () => {} });
```

```text
Type 'boolean' is not assignable to type 'string | { readonly "en-GB": string; }'.
```

## 246. OR as in another library

```ts
await food.system.data.referrals.list({ where: { OR: [{ status: "waiting" }] }, limit: 5 });
```

```text
Type '[{ status: "waiting"; }]' is not assignable to type 'readonly [{ readonly status: "waiting"; }] & Problem<"Write or: [{ ... }, { ... }].">'.
```

## 247. A value that may be missing, behind a reference

```ts
await paper.data.articles.list({ language: "en", where: { section: { name: maybe } }, limit: 5 });
```

```text
Type 'string | undefined' is not assignable to type 'string & Problem<"name may be undefined, and that would match everything. Check it first.">'.
```

## 248. A name that isn't there, in one of several lines

```ts
await food.system.data.referrals.list({ where: { or: [{ famly: "x" }] }, limit: 5 });
```

```text
Type '"x"' is not assignable to type '"x" & Problem<"There is no \"famly\" to filter by.">'.
```

## 252. A filter that compares with nothing

```ts
await food.system.data.referrals.list({ where: { family: {} }, limit: 5 });
```

```text
Type '{}' is not assignable to type 'Letters | Ordered<string> | Test<string> | undefined'.
```

## 253. A start that may be missing

```ts
await food.system.data.referrals.list({ where: { family: { startsWith: maybe } }, limit: 5 });
```

```text
Type 'string | undefined' is not assignable to type 'string'.
```

## 254. A bound that may be missing

```ts
await food.system.data.referrals.list({ where: { family: { gte: "A", lt: maybe } }, limit: 5 });
```

```text
Type '{ gte: "A"; lt: string | undefined; }' is not assignable to type '{ readonly gte: "A"; readonly lt: string | undefined; } & Problem<"family.lt may be undefined, and that would match more than you asked for. Check it first.">'.
```

## 255. An email in the name of the visitor

```ts
await food.email.send({ to: { staff: "people.read" }, subject: "x", text: "x" });
```

```text
Property 'send' does not exist on type 'Unavailable<"The business sends email, not the visitor. Use site.system.email.send({ to, subject, text }).">'.
```

## 256. Somebody else's account in the name of the visitor

```ts
await food.accounts.get({ email: "asha@example.com" });
```

```text
Object literal may only specify known properties, and 'email' does not exist in type 'Problem<"In a page, site.accounts knows only the visitor: current() and save(). Use site.system.accounts for anybody else.">'.
```

## 257. `mine`, which a page doesn't need

```ts
await cookery.data.bookings.mine.list({ limit: 5 });
```

```text
Property 'list' does not exist on type 'Unavailable<"In a page, site.data has only the visitor's own records already. Remove .mine. For everybody's, use site.system.data.">'.
```

## 258. The answers of a form, for the visitor

```ts
await clinic.data.enquiries.list({ limit: 5 });
```

```text
Property 'list' does not exist on type 'Unavailable<"The answers of a form belong to the business. Visitors send them with <Form>. Read them with site.system.data.">'.
```

## 320. Something in an answer that comes later

```ts
look((await slowly()).now);
```

```text
Property 'now' does not exist on type 'Problem<"later in this answer is a promise or a stream. Await it, or make it a query of its own.">'.
```

## 321. The same deeper, in an action

```ts
if (rows.ok) look(rows.value.rows);
```

```text
Property 'rows' does not exist on type 'Problem<"all in this answer is a promise or a stream. Await it, or make it a query of its own.">'.
```

## 259. A private field without looking whether the visitor may open it

```ts
look(kept.modules[0]!.lessons[0]!.video);
```

```text
Property 'video' does not exist on type '{ readonly id: string; readonly title: string; } | { readonly id: string; readonly title: string; readonly video: string; readonly pdf: FileValue | null; }'.
```

## 260. Private fields of a single, for the visitor

```ts
await cookery.data.home.get({ withPrivate: true });
```

```text
Type 'true' is not assignable to type 'true & Problem<"Nobody gets access to a single(), so a page never has its private fields. Read them with site.system.data.">'.
```

## 266. A field with the name that says whether private fields are there

```ts
records({ fields: { opened: field.date() } });
```

```text
Property '"Pakshi uses the name opened itself. Remove the field, or choose another name."' is missing in type 'Field<"date", string, string, false, false, false, "edit", "edit">' but required in type 'Problem<"Pakshi uses the name opened itself. Remove the field, or choose another name.">'.
```

## 340. A board of a field that has no options

```ts
records({ fields: lessons, views: [{ board: "topic" }] });
```

```text
Type '"topic"' is not assignable to type '"level"'.
```

## 341. A calendar of a field that isn't there

```ts
records({ fields: lessons, views: ["table", { calendar: ["startsAt", "endsAt"] }] });
```

```text
Type '["startsAt", "endsAt"]' is not assignable to type '"startsAt" | readonly [start: "startsAt", end: "startsAt"]'.
```

## 261. Somebody else's payments in a page

```ts
await Array.fromAsync(school.payments.all({ accountId: "x" }));
```

```text
Type 'string' is not assignable to type 'Problem<"site finds only what the visitor paid. Remove accountId.">'.
```

## 262. The subscriptions of nobody

```ts
await school.system.payments.subscriptions();
```

```text
Expected 1 arguments, but got 0.
```

## 263. A cart without a visitor

```ts
await store.system.shop.checkout();
```

```text
This expression is not callable.
Type 'Unavailable<"site.system has no visitor, and a cart belongs to one. Use site.shop in a page.">' has no call signatures.
```

## 267. A bill in a page for a record that nobody owns

```ts
await bunkhouse.payments.start({ ...tidy, for: { stays: "id" }, once: "rest" });
```

```text
Type 'string' is not assignable to type 'string & Problem<"stays has no owner, so only the business starts a payment for its records. Use site.system.payments.start.">'.
```

## 314. A query in place of an action

```ts
useAction(readOne);
```

```text
Argument of type 'Query<{ readonly slug: string; }, string, "useQuery reads a query. Run an action with useAction or <ActionForm>.">' is not assignable to parameter of type 'Action<{ readonly slug: string; }, unknown, string, "useAction and <ActionForm> run an action. Read a query in a loader or with useQuery.">'.
```

## 315. An action in place of a query

```ts
useQuery(action(() => {}));
```

```text
Argument of type 'Action<{}, void, never, "useAction and <ActionForm> run an action. Read a query in a loader or with useQuery.">' is not assignable to parameter of type 'Query<{}, Answer<void, never, "Check answer.ok first. Then it has a value, and otherwise a message.">, "useQuery reads a query. Run an action with useAction or …'.
```

## 316. An input that the action doesn't take

```ts
look(ActionForm({ action: sendOne, children: (form) => form.errors.glase }));
```

```text
Property 'glase' does not exist on type '{ readonly glaze?: string | undefined; readonly photo?: string | undefined; }'. Did you mean 'glaze'?
```

## 317. A field of a form that isn't there

```ts
look(ActionForm({ action: sendOne, children: (form) => form.field("glase").id }));
```

```text
Argument of type '"glase"' is not assignable to parameter of type '"glaze" | "photo"'.
```

## 318. A form that isn't in data

```ts
look(Form({ to: "enquiry", button: null, thanks: null, children: null }));
```

```text
Type '"enquiry"' is not assignable to type '"enquiries"'.
```

```ts
look(Form({ to: "enquiry", button: null, thanks: null, children: null }));
```

```text
Type 'null' is not assignable to type 'string'.
```

## 342. A handler without a name, as in other tools

```ts
cookery.on("payment.paid", async ({ payment }) => look(payment));
```

```text
Argument of type '({ payment }: never) => Promise<void>' is not assignable to parameter of type '{ readonly name: string; readonly run: (event: { readonly payment: PaymentOf<{ name: "Mill Street Cookery School"; timeZone: "Europe/London"; languages: readonl…'.
Property '"Give the handler a name, and put the function in run: site.on(\"payment.paid\", { name: \"Send the ticket\", run: async (event) => { ... } })."' is missing in type 'Promise<void>' but required in type 'HandlerWithoutName'.
```

## 264. A reader who isn't an account

```ts
readers: ["dish"],
```

```text
Type '"dish"' is not assignable to type '"cookId"'.
```

## 265. A change by somebody who only reads

```ts
await canteen.data.shifts.create({ cookId: "x" });
```

```text
Object literal may only specify known properties, and 'cookId' does not exist in type 'Problem<"shifts has no owner, so only the business writes its records. Use site.system.data.shifts. Add owned: true if each one belongs to the visitor who made it.">'.
```

## 350. Something that select left out

```ts
look(cards.items[0]!.photo);
```

```text
Property 'photo' does not exist on type '{ readonly id: string; readonly url: string; readonly title: string; }'.
```

## 351. A private field in select, without asking for it

```ts
await cookery.data.recipes.get({ slug: "bread" }, { select: { steps: true } });
```

```text
Type 'boolean' is not assignable to type 'Problem<"steps is private. Add withPrivate: true, and check first that this visitor may see it.">'.
```

## 352. Only some fields, as in another library

```ts
await cookery.data.recipes.all({ fields: { title: true } });
```

```text
Object literal may only specify known properties, and 'title' does not exist in type 'Problem<"Use select, as in select: { title: true }.">'.
```

## 353. A sum of a text

```ts
await bunkhouse.system.data.stays.sum("name");
```

```text
Argument of type '"name"' is not assignable to parameter of type '"name" & Problem<"sum adds up a number or an amount. To count entries by something, use count({ by: [...] }).">'.
```

## 354. Groups as in another library

```ts
await bunkhouse.system.data.stays.groupBy({ by: ["dormId"] });
```

```text
Object literal may only specify known properties, and 'by' does not exist in type 'Problem<"Use count({ by: [\"status\"] }), or sum(\"total\", { by: [\"status\"] }).">'.
```

## 355. A row for each moment instead of each month

```ts
await bunkhouse.system.data.stays.count({ by: ["createdAt"] });
```

```text
Type '"createdAt"' is not assignable to type '"arrives" | "dormId" | "email" | "leaves" | "name" | "people" | { readonly day?: "arrives" | "createdAt" | "leaves" | "updatedAt" | undefined; readonly month?: …'.
```

## 343. An event of one's own that Pakshi could send

```ts
events: { "payment.late": { id: field.text() } },
```

```text
Object literal may only specify known properties, and 'id' does not exist in type 'Problem<"Pakshi sends events that start like \"payment.late\" itself. Choose another first word.">'.
```

## 344. An event that carries something else than it says

```ts
await workshops.emit("workshop.confirmed", { request: "1" });
```

```text
Object literal may only specify known properties, but 'request' does not exist in type '{ readonly on?: string | null | undefined; readonly requestId: string; }'. Did you mean to write 'requestId'?
```

## 345. An event that isn't in the definition

```ts
await workshops.emit("workshop.confirm", { requestId: "1" });
```

```text
Argument of type '"workshop.confirm"' is not assignable to parameter of type '"workshop.confirmed"'.
```

## 346. A site without events of its own

```ts
await cookery.emit("workshop.confirmed", { requestId: "1" });
```

```text
Argument of type 'string' is not assignable to parameter of type 'Problem<"Add your events to defineSite, as in events: { \"workshop.confirmed\": { requestId: field.text() } }.">'.
```

## 366. An event with a field that Pakshi fills in

```ts
events: { "workshop.moved": { eventId: field.text() } },
```

```text
Object literal may only specify known properties, and 'eventId' does not exist in type 'Problem<"Pakshi gives each event an eventId. Choose another name for that field of \"workshop.moved\".">'.
```

## 367. An event that starts with a capital letter

```ts
events: { "Workshop.moved": { id: field.text() } },
```

```text
Object literal may only specify known properties, and 'id' does not exist in type 'Problem<"Start \"Workshop.moved\" with a small letter.">'.
```

## 357. An account without the name that the site requires

```ts
await orchestra.system.accounts.add({ email: "ada@example.com" });
```

```text
Argument of type '{ email: string; }' is not assignable to parameter of type '{ readonly email: string; } & Given<{ name: "x"; timeZone: "Europe/London"; languages: readonly ["en"]; email: { readonly from: "x@example.com"; }; accounts: { …'.
```

## 360. Reviews that nobody could approve

```ts
moderated: true,
```

```text
Type 'true' is not assignable to type 'true & Problem<"staff: \"hidden\" keeps staff from seeing these records, so nobody could approve one. Remove one of the two.">'.
```

## 361. Whose a review is, for everybody

```ts
await gallery.data.reviews.all({ where: { accountId: "x" } });
```

```text
Type '"x"' is not assignable to type '"x" & Problem<"In a page, nothing filters by accountId: the visitor's own records need no filter, and nobody learns whose the others are. Use site.system.data, in a collection with owned: true.">'.
```

## 362. What waits, among what is approved

```ts
await gallery.data.reviews.all({ where: { moderation: "waiting" } });
```

```text
Type '"waiting"' is not assignable to type '"waiting" & Problem<"Only .latest has moderation, in a collection with moderated: true, as in site.data.reviews.latest.all({ where: { moderation: \"waiting\" } }).">'.
```

## 363. A review of a product, on a site that sells nothing

```ts
reviews: records({ fields: { productId: field.reference({ to: "shop/products" }) } }),
```

```text
Property '"productId points at a product. Add shop to the site, or needs: [\"shop\"] to the extension."' is missing in type 'Collection<"records", { productId: ReferenceField<"shop/products", false, false, "edit", "edit">; }, [], false, {}, "edit", boolean, true, false, false>' but required in type 'Problem<"productId points at a product. Add shop to the site, or needs: [\"shop\"] to the extension.">'.
```

## 364. Reviews of a product by its title

```ts
await stall.system.data.reviews.all({ where: { product: { title: "Mug" } } });
```

```text
Object literal may only specify known properties, and 'title' does not exist in type 'Problem<"Nothing filters by what is in a product. Filter by productId.">'.
```

## 368. A currency from a field that accounts don't have

```ts
payments: { currencies: { GBP: "stripe" }, currencyFrom: "paysIn" },
```

```text
Type 'string' is not assignable to type 'Problem<"accounts has no field \"paysIn\". Add it to fields, as in field.select({ options: [\"GBP\", \"EUR\"], optional: true }).">'.
```

## 369. A currency from a field that isn't a choice

```ts
payments: { currencies: { GBP: "stripe" }, currencyFrom: "plan" },
```

```text
Type 'string' is not assignable to type 'Problem<"plan has to be a field.select, whose options are currencies of the site.">'.
```

## 370. Code publishes its draft

```ts
await school.system.data.courses.drafts.publish("id");
```

```text
Argument of type 'string' is not assignable to parameter of type 'Problem<"Only staff publish, in Studio. Your draft waits for them there.">'.
```

## 371. A visitor's page writes a draft

```ts
await school.data.courses.drafts.create({ title: "Raag Yaman" });
```

```text
Property 'create' does not exist on type 'Unavailable<"Drafts aren't for visitors. Use site.system.data.<name>.drafts, in a handler or for somebody whom your code has checked.">'.
```

## 372. A webhook signed with a secret that the site doesn't have

```ts
signedWith: { secret: "PRINTER_KEY", as: "standard" },
```

```text
Type '"PRINTER_KEY"' is not assignable to type '"DOOR_KEY" | readonly "DOOR_KEY"[]'.
```

## 373. A sender that Pakshi doesn't know, without its name for a message

```ts
hall.webhook("scale", {
```

```text
Argument of type '{ signedWith: { secret: "DOOR_KEY"; as: { header: "X-Signature"; hmac: "sha256"; }; }; run: () => void; }' is not assignable to parameter of type '{ signedWith: { readonly secret: "DOOR_KEY" | readonly "DOOR_KEY"[]; readonly as: { readonly header: "X-Signature"; readonly hmac: "sha256"; }; }; input?: {} | …'.
```

## 374. An email about payments on a site without payments

```ts
await food.system.email.send({ to: { staff: "payments.read" }, subject: "Report", text: "Paid" });
```

```text
Type '"payments.read"' is not assignable to type 'PermissionOf<{ name: "Eastgate Food Bank"; timeZone: "Europe/London"; languages: readonly ["en-GB"]; email: { readonly from: "office@eastgate.example"; }; data:…'.
```

## 375. An email to everybody on staff

```ts
await food.system.email.send({ to: "staff", subject: "Report", text: "Paid" });
```

```text
Type '"staff"' is not assignable to type '"staff" & Problem<"Name a permission, as in to: { staff: \"people.read\" }.">'.
```

## 376. Two different versions of an email

```ts
await food.system.email.send({
```

```text
Argument of type '{ to: "a@home.example"; subject: string; text: string; parts: { text: string; }[]; }' is not assignable to parameter of type 'Message & { to: "a@home.example"; }'.
```

## 377. A permission for a hidden collection

```ts
await office.system.email.send({ to: { staff: "notes.read" }, subject: "News", text: "Hello" });
```

```text
Type '"notes.read"' is not assignable to type 'PermissionOf<{ name: "x"; timeZone: "Europe/London"; languages: readonly ["en"]; email: { readonly from: "x@example.com"; }; permissions: { readonly "reports.re…'.
```

## 381. Which price to charge when a collection has several

```ts
await cinema.payments.start({ title: "Club", price: { plans: true }, returnTo: "/" });
```

```text
Type '{ plans: true; }' is not assignable to type 'EntryPrice<{ readonly plans: Collection<"single", { friendMonth: Field<"money", Amount<"MUR">, Amount<"MUR">, false, false, false, "edit", "edit">; friendYear: …'.
```

## 382. A field that is not a price

```ts
price: { courses: "id", field: "title" },
```

```text
Type '"title"' is not assignable to type '"price"'.
```

## 383. An amount that overrides the published price

```ts
await school.payments.start({
```

```text
Argument of type '{ title: string; price: { courses: string; }; amount: Amount<"INR">; returnTo: "/"; }' is not assignable to parameter of type 'Sale<{ name: "Saanjh School of Singing"; timeZone: "Asia/Kolkata"; languages: readonly ["en-IN"]; email: { readonly from: "hello@saanjh.example"; }; data: { rea…'.
```

## 384. A service that hears of an event that the site doesn't have

```ts
webhooks: { crm: { secret: "CRM_KEY", events: ["visit.asked"] } },
```

```text
Type 'string' is not assignable to type 'Problem<"There is no event \"visit.asked\" in this site.">'.
```

## 385. A service whose secret the site doesn't have

```ts
webhooks: { crm: { secret: ["CRM_KEY", "CRM_KEY_NEW"] } },
```

```text
Property '"Add \"CRM_KEY_NEW\" to secrets of defineSite."' is missing in type 'string[]' but required in type 'Problem<"Add \"CRM_KEY_NEW\" to secrets of defineSite.">'.
```
