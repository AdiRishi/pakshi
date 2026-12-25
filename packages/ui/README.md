# Components

What Studio is built with, and later the Cloud site and the pages that a site adds to Studio. It stands on [ui-sdk](https://ui-sdk.dev) with its default theme. No other workspace imports ui-sdk.

```tsx
import "@repo/ui/styles.css";
import { Page, UiProvider, english } from "@repo/ui";

<UiProvider language="en-GB" timeZone="Asia/Kolkata" texts={english} explain={explain}>
  <Page title="Orders">…</Page>
</UiProvider>;
```

An app that uses Tailwind writes `@import "@repo/ui/styles.css"` in its own stylesheet, in the place of `@import "tailwindcss"`.

To see every component with a shop's orders and a school's week:

```sh
pnpm --filter @repo/ui dev
```

The buttons at the bottom of its menu switch to dark, to French and to right to left. The showcase isn't a part of the package. A new component gets its place there.

## What needs a person

ui-sdk lets an agent in the browser read a page and press its buttons. An agent must not delete, send, publish or move money by itself. The components carry the mark that stops it:

- An `Action` that does one of these has `asks`: a question, what happens, and what the button says. `Button`, `ActionMenu`, the table, the board and the command palette all ask first. Only a person can press the button that agrees.
- A form that does one of these has `needsPerson`. Its button carries the same mark.
- No button looks red without one of them, because the colour comes from `kind`.

The sentence that the agent stops at is the one that the person reads. The components can't know that a plain `onAction` deletes something, so whoever writes one still has to give it `asks`. The server checks who may do what in any case, because the mark is only on the page.

## Forms

`useForm` keeps only what somebody changed. What a colleague saves meanwhile therefore shows in every field that nobody touched here, and a field that both changed says so.

```tsx
const form = useForm({
  saved: product,
  required: ["title"],
  save: (values) => updateProduct(values),
});

<Saving done="Product saved">
  <Form form={form}>
    <TextField label="Title" {...form.field("title")} />
  </Form>
</Saving>;
```

- `Saving` is the one button of a page. It shows the mistakes of all forms in it before it sends the first one.
- `FormDialog` is a form over the page or beside it.
- `save` gives back `{ mistakes: { title: "…" } }` if the server refuses, and each mistake stands at its field.

## Rules for components

- Every word that a component says itself is in `src/texts`, in English and in French. ui-sdk has English words of its own, such as "Previous month". Give each one another text here.
- Colours come from the tokens in `src/tokens.css`. There is no second palette.
- Tailwind is for layout. `src/parts.css` has the looks that ui-sdk's theme lacks.
- Use logical sides such as `ms-2` and `start-0`, so that a page also works from right to left.
