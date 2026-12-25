import { notFound, redirect } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { refused } from "pakshi";
import { z } from "zod";

import { outcomes, vans } from "../rules";
import {
  listVan,
  listToday,
  openParcel,
  packParcel,
  setOutcome,
  unpackToday,
} from "../server/parcels";
import { requireVolunteer } from "../server/people";
import { listArrivals, receive, takeBack } from "../server/receiving";
import { site } from "../site";

const one = z.object({ id: z.string() });

export const openToday = createServerFn().handler(async () => {
  await requireVolunteer();
  return { today: site.today(), parcels: await listToday() };
});

export const openPacking = createServerFn()
  .validator(one)
  .handler(async ({ data }) => {
    await requireVolunteer();
    return openParcel(data.id);
  });

export const pack = createServerFn({ method: "POST" })
  .validator(one.extend({ contents: z.record(z.string(), z.number().int().min(1).max(200)) }))
  .handler(async ({ data }) => {
    const problem = await packParcel(data.id, data.contents, await requireVolunteer());
    if (problem) return problem;
    throw redirect({ to: "/work" });
  });

/** Says so when a colleague changed the parcel first. */
async function unlessChanged(change: Promise<void>) {
  try {
    await change;
  } catch (error) {
    if (refused(error, "condition")) return "A colleague was faster. You see now what they saved.";
    throw error;
  }
}

export const undoPacking = createServerFn({ method: "POST" })
  .validator(one)
  .handler(async ({ data }) => {
    await requireVolunteer();
    return unlessChanged(unpackToday(data.id));
  });

export const openVan = createServerFn()
  .validator(z.object({ number: z.coerce.number<string>() }))
  .handler(async ({ data }) => {
    await requireVolunteer();
    const van = vans[data.number - 1];
    if (!van) throw notFound();
    return { van, today: site.today(), stops: await listVan(van) };
  });

export const markOutcome = createServerFn({ method: "POST" })
  .validator(one.extend({ status: z.enum([...outcomes, "Packed"]) }))
  .handler(async ({ data }) => {
    await requireVolunteer();
    return unlessChanged(setOutcome(data.id, data.status));
  });

export const openReceiving = createServerFn().handler(async () => {
  await requireVolunteer();
  return listArrivals();
});

export const receiveFood = createServerFn({ method: "POST" })
  .validator(
    z.object({
      donor: z.string().trim().max(100),
      foodId: z.string().min(1),
      quantity: z.number().int().min(1).max(9999),
      useBy: z.iso.date().nullable(),
    }),
  )
  .handler(async ({ data }) => receive(data, await requireVolunteer()));

export const takeBackFood = createServerFn({ method: "POST" })
  .validator(one)
  .handler(async ({ data }) => {
    await requireVolunteer();
    return takeBack(data.id);
  });
