import { field } from "pakshi";

import { listQuietStudents, readMonth } from "../numbers";
import { site } from "../site";
import { CHENNAI, dayIn, hoursAfter, monthOf } from "../when";

const FIRST_MORNING = "0 7 1 * *";

site.job("first-of-the-month", {
  cron: FIRST_MORNING,
  async run({ now }) {
    const month = await readMonth(monthOf(hoursAfter(now, -24)));
    const quiet = await listQuietStudents();
    await site.email.send({
      to: "staff",
      subject: `Your music room in ${month.month}`,
      text: [
        `Members: ${month.came} came, ${month.went} went.`,
        `In rupees: ${month.rupeesIn.text} came in, ${month.rupeesBack.text} went back.`,
        `In pounds: ${month.poundsIn.text} came in, ${month.poundsBack.text} went back.`,
        quiet.length
          ? `They haven’t practised for three weeks:`
          : "Everybody has practised in the last three weeks.",
        ...quiet.map(
          ({ name, email, lastPractice }) =>
            `${name}, ${email}, ${lastPractice ? `last on ${dayIn(CHENNAI, lastPractice)}` : "never so far"}`,
        ),
      ].join("\n\n"),
      once: `month:${month.month}`,
    });
  },
});

site.report("months", {
  label: "Month by month",
  help: "Members who came and went, and the money, for the last twelve months.",
  columns: {
    month: field.text(),
    came: field.number({ label: "Members came" }),
    went: field.number({ label: "Members went" }),
    rupeesIn: field.money({ currency: "INR", label: "Rupees in" }),
    rupeesBack: field.money({ currency: "INR", label: "Rupees back" }),
    poundsIn: field.money({ currency: "GBP", label: "Pounds in" }),
    poundsBack: field.money({ currency: "GBP", label: "Pounds back" }),
  },
  rows() {
    const [year = 0, month = 0] = site.today().split("-").map(Number);
    return Promise.all(
      Array.from({ length: 12 }, (_, ago) =>
        readMonth(new Date(Date.UTC(year, month - 1 - ago)).toISOString().slice(0, 7)),
      ),
    );
  },
});

site.report("quiet-students", {
  label: "Not practised for three weeks",
  help: "People with a course who opened no lesson and sent no homework.",
  columns: {
    name: field.text(),
    email: field.text({ format: "email" }),
    lastPractice: field.datetime({ optional: true, label: "Last practised" }),
  },
  rows: listQuietStudents,
});

site.action("tickets", "arrived", {
  label: "They are here",
  when: { arrived: false },
  async run({ record: { id, name } }) {
    await site.data.tickets.update(id, { arrived: true });
    return `Welcome, ${name}.`;
  },
});
