import { field } from "pakshi";

import { listQuietStudents, openBooks } from "../numbers";
import { site } from "../site";
import { dateInChennai, monthOf } from "../when";

site.job("first-of-the-month", {
  cron: "0 7 1 * *",
  async run({ now }) {
    const [readMonth, quiet] = await Promise.all([openBooks(), listQuietStudents()]);
    const month = readMonth(
      Temporal.PlainYearMonth.from(monthOf(now)).subtract({ months: 1 }).toString(),
    );
    await site.system.email.send({
      to: { staff: "payments.read" },
      subject: `Membership and payments in ${month.month}`,
      text: [
        `Members: ${month.came} came, ${month.went} went.`,
        `In rupees: ${month.rupeesIn.text} came in, ${month.rupeesBack.text} went back.`,
        `In pounds: ${month.poundsIn.text} came in, ${month.poundsBack.text} went back.`,
      ].join("\n\n"),
      once: `month:${month.month}`,
    });
    await site.system.email.send({
      to: { staff: "progress.read" },
      subject: `Practice in ${month.month}`,
      text: [
        quiet.length
          ? `They haven’t practised for three weeks:`
          : "Everybody has practised in the last three weeks.",
        ...quiet.map(
          ({ name, email, lastPractice }) =>
            `${name}, ${email ?? "no email"}, ${lastPractice ? `last on ${dateInChennai(lastPractice)}` : "never so far"}`,
        ),
      ].join("\n\n"),
      once: `practice:${month.month}`,
    });
  },
});

export const months = site.report("months", {
  label: "Month by month",
  help: "Members who came and went, and the money, for the last twelve months.",
  needs: "payments.read",
  columns: {
    month: field.text(),
    came: field.number({ label: "Members came" }),
    went: field.number({ label: "Members went" }),
    rupeesIn: field.money({ currency: "INR", label: "Rupees in" }),
    rupeesBack: field.money({ currency: "INR", label: "Rupees back" }),
    poundsIn: field.money({ currency: "GBP", label: "Pounds in" }),
    poundsBack: field.money({ currency: "GBP", label: "Pounds back" }),
  },
  async rows() {
    const readMonth = await openBooks();
    const current = Temporal.PlainDate.from(site.today()).toPlainYearMonth();
    return Array.from({ length: 12 }, (_, ago) =>
      readMonth(current.subtract({ months: ago }).toString()),
    );
  },
});

export const quietStudents = site.report("quiet-students", {
  label: "Not practised for three weeks",
  needs: "progress.read",
  help: "People with a course who opened no lesson and sent no homework.",
  columns: {
    name: field.text(),
    email: field.text({ format: "email", optional: true }),
    lastPractice: field.datetime({ optional: true, label: "Last practised" }),
  },
  rows: listQuietStudents,
});
