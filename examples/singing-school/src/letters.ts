import { notFound } from "@tanstack/react-router";

import { site } from "./site";

/** The private link in each letter is enough. Nobody has to sign in to stop them. */
export async function chooseLetters(token: string, wantsLetters: boolean) {
  const student = await site.data.students.get({ link: token });
  if (!student) throw notFound();
  await site.data.students.update(student.id, { wantsLetters });
}
