import { field } from "pakshi";

import { site } from "../site";
import { hoursAfter } from "../when";

site.action("homework", "answer", {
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
  async run({ record: { id, accountId, who }, input }) {
    if (!input.answer && !input.answerRecording) return "Write something or add a recording first.";
    const account = await site.accounts.get({ id: accountId });
    await site.data.homework.update(id, { ...input, answered: true });
    if (account)
      await site.email.send({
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
    const yearAgo = hoursAfter(now, -24 * 365);
    for await (const { id } of site.data.homework.all({ where: { createdAt: { lt: yearAgo } } }))
      await site.data.homework.delete(id, { forever: true });
  },
});
