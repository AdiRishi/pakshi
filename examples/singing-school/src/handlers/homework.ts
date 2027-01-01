import { field } from "pakshi";

import { site } from "../site";

export const answer = site.action("homework", "answer", {
  label: "Answer",
  needs: "homework.edit",
  input: {
    answer: field.text({ multiline: true, optional: true, label: "What I want to say" }),
    answerRecording: field.file({
      optional: true,
      types: ["audio/mpeg", "audio/mp4", "audio/x-m4a", "audio/ogg", "audio/wav", "video/mp4"],
      maxMb: 100,
      label: "A recording of mine",
    }),
  },
  async run({ record: { id, accountId, who }, input, refuse }) {
    if (!input.answer?.trim() && !input.answerRecording)
      return refuse("Write something or add a recording first.");
    const account = await site.system.accounts.get({ id: accountId });
    await site.system.data.homework.update(id, { ...input, answered: true });
    if (account)
      await site.system.email.send({
        to: account.email,
        subject: `I have listened to ${who}`,
        text: `My answer is waiting in your room: ${site.url("/homework")}`,
      });
    return "Sent.";
  },
});

site.job("forget-old-homework", {
  cron: "0 3 * * *",
  async run({ now }) {
    const yearAgo = new Date(
      now.toTemporalInstant().toZonedDateTimeISO(site.timeZone).subtract({ years: 1 })
        .epochMilliseconds,
    );
    for await (const { id } of site.system.data.homework.all({
      where: { createdAt: { lt: yearAgo } },
    }))
      await site.system.data.homework.delete(id, { forever: true });
  },
});
