import { field } from "pakshi";

import { sendSome, writeLetters } from "../letter";
import { site } from "../site";

const morningLetter = site.workflow("morning-letter", {
  input: { day: field.date() },
  async run({ input: { day }, step }) {
    // Written once, so that every reader gets the same front page.
    const letters = await step.do("write", () => writeLetters());
    if (!letters.fr.text) return;
    let cursor: string | null = null;
    let page = 1;
    do {
      const from: string | null = cursor;
      cursor = await step.do(`page ${page}`, () => sendSome(letters, day, from));
      page++;
    } while (cursor !== null);
  },
});

site.job("morning-letter", {
  cron: "30 6 * * *",
  async run() {
    const day = site.today();
    await morningLetter.start({ day }, { id: day });
  },
});
