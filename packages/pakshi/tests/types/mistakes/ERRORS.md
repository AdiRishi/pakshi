# What the compiler says about each mistake

The check of the types writes this file from `advice.ts`, and fails when the compiler says something else. For each mistake it has the line that fails and the first line of the compiler's answer. Where TypeScript starts with a line of its own, the line with Pakshi's sentence follows. A type is cut after 160 characters, about where TypeScript stops for an agent. The check cuts it itself, because TypeScript's own place depends on the folder of the repository.

- 3 mistakes.
- 3 answer with a sentence of Pakshi's in the first line.
- 0 have the sentence in a later line.
- 0 are TypeScript's own message.

## 1. Code writes content

```ts
school.system.data.courses.create({ title: "Raag Yaman" });
```

```text
Object literal may only specify known properties, and 'title' does not exist in type 'Problem<"Only staff publish content, in Studio. Your code prepares a draft with site.system.data.<name>.drafts.create({ ... }). For entries that your code owns, make the collection with records().">'.
```

## 18. A shop without payments

```ts
defineSite({ ...basics, data: {}, shop: { deliverTo: ["GB"] } });
```

```text
Object literal may only specify known properties, and 'deliverTo' does not exist in type 'Problem<"shop needs payments. Add payments: { currencies: { GBP: \"stripe\" } } to defineSite.">'.
```

## 174. field.email

```ts
records({ fields: { email: field.email() } });
```

```text
Property 'kind' is missing in type 'Unavailable<"Use field.text({ format: \"email\" }).">' but required in type '{ readonly kind: string; }'.
```
