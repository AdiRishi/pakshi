import type { Medium } from "@repo/ui";

/**
 * What the pages of the letters ask, while no server answers it. This browser keeps it. Each function
 * has the name, the input and the answer of its operation, so `data.ts` can ask `api` instead, and this
 * file goes.
 */

/** One part of a letter. They are those of `SiteEmailPart`, with what the editor needs to know. */
export type LetterPart = { readonly id: string } & (
  | { readonly kind: "heading"; readonly text: string }
  | { readonly kind: "text"; readonly text: string }
  /** `link` is a page of the site or a whole address, as in the fields of the website. */
  | { readonly kind: "button"; readonly label: string; readonly link: string }
  | { readonly kind: "picture"; readonly picture: Medium | null; readonly alt: string }
);
export type PartKind = LetterPart["kind"];

/** A letter in one language. */
export interface LetterText {
  readonly subject: string;
  readonly parts: readonly LetterPart[];
}
export type LetterTexts = { readonly [language: string]: LetterText };

export interface Audience {
  /** `null` is everybody who gets letters. */
  readonly group: string | null;
  /** Whether readers of a language that the letter isn't in get it in the first one that it is in. */
  readonly inOtherLanguage: boolean;
}

export interface NotArrived {
  readonly person: string;
  readonly name: string;
  readonly email: string;
  readonly why: "gone" | "full" | "refused";
}

export type LetterState =
  | { readonly is: "draft" }
  | { readonly is: "planned"; readonly at: number; readonly by: string }
  | { readonly is: "going"; readonly since: number }
  | { readonly is: "stopped"; readonly done: number; readonly why: "refused" | "staff" }
  | {
      readonly is: "sent";
      readonly at: number;
      readonly by: string;
      readonly arrived: number;
      readonly notArrived: readonly NotArrived[];
      readonly left: number;
      readonly spam: number;
    };

export interface Letter {
  readonly id: string;
  readonly texts: LetterTexts;
  readonly changedAt: number;
  readonly state: LetterState;
  /** Once somebody has chosen it. */
  readonly to: { readonly name: string | null; readonly people: number } | null;
}

export interface Readers {
  readonly languages: Readonly<Record<string, number>>;
  readonly groups: readonly {
    readonly id: string;
    readonly name: string;
    readonly languages: Readonly<Record<string, number>>;
  }[];
  readonly lastMonth: { readonly joined: number; readonly left: number };
}

export interface Setup {
  readonly service: { readonly title: string; readonly state: "ready" | "missing" | "waiting" };
  readonly from: string;
  readonly address: string;
  /** What people agree to, in each language of the site. */
  readonly promise: Readonly<Record<string, string>>;
}

/** What is known about the letters of one person. */
export type LettersOfPerson =
  | { readonly is: "never" }
  | { readonly is: "asked"; readonly at: number; readonly where: string }
  | {
      readonly is: "gets";
      readonly at: number;
      readonly where: string;
      readonly words: string | null;
      readonly confirmedAt: number | null;
      readonly got: number;
      readonly lastAt: number | null;
    }
  | { readonly is: "left"; readonly at: number; readonly how: "link" | "spam" | "staff" }
  | { readonly is: "unreachable"; readonly at: number };

interface Kept {
  readonly letters: readonly Letter[];
  readonly readers: Readers;
  readonly setup: Setup;
  readonly people: Readonly<Record<string, LettersOfPerson>>;
}

const minute = 60_000;
const day = 24 * 60 * minute;
const me = "Meera Joshi";

const text = (subject: string, ...parts: readonly LetterPart[]): LetterText => ({ subject, parts });
const concert: LetterTexts = {
  en: text(
    "Our winter concert is on 30 January",
    { id: "a1", kind: "heading", text: "Come and sing the last song with us" },
    {
      id: "a2",
      kind: "text",
      text: "The beginners have learned four songs since September, and the evening choir has learned to wait for them.\n\nWe sing in the hall on Saturday, 30 January, at 6 pm. Doors open at half past five, and there is tea.",
    },
    { id: "a3", kind: "button", label: "Keep a seat", link: "https://saanjh.example/concert" },
    {
      id: "a4",
      kind: "text",
      text: "You need no ticket if you sing. Bring somebody who says that they can't.\n\nMeera",
    },
  ),
};
const spring: LetterTexts = {
  en: text("Spring classes: who teaches what", {
    id: "b1",
    kind: "text",
    text: "The timetable for spring is there. Rohan takes over the Thursday class.",
  }),
  fr: text("Cours de printemps : qui enseigne quoi", {
    id: "b2",
    kind: "text",
    text: "Les horaires du printemps sont là. Rohan reprend le cours du jeudi.",
  }),
};
const only = (subject: string): LetterTexts => ({
  en: text(subject, { id: "c1", kind: "text", text: "Dear singers, the news of this month." }),
  fr: text(subject, { id: "c2", kind: "text", text: "Chers chanteurs, les nouvelles du mois." }),
});
const notArrived: readonly NotArrived[] = [
  { person: "p1", name: "Colin Baker", email: "colin.baker@oldmail.example", why: "gone" },
  { person: "p2", name: "Ines Laval", email: "ines@laval.example", why: "full" },
  { person: "p3", name: "", email: "post@brightside.example", why: "refused" },
];

/** A school with 412 readers, or a shop with 8,000. `localStorage["pretended.case"]` says which. */
function start(): Kept {
  const now = Date.now();
  const which = localStorage.getItem("pretended.case") ?? "school";
  const isShop = which === "shop";
  const readers: Readers = isShop
    ? {
        languages: { en: 6_480, fr: 1_520 },
        groups: [{ id: "wholesale", name: "Wholesale", languages: { en: 31, fr: 7 } }],
        lastMonth: { joined: 214, left: 37 },
      }
    : {
        languages: { en: 316, fr: 96 },
        groups: [
          { id: "parents", name: "Parents of the children's choir", languages: { en: 47, fr: 16 } },
          { id: "evening", name: "Evening choir", languages: { en: 28, fr: 5 } },
        ],
        lastMonth: { joined: 14, left: 3 },
      };
  const all = isShop ? 8_000 : 412;
  const sent = (
    id: string,
    subject: string,
    ago: number,
    left: number,
    people: number,
  ): Letter => ({
    id,
    texts: only(subject),
    changedAt: now - ago * day,
    to: { name: null, people },
    state: {
      is: "sent",
      at: now - ago * day,
      by: me,
      arrived: people - notArrived.length,
      notArrived,
      left,
      spam: 0,
    },
  });
  return {
    letters: [
      {
        id: "concert",
        texts: concert,
        changedAt: now - 3 * minute,
        state: { is: "draft" },
        to: null,
      },
      {
        id: "spring",
        texts: spring,
        changedAt: now - day,
        state: isShop
          ? { is: "stopped", done: 3_500, why: "refused" }
          : { is: "planned", at: now + 6 * day, by: me },
        to: { name: null, people: all },
      },
      sent("december", "Songs for the shortest days", 26, 3, all - 11),
      sent("november", "The hall is warm again", 55, 1, all - 22),
      sent("october", "Children's choir: three places left", 88, 0, all - 30),
    ],
    readers,
    setup: {
      service: { title: "Postmark", state: which === "new" ? "missing" : "ready" },
      from: "Saanjh <hello@saanjh.example>",
      address:
        which === "new"
          ? ""
          : "Saanjh School of Singing\n14 Chapel Street\nLeeds LS7 4PT\nUnited Kingdom",
      promise: {
        en: "Yes, send me letters from Saanjh, about once a month. I can stop them at any time.",
        fr: "Oui, je veux recevoir les lettres de Saanjh, environ une fois par mois. Je peux les arrêter à tout moment.",
      },
    },
    people: {},
  };
}

const read = (): Kept => {
  const stored = localStorage.getItem("pretended.letters");
  if (stored !== null) return JSON.parse(stored);
  const first = start();
  write(first);
  return first;
};
const write = (kept: Kept) => localStorage.setItem("pretended.letters", JSON.stringify(kept));

/** It sends 500 at a time. */
const inOneBatch = 500;
export const goneOut = ({ state, to }: Letter) => {
  if (state.is === "stopped") return state.done;
  if (state.is !== "going") return 0;
  const batches = Math.floor((Date.now() - state.since) / 1500);
  return Math.min(batches * inOneBatch, to?.people ?? 0);
};

const change = (id: string, next: (letter: Letter) => Letter) => {
  const kept = read();
  write({ ...kept, letters: kept.letters.map((one) => (one.id === id ? next(one) : one)) });
};

const escaped = (value: string) =>
  value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;");
const paragraphs = (value: string) =>
  value
    .split(/\n\s*\n/u)
    .filter((one) => one.trim())
    .map((one) => `<p style="margin:0 0 12px">${escaped(one).replaceAll("\n", "<br>")}</p>`)
    .join("");

/** Looks as `modules/email/src/writing/compose.ts` draws it. */
function draw(part: LetterPart) {
  if (part.kind === "heading")
    return `<h1 style="margin:0 0 4px;font-size:28px;line-height:1.2">${escaped(part.text)}</h1>`;
  if (part.kind === "text") return paragraphs(part.text);
  if (part.kind === "picture")
    return part.picture
      ? `<img src="${new URL(part.picture.url, location.origin).href}" alt="${escaped(part.alt)}" style="display:block;width:100%;border-radius:8px">`
      : "";
  return part.label
    ? `<a href="#" style="display:inline-block;padding:14px 24px;border-radius:8px;background:#8b2e22;color:#fff;font-weight:600;text-decoration:none">${escaped(part.label)}</a>`
    : "";
}

const below = {
  en: {
    why: "You get this because you said yes on our website on 3 March 2026.",
    stop: "Stop these letters",
  },
  fr: {
    why: "Vous recevez cette lettre parce que vous l'avez demandée sur notre site le 3 mars 2026.",
    stop: "Ne plus recevoir ces lettres",
  },
};

export const pretended = {
  "letters.list": async () =>
    read()
      .letters.map((letter) => (letter.state.is === "going" ? finished(letter) : letter))
      .toSorted((one, other) => sortOf(other) - sortOf(one)),

  /** `null` if there is none. */
  "letters.open": async ({ id }: { id: string }) => {
    const letter = read().letters.find((one) => one.id === id);
    if (letter?.state.is !== "going") return letter ?? null;
    const next = finished(letter);
    if (next !== letter) change(id, () => next);
    return next;
  },

  "letters.keep": async ({ id, texts }: { id: string; texts: LetterTexts }) => {
    const kept = read();
    const known = kept.letters.find((one) => one.id === id);
    const letter: Letter = {
      ...(known ?? { id, state: { is: "draft" }, to: null }),
      texts,
      changedAt: Date.now(),
    };
    write({ ...kept, letters: [letter, ...kept.letters.filter((one) => one.id !== id)] });
  },

  "letters.preview": async ({
    language,
    text: { parts },
  }: {
    language: string;
    text: LetterText;
  }) => {
    const { why, stop } = language.startsWith("fr") ? below.fr : below.en;
    const { address } = read().setup;
    return {
      html: `<!doctype html><html lang="${language}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"></head>
<body style="margin:0;background:#eef5ec;font:16px/1.55 system-ui,sans-serif;color:#17322e;overflow-wrap:anywhere">
<div style="padding:20px 10px"><div style="max-width:508px;margin:auto;padding:28px 26px 8px;border-radius:8px;background:#fff">
<div style="margin-bottom:24px;font-size:18px;font-weight:700">Saanjh School of Singing</div>
${parts.map((part) => `<div style="margin-bottom:20px">${draw(part)}</div>`).join("")}</div>
<div style="max-width:508px;margin:auto;padding:16px 26px;font-size:13px;color:#4c625d">${why}<br>
<a href="#" style="color:#4c625d">${stop}</a><br><br>${escaped(address).replaceAll("\n", "<br>")}</div></div></body></html>`,
    };
  },

  "letters.send_to_myself": async (_: { language: string; text: LetterText }) => {},

  "letters.readers": async () => read().readers,

  "letters.send": async ({ id, to, at }: { id: string; to: Audience; at: number | null }) => {
    const { readers } = read();
    const group = readers.groups.find((one) => one.id === to.group);
    change(id, (letter) => ({
      ...letter,
      to: {
        name: group?.name ?? null,
        people: countFor(
          readers,
          to,
          Object.keys(letter.texts).filter((one) => isWritten(letter.texts[one])),
        ),
      },
      state: at === null ? { is: "going", since: Date.now() } : { is: "planned", at, by: me },
    }));
  },

  /** Of a planned one, which is a draft again. */
  "letters.take_back": async ({ id }: { id: string }) =>
    change(id, (letter) => ({ ...letter, state: { is: "draft" }, to: null })),

  "letters.stop": async ({ id }: { id: string }) =>
    change(id, (letter) => ({
      ...letter,
      state: { is: "stopped", done: goneOut(letter), why: "staff" },
    })),

  "letters.go_on": async ({ id }: { id: string }) =>
    change(id, (letter) => ({
      ...letter,
      state: { is: "going", since: Date.now() - (goneOut(letter) / inOneBatch) * 1500 },
    })),

  "letters.copy": async ({ id, as }: { id: string; as: string }) => {
    const letter = read().letters.find((one) => one.id === id);
    if (letter) await pretended["letters.keep"]({ id: as, texts: letter.texts });
  },

  "letters.delete": async ({ id }: { id: string }) => {
    const kept = read();
    write({ ...kept, letters: kept.letters.filter((one) => one.id !== id) });
  },

  "letters.setup": async () => read().setup,
  "letters.save_setup": async (next: Pick<Setup, "address" | "promise">) => {
    const kept = read();
    write({ ...kept, setup: { ...kept.setup, ...next } });
  },

  "letters.of_person": async ({ person }: { person: string }): Promise<LettersOfPerson> =>
    read().people[person] ?? {
      is: "gets",
      at: Date.UTC(2026, 2, 3, 9, 12),
      where: "/concerts",
      words: read().setup.promise["en"] ?? null,
      confirmedAt: Date.UTC(2026, 2, 3, 9, 14),
      got: 9,
      lastAt: Date.now() - 26 * day,
    },
  "letters.add_person": async ({ person, how }: { person: string; how: string }) =>
    ofPerson(person, {
      is: "gets",
      at: Date.now(),
      where: how,
      words: null,
      confirmedAt: null,
      got: 0,
      lastAt: null,
    }),
  "letters.stop_person": async ({ person }: { person: string }) =>
    ofPerson(person, { is: "left", at: Date.now(), how: "staff" }),
};

function ofPerson(person: string, state: LettersOfPerson) {
  const kept = read();
  write({ ...kept, people: { ...kept.people, [person]: state } });
}

const sortOf = ({ state, changedAt }: Letter) =>
  state.is === "sent" ? state.at : state.is === "planned" ? state.at + 1e12 : changedAt + 2e12;

function finished(letter: Letter): Letter {
  if (letter.state.is !== "going" || goneOut(letter) < (letter.to?.people ?? 0)) return letter;
  const people = letter.to?.people ?? 0;
  const missing = people > 100 ? notArrived : [];
  return {
    ...letter,
    state: {
      is: "sent",
      at: Date.now(),
      by: me,
      arrived: people - missing.length,
      notArrived: missing,
      left: 0,
      spam: 0,
    },
  };
}

const isWritten = (one: LetterText | undefined) =>
  one !== undefined && (one.subject.trim() !== "" || one.parts.length > 0);

/** How many people get it. `written` are the languages that it is in. */
export function countFor(
  { languages, groups }: Readers,
  { group, inOtherLanguage }: Audience,
  written: readonly string[],
) {
  const chosen = groups.find(({ id }) => id === group)?.languages ?? languages;
  return Object.entries(chosen)
    .filter(([language]) => inOtherLanguage || written.includes(language))
    .reduce((sum, [, people]) => sum + people, 0);
}
