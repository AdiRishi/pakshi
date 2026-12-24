import { createServerFn } from "@tanstack/react-start";
import { setResponseHeader } from "@tanstack/react-start/server";
import { z } from "zod";

import { dayKey, dropOffDays } from "./days";
import { bookingDetails } from "./repairs";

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
  .handler(async ({ context: { site }, data: { cursor } }) => {
    setResponseHeader("Cache-Control", "private, no-store");
    const user = await site.auth.currentUser();
    if (!user) return null;
    return site.data.repairs.list({ where: { rider: user.id }, cursor });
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
    const { key: request, expectedRiderId, serviceId, serviceName, ...details } = data;
    const user = await site.auth.currentUser();
    if (user?.id !== expectedRiderId) return "signed-out";
    // The first try may have been saved before a price list edit or midnight.
    if (await site.data.repairs.count({ request, rider: user.id })) return "saved";
    const service = await site.content.services.get(serviceId);
    if (
      service?.data.name !== serviceName ||
      service.data.price < 0 ||
      !dropOffDays(dayKey(new Date())).includes(details.dropOffOn)
    )
      return "invalid";
    const { status } = await site.data.repairs.create({
      ...details,
      request,
      rider: user.id,
      contact: user.email,
      service: serviceId,
      serviceName,
      stage: "requested",
      status: "open",
    });
    // A second copy of the same request arrived at the same moment.
    return status === "duplicate" ? "saved" : status;
  });
