import { field } from "pakshi";

import { sendSome } from "../letters";
import { site } from "../site";

site.studio.button("letters", "try", {
  label: "Send it to me first",
  needs: "letters.edit",
  async run({ record: { subject, text }, staff }) {
    await site.system.email.send({ to: staff.email, subject, text });
    return `Sent to ${staff.email}.`;
  },
});

const sendLetter = site.workflow("letter", {
  input: { letterId: field.text() },
  async run({ input: { letterId }, step }) {
    let cursor: string | null = null;
    let page = 1;
    do {
      const from: string | null = cursor;
      cursor = await step.do(`page ${page}`, () => sendSome(letterId, from));
      page += 1;
    } while (cursor !== null);
  },
});

site.studio.button("letters", "send", {
  label: "Send to my students",
  needs: "letters.edit",
  when: { sentAt: null },
  confirm: "It goes out now, to everybody who wants my letters.",
  async run({ record: { id } }) {
    await sendLetter.start({ letterId: id }, { id });
    await site.system.data.letters.update(id, { sentAt: site.now() });
    return "It is on its way.";
  },
});
