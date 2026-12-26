import { site } from "../site";

site.job("remind-households", {
  cron: "0 10 * * *",
  async run() {
    const { replyBy } = await site.system.data.wedding.get();
    if (!replyBy || site.today() > replyBy || site.today({ days: 14 }) < replyBy) return;
    for await (const household of site.system.data.households.all({
      where: { repliedAt: null },
      withPrivate: true,
    }))
      await site.system.email.send({
        to: household.email,
        subject: "Will you come to our wedding?",
        text: `Dear ${household.name}, please tell us by ${replyBy} who can come: ${household.invitation.url}`,
        once: `reminder:${household.id}`,
      });
  },
});
