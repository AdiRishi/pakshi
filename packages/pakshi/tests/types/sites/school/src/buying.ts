import { notFound, redirect } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { site } from "./site";

/** Plain functions, so that a test can call them. */
export async function startCourse(slug: string) {
  await site.accounts.require();
  const course = await site.data.courses.get({ slug });
  if (!course) throw notFound();
  return site.payments.start({
    title: course.title,
    amount: course.price,
    opens: { courses: course.id },
    returnTo: `/courses/${course.slug}`,
  });
}

export async function startMembership() {
  await site.accounts.require();
  const { title, pricePerYear } = await site.data.membership.get();
  if (!title || !pricePerYear) throw new Error("Nobody has published the membership yet.");
  return site.payments.start({
    title,
    amount: pricePerYear,
    every: "year",
    opens: { courses: "all" },
    returnTo: "/account",
  });
}

export const buyCourse = createServerFn({ method: "POST" })
  .validator(z.object({ slug: z.string() }))
  .handler(async ({ data }) => {
    const payment = await startCourse(data.slug);
    throw redirect({ href: payment.url });
  });

export const buyMembership = createServerFn({ method: "POST" }).handler(async () => {
  const payment = await startMembership();
  throw redirect({ href: payment.url });
});

async function findMembership() {
  const subscriptions = await site.payments.subscriptions();
  return subscriptions.find(({ opens }) => opens?.courses === "all") ?? null;
}

export const openAccount = createServerFn().handler(async () => {
  const account = await site.accounts.require();
  return { name: account.name, membership: await findMembership() };
});

export const cancelMembership = createServerFn({ method: "POST" }).handler(async () => {
  await site.accounts.require();
  const membership = await findMembership();
  if (membership) await site.payments.cancel(membership.id);
});
