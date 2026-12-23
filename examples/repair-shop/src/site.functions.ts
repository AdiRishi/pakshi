import { createServerFn } from "@tanstack/react-start";
import { setResponseHeader } from "@tanstack/react-start/server";
import { z } from "zod";

import { dayKey, dropOffDays } from "./days";
import { bookingDetails, readRepair } from "./repairs";

export const listServices = createServerFn().handler(async ({ context }) => {
  const { items } = await context.site.content.services.list({
    where: { price: { gte: 0 } },
    orderBy: { price: "asc" },
    limit: 100,
  });
  return items.map(({ id, data: { name, price, description } }) => ({
    id,
    data: { name, price, description },
  }));
});

export const getRider = createServerFn().handler(async ({ context }) => {
  setResponseHeader("Cache-Control", "private, no-store");
  const user = await context.site.auth.currentUser();
  return user && { id: user.id, email: user.email };
});

export type Rider = NonNullable<Awaited<ReturnType<typeof getRider>>>;

/** Returns null when the rider is signed out. */
export const listRepairs = createServerFn()
  .validator(z.object({ cursor: z.string().optional() }))
  .handler(async ({ context, data }) => {
    setResponseHeader("Cache-Control", "private, no-store");
    const page = await context.site.data.repairs.list(data.cursor);
    if (!page) return null;
    return {
      items: page.items.map(({ id, values }) => ({
        id,
        ...readRepair(values),
      })),
      nextCursor: page.nextCursor,
    };
  });

export type RepairPage = NonNullable<Awaited<ReturnType<typeof listRepairs>>>;
export type Repair = RepairPage["items"][number];

const booking = bookingDetails.extend({
  key: z.uuidv4(),
  expectedRiderId: z.string().min(1),
  serviceId: z.string().min(1),
  serviceName: z.string().min(1),
});

export type Booking = z.infer<typeof booking>;

export const bookRepair = createServerFn({ method: "POST" })
  .validator(booking)
  .handler(async ({ context: { site }, data }) => {
    const { key, expectedRiderId, ...values } = data;
    const user = await site.auth.currentUser();
    if (user?.id !== expectedRiderId) return "signed-out";
    const service = await site.content.services.get(data.serviceId);
    // The first try may have been saved before a price list edit or midnight.
    const retryOnly =
      service?.data.name !== data.serviceName ||
      service.data.price < 0 ||
      !dropOffDays(dayKey(new Date())).includes(data.dropOffOn);
    const { status } = await site.data.repairs.create({
      key,
      retryOnly,
      values: { contact: user.email, ...values },
    });
    return status === "forbidden" ? "signed-out" : status;
  });
