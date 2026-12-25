import { createFileRoute, redirect } from "@tanstack/react-router";
import { createServerFn, useServerFn } from "@tanstack/react-start";
import { money } from "pakshi";
import { z } from "zod";

import { site } from "../site";

const openAppeal = createServerFn().handler(() => site.data.appeal.get());

const donate = createServerFn({ method: "POST" })
  .validator(
    z.object({ pounds: z.number().min(1).max(10_000).multipleOf(0.01), monthly: z.boolean() }),
  )
  .handler(async ({ data }) => {
    const payment = await site.payments.start({
      title: data.monthly ? "Monthly donation" : "Donation",
      amount: money(data.pounds, "GBP"),
      ...(data.monthly && { every: "month" }),
      returnTo: "/thank-you",
      metadata: { kind: "donation" },
    });
    throw redirect({ href: payment.url });
  });

export const Route = createFileRoute("/donate")({ loader: () => openAppeal(), component: Donate });

function Donate() {
  const start = useServerFn(donate);
  const send = (form: FormData) =>
    start({ data: { pounds: Number(form.get("pounds")), monthly: form.get("monthly") === "on" } });
  return (
    <form action={send}>
      <h1>{Route.useLoaderData().headline}</h1>
      <input name="pounds" type="number" min={1} step={0.01} required aria-label="Pounds" />
      <label>
        <input name="monthly" type="checkbox" /> Every month
      </label>
      <button>Donate</button>
    </form>
  );
}
