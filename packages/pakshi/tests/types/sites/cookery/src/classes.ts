import { notFound } from "@tanstack/react-router";
import { action, field, query } from "pakshi";

import { site } from "./site";

export const listClasses = query(async () => {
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

export const bookClass = action({
  signedIn: true,
  input: { classId: field.text() },
  refusals: { full: "This class is full.", duplicate: "You already have a place." },
  run: async ({ input: { classId }, account }) => {
    const cookery = await site.data.classes.get({ id: classId });
    if (!cookery) return notFound();
    return site.payments.start({
      title: cookery.title,
      price: { classes: classId },
      creates: { bookings: { classId } },
      buyer: { email: account.email },
      returnTo: "/classes",
    });
  },
});
