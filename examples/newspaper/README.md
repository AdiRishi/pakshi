# La Vigie

A small newspaper in Port Louis, in French and English, with some columns in Creole. The newspaper, its stories and its authors are invented.

- **Pages.** A front page that the editor of the day arranges, sections, topics, authors, corrections, and a red line on every page when something big happens. No page sends JavaScript to the reader.
- **Two editions.** Every story is in French, and some have an English version. The English edition shows the French stories too and says so. A column in Creole goes into the French version, with "Kreol morisien" as its language.
- **Search** in both languages at once, with the best answer first. On your computer it looks for words only, unless you are signed in to Cloudflare.
- **The archive.** `archive/export.xml` and `archive/uploads` have the form of a WordPress export. `tools/convert-archive.ts` turns them into files for `pakshi import`.
- **Tips** from readers, with a photo or a document, and without a name if they like.
- **The morning letter** at 6:30, after a confirmation. The button that Gmail and others show ends it with one click. The link in the letter opens a page with a button.
- **Google News.** `/news-sitemap.xml`, `NewsArticle` data, and a feed for each section.
- **Photos.** Phones get them in their own size. Readers who save data, or press "Lire sans photos", get links.

## Run it

```sh
pnpm install && pnpm compile   # once, in the root of the repository
cd examples/newspaper
pnpm dev
```

Leave it running, and fill it from a second terminal:

```sh
node tools/convert-archive.ts
pnpm pakshi import topics edition/topics --local --publish
pnpm pakshi import authors edition/authors --local --publish
pnpm pakshi import authors archive/import/authors --local --publish
pnpm pakshi import stories archive/import/stories --local --publish
pnpm pakshi import stories edition/stories --local --publish
pnpm pakshi import front edition/front --local --publish
```

An import can't bring fact boxes, quotes with a name or photos with a credit. Add those to a text in Studio, under "Insérer". `pnpm check` builds the site, runs the tests and checks the types.

## For the editors

- Give reporters the role Writer ("Rédaction de brouillons"). They ask for a review, and an Editor ("Rédaction") puts the story online or sends it back with a note. Neither can open tips.
- The email about a tip only says that one waits, with a link to Studio, because all answers of that form are `private`.
- Editors in chief need the role Manager ("Responsable") to read tips. A Helper ("Aide") reads them too, so don't give that role to anybody else.
- Publish each story in at least one language. The other edition then shows it too and says which one it is in.

## For the developers

- A membership can come later: add `accounts` and `payments` to `src/site.ts`, and give stories a private text for members. The addresses stay.
- `tools/convert-archive.ts` stops at nothing and lists what it couldn't place: a section that it doesn't know, a tag without a file in `edition/topics`, a story without a photo.

## Parts of Pakshi

`content`, `single`, `records`, `form` with private answers, blocks in a formatted text, lists, references, languages, search, a job that starts a workflow, email with `unsubscribe`, private links, rate limits, server routes, `<NoScripts />`, `pages.look` and `pakshi import`.
