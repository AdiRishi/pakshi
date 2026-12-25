import { z } from "zod";

import { mains } from "./wedding";

const answer = z.enum(["Yes", "No"]);

const answers = z.object({
  song: z.string().trim(),
  guests: z.array(
    z.object({
      id: z.string(),
      mehndi: answer.optional(),
      wedding: answer.optional(),
      walk: answer.optional(),
      main: z.enum(mains).optional(),
      allergies: z.string().trim(),
      bus: z.boolean(),
    }),
  ),
});
export type Answers = z.infer<typeof answers>;

/** Reads the form of a household. The name of each input starts with the ID of its guest. */
export const readAnswers = (form: FormData) =>
  answers.parse({
    song: form.get("song"),
    guests: z
      .array(z.string())
      .parse(form.getAll("guest"))
      .map((id) => ({
        id,
        mehndi: form.get(`${id}.mehndi`) ?? undefined,
        wedding: form.get(`${id}.wedding`) ?? undefined,
        walk: form.get(`${id}.walk`) ?? undefined,
        main: form.get(`${id}.main`) ?? undefined,
        allergies: form.get(`${id}.allergies`),
        bus: form.has(`${id}.bus`),
      })),
  });
