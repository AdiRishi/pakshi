import { field } from "pakshi";

import { site } from "../site";

site.on("payment.paid", {
  name: "Confirm a class",
  async run({ payment, created }) {
    for (const { classId } of created.bookings) {
      const cookery = await site.system.data.classes.get({ id: classId });
      if (cookery)
        await site.system.email.send({
          to: payment.buyer.email,
          subject: `See you at ${cookery.title}`,
          text: cookery.url,
        });
    }
  },
});

site.studio.button("bookings", "cancel", {
  label: "Cancel and give the money back",
  needs: "payments.refund",
  confirm: "Their place goes to someone else.",
  async run({ record }) {
    await site.system.payments.refund({ bookings: record.id });
    return "Cancelled.";
  },
});

site.studio.button("bookings", "move", {
  label: "Move to another class",
  needs: "bookings.edit",
  input: { classId: field.reference({ to: "classes" }) },
  async run({ record, input }) {
    await site.system.data.bookings.update(record.id, input);
    return "Moved.";
  },
});

site.studio.button("classes", "send-recipe", {
  label: "Email the recipe to everyone who came",
  needs: "classes.edit",
  async run({ record }) {
    const recipe = await site.system.data.recipes.get(
      { id: record.recipeId },
      { withPrivate: true },
    );
    if (!recipe) return "Publish the recipe first.";
    const steps = recipe.steps.map(({ text }) => text.plain).join("\n\n");
    for await (const { id, account } of site.system.data.bookings.all({
      where: { classId: record.id },
      include: { account: true },
    }))
      if (account?.email)
        await site.system.email.send({
          to: account.email,
          subject: recipe.title,
          text: steps,
          once: `recipe:${id}`,
        });
    return "The recipe is on its way.";
  },
});

site.studio.report("club-years-ending", {
  label: "Club years that end in the next 30 days",
  needs: "any staff",
  columns: {
    name: field.text({ optional: true }),
    email: field.text({ optional: true }),
    ends: field.datetime(),
  },
  async rows() {
    const soon = new Date(site.now().getTime() + 30 * 24 * 60 * 60 * 1000);
    const rows = [];
    for await (const { account, grants } of site.system.access.holders("recipes"))
      for (const { until } of grants)
        if (until && until <= soon)
          rows.push({ name: account.name, email: account.email, ends: until });
    return rows;
  },
});
