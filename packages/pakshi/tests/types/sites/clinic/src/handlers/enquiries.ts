import { field } from "pakshi";

import { site } from "../site";

/** Asks once whether the answer helped, two days later. */
const followUp = site.workflow("follow-up", {
  input: { email: field.text(), name: field.text() },
  async run({ input, step }) {
    await step.sleep("two days", "2 days");
    await step.do("ask", () =>
      site.system.email.send({
        to: input.email,
        subject: "Did we help?",
        text: `Dear ${input.name}, reply if you still have a question.`,
      }),
    );
  },
});

site.on("form.submitted", {
  name: "Follow up an enquiry",
  async run({ eventId, record }) {
    await followUp.start({ email: record.email, name: record.name }, { id: eventId });
    const phone = record.answers.find(({ question }) => question.startsWith("Phone"));
    if (phone)
      await site.system.email.send({
        to: "desk@harbour.example",
        subject: `Call ${record.name}`,
        text: phone.answer,
      });
  },
});

site.studio.button("enquiries", "invite", {
  label: "Make them a patient",
  needs: "enquiries.edit",
  async run({ record: { email, name } }) {
    await site.system.accounts.add({ email, name }, { invite: true });
    return `${name} has an invitation.`;
  },
});
