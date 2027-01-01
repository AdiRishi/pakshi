import { strayBraces } from "@repo/definition/check";
import { findText, isPlural, type Reader, type Said, write } from "@repo/definition/texts";
import type { InputOf } from "@repo/module/contract";
import {
  Call,
  type EmailPlace,
  emailPlaces,
  Limits,
  type ShownEmail,
  type Staff,
  staffReader,
  staffRefusal,
  transaction,
} from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import type { email } from "../contract/index.ts";
import { Email } from "../email.ts";
import { templatesFor } from "../named.ts";
import { forStaff } from "../texts/staff/index.ts";
import { messageWords, type OwnTexts, type Template } from "../writing/write.ts";
import { savedDocument } from "./drafts.ts";
import { draftLetter, drawEmail } from "./draw.ts";
import type { ReadMedia } from "./pictures.ts";
import { readChanged, readOwnTexts, saveOwnTexts } from "./texts.ts";

const longest = { subject: 200, heading: 200, opening: 2000, note: 2000, button: 60 } as const;

const tester = Effect.gen(function* () {
  const { staff } = yield* Call;
  if (!staff) return yield* staffRefusal("invalid", forStaff.said("change.nobody"));
  return staff;
});

const testDelivery = Effect.fnUntraced(function* (staff: Staff) {
  const name = ["email", "to myself", staff.id];
  if (!(yield* (yield* Limits).take([{ name, most: 20, minutes: 60 }])))
    return yield* staffRefusal("too_many", forStaff.said("change.tooMany"));
  return { test: true, to: staff.email, secret: false } as const;
});

type Kind = Pick<Template, "canChange" | "labels" | "texts" | "message">;

const defaultTexts = ({ texts, message }: Kind, reader: Reader) => {
  if (message) return messageWords(message, reader);
  const own: { [Place in EmailPlace]?: string } = {};
  for (const place of emailPlaces) {
    const text = findText(texts[place] ?? "", reader)?.text;
    if (text !== undefined && !isPlural(text)) own[place] = text;
  }
  return own;
};

/** What staff do with the emails to visitors. `emails` are those of all modules. */
export const changing = <Services>(
  emails: () => readonly ShownEmail<Services>[],
  readMedia: ReadMedia<Services>,
) => {
  const all = templatesFor(emails);

  const none = () => staffRefusal("not_found", forStaff.said("change.none"));
  const find = Effect.fnUntraced(function* (id: string) {
    const found = (yield* all).find((one) => one.id === id);
    return found ?? (yield* none());
  });
  const readerIn = (kind: Template<Services>, language: string) =>
    kind.languages.includes(language) ? Effect.succeed(kind.readerFor(language)) : none();

  const choices = (kind: Template<Services>, staff: Reader, latest: boolean) =>
    [
      { id: "sample", label: kind.exampleLabel ?? forStaff.said("change.sample") },
      ...(kind.examples ?? []),
      ...(latest ? [{ id: "latest", label: forStaff.said("change.latest") }] : []),
    ].map(({ id, label }) => ({ id, label: write(label, staff) }));

  const draw = Effect.fnUntraced(function* ({
    id,
    language,
    example,
    texts,
  }: InputOf<typeof email, "preview">) {
    const kind = yield* find(id);
    const reader = yield* readerIn(kind, language);
    const staff = yield* staffReader;
    if (
      example !== undefined &&
      example !== "sample" &&
      example !== "latest" &&
      !kind.examples?.some(({ id }) => id === example)
    )
      return yield* none();
    if (!texts) return yield* drawEmail(kind, reader, undefined, example);
    const saved = yield* readOwnTexts(kind, language);
    const { own, problems } = check(kind, texts, { reader, staff, path: "texts" }, saved.texts);
    return problems.length ? yield* refuse(problems) : yield* drawEmail(kind, reader, own, example);
  });

  return {
    list: Effect.fn("email.list")(function* () {
      const reader = yield* staffReader;
      const changed = yield* readChanged;
      return (yield* all).map(({ id, title, when, languages, canChange }) => ({
        editable: canChange.length > 0,
        languages,
        id,
        title: write(title, reader),
        when: write(when, reader),
        changed: changed(id, languages),
      }));
    }),
    open: Effect.fn("email.open")(function* ({ id }: InputOf<typeof email, "open">) {
      const kind = yield* find(id);
      const staff = yield* staffReader;
      const latest = kind.hasReal ? yield* kind.hasReal : false;
      return {
        id,
        title: write(kind.title, staff),
        when: write(kind.when, staff),
        examples: choices(kind, staff, latest),
        places: kind.canChange,
        values: Object.entries(kind.labels).map(([name, label]) => ({
          name,
          label: write(label, staff),
        })),
        languages: yield* Effect.forEach(
          kind.languages,
          Effect.fnUntraced(function* (language) {
            const reader = kind.readerFor(language);
            return {
              language,
              ...(yield* readOwnTexts(kind, language)),
              pakshis: defaultTexts(kind, reader),
            };
          }),
        ),
      };
    }),
    preview: Effect.fn("email.preview")(function* (input: InputOf<typeof email, "preview">) {
      const { composed, isReal } = yield* draw(input);
      if (input.example === "latest" && !isReal) return yield* none();
      return { ...composed, isReal };
    }),
    change: Effect.fn("email.change")(function* ({ id, texts }: InputOf<typeof email, "change">) {
      const kind = yield* find(id);
      const staff = yield* staffReader;
      const looked = yield* Effect.forEach(
        Object.entries(texts),
        Effect.fnUntraced(function* ([language, changes]) {
          const reader = yield* readerIn(kind, language);
          const edited = emailPlaces.flatMap((place) => {
            const change = changes[place];
            return change ? [{ place, ...change }] : [];
          });
          const wanted = Object.fromEntries(edited.map(({ place, to }) => [place, to]));
          const { own, problems } = check(kind, wanted, {
            reader,
            staff,
            path: `texts.${language}`,
          });
          const now = yield* readOwnTexts(kind, language);
          const says = (place: EmailPlace) => now.texts[place] ?? null;
          const taken = edited.filter(
            ({ place, from }) => says(place) !== from && says(place) !== (own[place] ?? null),
          );
          return {
            language,
            problems,
            taken: taken.map(({ place }) =>
              problemAt(place, forStaff.said("change.taken"), { staff, path: `texts.${language}` }),
            ),
            // Whoever saves here has read that these places follow Pakshi again.
            places: new Map(
              [...now.outdated, ...edited.map(({ place }) => place)].map((place) => [
                place,
                own[place] ?? null,
              ]),
            ),
          };
        }),
      );
      const problems = looked.flatMap((one) => one.problems);
      if (problems.length) return yield* refuse(problems);
      const taken = looked.flatMap((one) => one.taken);
      if (taken.length) return yield* refuse(taken, "condition");
      yield* saveOwnTexts(
        id,
        looked.map(({ language, places }) => ({ language, places })),
      );
    }),
    send_to_myself: Effect.fn("email.sendToMyself")(function* (
      input: InputOf<typeof email, "send_to_myself">,
    ) {
      const staff = yield* tester;
      if (input.example === "latest")
        return yield* staffRefusal("invalid", forStaff.said("change.onlySample"), {
          fields: ["example"],
        });
      const { letter } = yield* draw(input);
      yield* (yield* Email).send({ ...letter, ...(yield* testDelivery(staff)) });
    }),
    test_draft: Effect.fn("email.testDraft")(function* (
      input: InputOf<typeof email, "test_draft">,
    ) {
      const delivery = yield* testDelivery(yield* tester);
      yield* transaction(
        Effect.gen(function* () {
          const draft = yield* savedDocument(input);
          const { letter, pictures } = yield* draftLetter(readMedia, draft);
          const { subject, parts, language } = letter;
          yield* (yield* Email).send({ subject, parts, language, pictures, ...delivery });
        }),
      );
    }),
  };
};

/** Leaves out what says the same as Pakshi, and finds what couldn't be filled in. */
function check(
  kind: Kind,
  texts: OwnTexts,
  {
    reader,
    staff,
    path,
  }: { readonly reader: Reader; readonly staff: Reader; readonly path: string },
  saved: OwnTexts = {},
) {
  const { canChange, labels } = kind;
  const pakshis = defaultTexts(kind, reader);
  const own = { ...saved };
  const problems = emailPlaces.flatMap((place) => {
    if (texts[place] === undefined) return [];
    if (!canChange.includes(place))
      return [problemAt(place, forStaff.said("change.fixed"), { staff, path })];
    const isLong = place === "opening" || place === "note";
    const text = (isLong ? texts[place] : texts[place].replaceAll(/\s+/gu, " ")).trim();
    if (!text || text === pakshis[place]) {
      delete own[place];
      return [];
    }
    const stray = strayBraces(text, labels);
    const wrong =
      stray !== undefined
        ? forStaff.said("change.unknown", { name: stray })
        : text.length > longest[place]
          ? forStaff.said("change.tooLong", { most: longest[place] })
          : null;
    own[place] = text;
    if (wrong === null) return [];
    return [problemAt(place, wrong, { staff, path })];
  });
  return { own, problems };
}

const problemAt = (
  place: EmailPlace,
  wrong: Said,
  { staff, path }: { readonly staff: Reader; readonly path: string },
) => ({
  field: "texts",
  path: `${path}.${place}`,
  label: write(forStaff.said(`place.${place}`), staff),
  message: write(wrong, staff),
});

const refuse = (
  problems: readonly ReturnType<typeof problemAt>[],
  code: "invalid" | "condition" = "invalid",
) =>
  staffRefusal(
    code,
    { lines: problems.map(({ label, message }) => `${label}: ${message}`) },
    { problems },
  );
