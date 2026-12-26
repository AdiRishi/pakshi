import type { sendAnswers } from "./calls";
import { mains } from "./wedding";

export type Answers = Parameters<typeof sendAnswers>[0];

const isOneOf =
  <const Options extends readonly string[]>(options: Options) =>
  (value: FormDataEntryValue | null): Options[number] | null =>
    options.find((option) => option === value) ?? null;
const yesOrNo = isOneOf(["Yes", "No"]);
const mainOf = isOneOf(mains);

const textOf = (value: FormDataEntryValue | null) => (typeof value === "string" ? value : "");

/** Reads the form of a household. The name of each input starts with the ID of its guest. */
export const readAnswers = (token: string, form: FormData): Answers => ({
  token,
  song: textOf(form.get("song")),
  guests: form.getAll("guest").map((guest) => {
    const guestId = textOf(guest);
    const said = (name: string) => form.get(`${guestId}.${name}`);
    return {
      guestId,
      mehndi: yesOrNo(said("mehndi")),
      wedding: yesOrNo(said("wedding")),
      walk: yesOrNo(said("walk")),
      main: mainOf(said("main")),
      allergies: textOf(said("allergies")),
      bus: said("bus") !== null,
    };
  }),
});
