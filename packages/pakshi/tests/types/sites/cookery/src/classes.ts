import { notFound, redirect } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { refused } from "pakshi";
import { z } from "zod";

import { site } from "./site";

export const listClasses = createServerFn().handler(async () => {
  const classes = await site.data.classes.all({
    where: { starts: { gt: site.now() } },
    orderBy: { starts: "asc" },
  });
  return Promise.all(
    classes.map(async (item) => ({
      ...item,
      left: await site.data.bookings.left({ classId: item.id }),
    })),
  );
});

export const bookClass = createServerFn({ method: "POST" })
  .validator(z.object({ classId: z.string() }))
  .handler(async ({ data: { classId } }) => {
    const { email } = await site.accounts.require();
    const cookery = await site.data.classes.get({ id: classId });
    if (!cookery) throw notFound();
    try {
      const { url } = await site.payments.start({
        title: cookery.title,
        amount: cookery.price,
        creates: { bookings: { classId } },
        buyer: { email },
        returnTo: "/classes",
      });
      throw redirect({ href: url });
    } catch (error) {
      if (refused(error, "full")) return "This class is full.";
      if (refused(error, "duplicate")) return "You already have a place.";
      throw error;
    }
  });
