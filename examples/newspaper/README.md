# La Vigie

Nineteen ships are waiting outside Port Louis. The newsroom has drafted an alert about which cargo gets priority. Publish it for French and English readers.

Run this at the repository root after `pnpm install`.

```sh
pnpm example newspaper
```

## Publish the port alert

1. Open the English front page at `/en` on the visitor site. The port leads the edition. There is no alert above the masthead yet.
2. Open the Studio address in the terminal. Under **Website**, choose **Ligne rouge**. Press **Show English too** to compare the two versions. **Article à ouvrir** links the alert to the lead story.
3. Press **Publish**. Tick **English** alongside **French**, then press **Publish** again.
4. Reload `/en`. Follow the red alert about medicine and fresh food. Kevin Ah-Lim's report explains why January deliveries will be six days late.
5. Visit `/fr`. Follow the French alert to **Le port rouvre, dix-neuf navires attendent leur tour**.

6. Open the editor's invitation from the terminal in a private window and choose a password. Studio opens on **Articles**, with only the pages that an editor works on in the menu. **Translations** lists what the English edition still lacks.

Press Ctrl+C and run the command again to return the alert to draft.

## Adapt the newsroom

- [The seed](demo/seed.mjs) imports authors and topics before stories, then publishes [the front page](edition/front/front.json). It leaves the alert in draft. [The site definition](src/site.ts) marks translated fields and defines the story's photo, byline and topics.
- [The archive converter](tools/convert-archive.ts) turns the WordPress export and local uploads into import files. It keeps old addresses and publication dates. Try `/2012/02/09/quai-c-ferme/` on the visitor site.
- [Story selection](src/stories.ts) fills gaps on the front page with recent stories. [Page queries](src/pages.ts) load the alert and story details. [The article page](src/routes/$language.articles.$slug.tsx) renders the byline, corrections and related stories.

Run `pnpm --filter @example/newspaper check` at the repository root to build, run the [newsroom tests](tests/newspaper.test.ts) and check types. The tests cover language fallback, translated addresses and what staff receive by email when a reader sends a private tip.
