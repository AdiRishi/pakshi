import { field } from "pakshi";

import { site } from "../site";

/** Asks once whether the answer helped, two days later. */
const followUp = site.workflow("follow-up", {
  input: { email: field.text(), name: field.text() },
  async run({ input, step }) {
    await step.sleep("two days", "2 days");
    await step.do("ask", () =>
      site.email.send({
        to: input.email,
        subject: "Did we help?",
        text: `Dear ${input.name}, reply if you still have a question.`,
      }),
    );
  },
});

site.on("form.submitted", async ({ eventId, record }) => {
  await followUp.start({ email: record.email, name: record.name }, { id: eventId });
  const phone = record.answers.find(({ question }) => question.startsWith("Phone"));
  if (phone)
    await site.email.send({
      to: "desk@harbour.example",
      subject: `Call ${record.name}`,
      text: phone.answer,
    });
});
