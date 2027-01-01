import { action, field, query } from "pakshi";

import { readInvitation, saveAnswers } from "./invitation";
import { readPhotos, savePhoto } from "./photos";
import { readPlan } from "./plan";
import { site } from "./site";
import { languages, mains } from "./wedding";
import { problems, words } from "./words";

/** The start has no language in its address, so this is the one of the browser. */
export const readLanguage = query(() => site.language);

const language = field.select({ options: languages });
export const openFront = query({
  input: { language },
  run: async ({ input }) => {
    const [{ headline, welcome }, { meeraPhone }, plan] = await Promise.all([
      site.data.home.get({ language: input.language }),
      site.data.details.get(),
      readPlan(input.language),
    ]);
    return { language: input.language, headline, welcome, meeraPhone, ...plan };
  },
});

const link = {
  token: field.text(),
  /** Without it, the page is in the language of the household. */
  language: field.select({ options: languages, optional: true }),
};
export const openInvitation = query({
  input: link,
  run: ({ input }) => readInvitation(input.token, input.language),
});
export const openPhotos = query({
  input: { ...link, cursor: field.text({ optional: true }) },
  run: ({ input }) => readPhotos(input.token, input.language, input.cursor),
});

const answer = field.select({ options: ["Yes", "No"], optional: true });
export const sendAnswers = action({
  input: {
    token: field.text(),
    version: field.text(),
    song: field.text({ optional: true, maxLength: 200 }),
    guests: field.list({
      fields: {
        guestId: field.text(),
        version: field.text(),
        mehndi: answer,
        wedding: answer,
        walk: answer,
        main: field.select({ options: mains, optional: true }),
        allergies: field.text({ optional: true, maxLength: 500 }),
        bus: field.boolean(),
      },
    }),
  },
  refusals: problems,
  run: async ({ input, refuse }) => {
    const problem = await saveAnswers(input);
    if (problem) return refuse(problem);
  },
});

export const addPhoto = action({
  input: { token: field.text(), photo: field.image() },
  refusals: {
    too_early: { en: words.en.photosLater, pl: words.pl.photosLater },
    too_many: { en: words.en.photoLimit, pl: words.pl.photoLimit },
  },
  limit: { times: 200, per: "hour" },
  run: async ({ input, refuse }) => {
    if (!(await savePhoto(input))) return refuse("too_early");
  },
});
