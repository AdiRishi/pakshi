import type { Said } from "@repo/definition/texts";
import type { EmailRow } from "@repo/definition/wire";
import {
  defineEmail,
  forEachStudioLanguage,
  Studio,
  studioLanguage,
  type TextLanguage,
} from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { forStaff } from "../texts/staff/index.ts";

/** What somebody filled in, as one reader of Studio has it. */
export interface Notice {
  /** What staff call the form. */
  readonly form: string;
  /** The form and who filled it in, if it asks for a name. */
  readonly title: Said;
  readonly answers: readonly EmailRow[];
  /** Whether the end of something is missing, because it is too long for an email. */
  readonly isShortened: boolean;
  /** Whether there are answers that no email may have. */
  readonly hasMore: boolean;
  /** Where it is in Studio. */
  readonly page: string;
}

export const formEmail = defineEmail({
  id: "data.form",
  to: "staff",
  title: forStaff.said("notify.email"),
  when: forStaff.said("notify.when"),
  says: forStaff,
  texts: {
    subject: "notify.subject",
    heading: "notify.heading",
    opening: "notify.opening",
  },
  labels: {
    title: forStaff.said("notify.values.title"),
    form: forStaff.said("notify.values.form"),
  },
  write: (notices: Readonly<Record<TextLanguage, Notice>>, reader) => {
    const { title, form, answers, isShortened, hasMore, page } =
      notices[studioLanguage(reader.tag)];
    const say = forStaff.in(reader);
    return {
      values: { title, form },
      parts: [
        { facts: answers },
        ...(isShortened ? [{ small: say("notify.long") }] : []),
        ...(hasMore ? [{ small: say("notify.more") }] : []),
        { button: { label: say("notify.open"), url: page } },
      ],
    };
  },
  example: Effect.gen(function* () {
    const page = (yield* Studio).linkTo("/");
    return yield* forEachStudioLanguage(() => ({
      form: "Contact",
      title: "Contact: Asha Rao",
      answers: [
        ["Name", "Asha Rao"],
        ["Message", "Do you have the moor jumper in M?\nI would collect it on Saturday."],
      ] as const,
      isShortened: false,
      hasMore: false,
      page,
    }));
  }),
});
