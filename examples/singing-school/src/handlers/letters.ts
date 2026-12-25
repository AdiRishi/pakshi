import { field } from "pakshi";

import { site } from "../site";

site.action("letters", "try", {
  label: "Send it to me first",
  async run({ record: { subject, text }, staff }) {
    await site.email.send({ to: staff.email, subject, text });
    return `Sent to ${staff.email}.`;
  },
});

const sendLetter = site.workflow("letter", {
  input: { letterId: field.text() },
  async run({ input: { letterId }, step }) {
    await step.do("send", async () => {
      const letter = await site.data.letters.get(letterId);
      if (!letter) return;
      for await (const { account, link } of site.data.students.all({
        where: { wantsLetters: true },
        include: { account: true },
        withPrivate: true,
      }))
        if (account)
          await site.email.send({
            to: account.email,
            subject: letter.subject,
            text: `${letter.text}\n\nNo more letters? One click is enough: ${link.url}`,
            once: `letter:${letterId}:${account.id}`,
          });
    });
  },
});

site.action("letters", "send", {
  label: "Send to my students",
  when: { sentAt: null },
  confirm: "It goes out now, to everybody who wants my letters.",
  async run({ record: { id } }) {
    await sendLetter.start({ letterId: id }, { id });
    await site.data.letters.update(id, { sentAt: site.now() });
    return "It is on its way.";
  },
});
