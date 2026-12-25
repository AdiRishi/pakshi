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
- `askToLeave` asks before somebody loses what they typed. There is no other question without a mark.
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

<Page title="Bagru kurta" aside={<Form form={sale}>…</Form>}>
  <Form form={form}>
    <TextField label="Title" {...form.field("title")} />
  </Form>
</Page>;
```

- `Page` saves every `Form` in it with one button, also those in its narrow column. It shows the mistakes of all of them before it sends the first one. A `Form` outside of a `Page` is an error.
- `FormDialog` is a form over the page or beside it. However somebody closes it, they are asked before they lose what they typed.
- Nothing that somebody typed is cut or changed in silence. A text that is too long, or a number that is too large, says so and stops the form.
- `save` gives back `{ mistakes: { title: "…" } }` if the server refuses, and each mistake stands at its field.

## Rules for components

- Whatever a person can press, an agent finds by its name. So a link is a `TextLink` and never a plain `<a>`, and a button is a `Button`.
- Every word that a component says itself is in `src/texts`, in English and in French. ui-sdk has English words of its own, such as "Previous month". Give each one another text here.
- Colours come from the tokens in `src/tokens.css`. There is no second palette.
- Tailwind is for layout. `src/parts.css` has the looks that ui-sdk's theme lacks.
- Use logical sides such as `ms-2` and `start-0`, so that a page also works from right to left.
