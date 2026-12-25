import { refused } from "pakshi";

import { site } from "./site";

/** Homework is for students: people with a course, a membership, a class or a lesson. */
export async function isStudent() {
  const found = await Promise.all([
    site.access.has("courses", "all"),
    site.data.purchases.mine.count(),
    site.data.bookings.mine.count(),
    site.data.lessons.mine.count(),
  ]);
  return found.some(Boolean);
}

export async function listHomework() {
  await site.accounts.require();
  const { items } = await site.data.homework.mine.list({
    orderBy: { createdAt: "desc" },
    limit: 100,
  });
  return items;
}

/** Returns what stopped it, for the student. */
export async function sendHomework(homework: { who: string; note: string; recording: File }) {
  await site.accounts.require();
  if (!(await isStudent()))
    return "Homework is for students. Book a class or start a course first.";
  try {
    await site.rateLimit("homework", { times: 10, per: "day" });
    await site.data.homework.mine.create(homework);
  } catch (error) {
    if (refused(error, "too_many"))
      return "Ten recordings in one day! Rest your voice, and send me more tomorrow.";
    if (refused(error, "invalid")) return error.message;
    throw error;
  }
  await site.email.send({
    to: "staff",
    subject: `Homework from ${homework.who}`,
    text: "Listen and answer in Studio, under Homework.",
  });
  return null;
}
