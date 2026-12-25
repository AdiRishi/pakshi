# La Vigie

A small newspaper in Port Louis, in French and English, with some columns in Creole. The newspaper, its stories and its authors are invented.

- **Pages.** A front page that the editor of the day arranges, sections, topics, authors, corrections, and a red line on every page when something big happens. No page sends JavaScript to the reader.
- **Two editions.** Every story is in French, and some have an English version. The English edition shows the French stories too and says so. A column in Creole goes into the French version, with "Kreol morisien" as its language.
- **Search** in both languages at once.
- **The archive.** `archive/export.xml` and `archive/uploads` have the form of a WordPress export. `tools/convert-archive.ts` turns them into files for `pakshi import`.
- **Tips** from readers, with a photo or a document, and without a name if they like.
- **The morning letter** at 6:30, after a confirmation, and one click ends it.
- **Google News.** `/news-sitemap.xml`, `NewsArticle` data, and a feed for each section.
- **Photos.** Phones get small ones. Readers who save data, or press "Lire sans photos", get links.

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
```

Then arrange "La une" in Studio. An import can't bring fact boxes and quotes, so add those there too. `pnpm check` checks the types and runs the tests.

## For the editors

- Studio has no role that writes without publishing. Give reporters the role Editor ("Rédaction") and agree that an editor puts stories online. An Editor can't open tips.
- Editors in chief need the role Manager ("Responsable") to read tips. A Helper ("Aide") reads them too, so don't give that role to anybody else.
- Publish each story in French, or lists won't show it.

## For the developers

- A membership can come later: add `accounts` and `payments` to `src/site.ts`, and give stories a private text for members. The addresses stay.
- `tools/convert-archive.ts` stops at nothing and lists what it couldn't place: a section it doesn't know, a tag without a file in `edition/topics`, a story without a photo.

## Parts of Pakshi

`content`, `single`, `records`, `form`, blocks in a formatted text, lists, references, languages, search, jobs, events, email, private links, rate limits, server routes and `pakshi import`.
