import { field } from "pakshi";

import { site } from "../site";

site.on("access.started", {
  name: "Welcome a member",
  async run({ account, collection, entryId }) {
    if (collection !== "courses" || !account.email) return;
    const course = entryId === "all" ? null : await site.system.data.courses.get({ id: entryId });
    await site.system.email.send({
      to: account.email,
      subject: course ? `${course.title} is yours` : "Welcome, member",
      text: course
        ? `Start with the first lesson: ${course.url}`
        : `Every course is open to you: ${site.url("/")}`,
    });
  },
});

const day = 24 * 60 * 60 * 1000;

site.studio.report("quiet-learners", {
  label: "Learners who stopped",
  needs: "any staff",
  help: "They can open a course, but haven't finished a lesson for three weeks.",
  columns: {
    name: field.text({ optional: true }),
    email: field.text({ optional: true }),
    joined: field.datetime(),
  },
  async rows() {
    const threeWeeksAgo = new Date(site.now().getTime() - 21 * day);
    const busy = new Set<string>();
    for await (const { accountId } of site.system.data.finishedLessons.all({
      where: { createdAt: { gte: threeWeeksAgo } },
    }))
      busy.add(accountId);

    const quiet = [];
    for await (const { account, grants } of site.system.access.holders("courses"))
      if (!busy.has(account.id) && grants.every(({ since }) => since < threeWeeksAgo))
        quiet.push({ name: account.name, email: account.email, joined: grants[0].since });
    return quiet;
  },
});
