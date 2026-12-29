import { notFound } from "@tanstack/react-router";
import { action, field, query } from "pakshi";

import { site } from "./site";

export const buyCourse = action({
  signedIn: true,
  input: { slug: field.text() },
  run: async ({ input }) => {
    const course = await site.data.courses.get(input);
    if (!course) return notFound();
    return site.payments.start({
      title: course.title,
      price: { courses: course.id },
      opens: { courses: course.id },
      returnTo: `/courses/${course.slug}`,
    });
  },
});

export const buyMembership = action({
  signedIn: true,
  refusals: { no_price: "Nobody can join yet. Please come back in a few days." },
  run: async ({ refuse }) => {
    const { title, pricePerYear } = await site.data.membership.get();
    if (!title || !pricePerYear) return refuse("no_price");
    return site.payments.start({
      title,
      price: { membership: true },
      every: "year",
      opens: { courses: "all" },
      returnTo: "/account",
    });
  },
});

export const openMembership = query(() => site.data.membership.get());

async function findMembership() {
  const subscriptions = await site.payments.subscriptions();
  return subscriptions.find(({ opens }) => opens?.courses?.includes("all")) ?? null;
}

export const openAccount = query({
  signedIn: true,
  run: async ({ account }) => ({ name: account.name, membership: await findMembership() }),
});

export const cancelMembership = action({
  signedIn: true,
  run: async () => {
    const membership = await findMembership();
    if (membership) await site.payments.cancel(membership.id);
  },
});
