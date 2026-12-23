import type { Client } from "pakshi";
import type { StaffDecision, StaffInvocation } from "pakshi/server";
import { z } from "zod";

import type config from "../pakshi.config";
import { dayKey, formatDay } from "./dates";
import { maxDates, maxPlaces } from "./my-bookings";

const dates = z
  .array(z.iso.date())
  .min(1)
  .max(maxDates)
  .refine((values) => new Set(values).size === values.length);
const details = z.strictObject({
  places: z.int().min(1).max(maxPlaces),
  requestedDates: dates,
});

const proposal = details.extend({
  key: z.uuidv4(),
  expectedVisitorId: z.string().min(1),
});

const booking = details.extend({
  contact: z.string(),
  confirmedDate: z.iso.date().optional(),
});

const headers = { "Cache-Control": "private, no-store" };

export async function bookingRequest(request: Request, site: Client<typeof config>) {
  const url = new URL(request.url);
  if (request.method === "GET") {
    const page = await site.data.bookings.list(url.searchParams.get("cursor") ?? undefined);
    if (!page) return new Response(null, { status: 401, headers });
    const items = page.items.map(({ id, createdAt, values }) => ({
      id,
      createdAt,
      places: values.places,
      requestedDates: values.requestedDates,
      confirmedDate: values.confirmedDate,
    }));
    return Response.json({ items, nextCursor: page.nextCursor }, { headers });
  }
  if (request.method !== "POST")
    return new Response(null, { status: 405, headers: { ...headers, Allow: "GET, POST" } });
  if (request.headers.get("Origin") !== url.origin)
    return new Response(null, { status: 403, headers });
  if (request.headers.get("Content-Type")?.split(";")[0] !== "application/json")
    return new Response(null, { status: 415, headers });
  const user = await site.auth.currentUser();
  if (!user) return new Response(null, { status: 401, headers });
  const input = proposal.safeParse(await request.json().catch(() => null));
  if (!input.success) return new Response(null, { status: 400, headers });
  if (input.data.expectedVisitorId !== user.id) return new Response(null, { status: 401, headers });
  const { key, places, requestedDates } = input.data;
  const today = dayKey(new Date());
  const { status } = await site.data.bookings.create({
    key,
    retryOnly: requestedDates.some((day) => day <= today),
    values: { contact: user.email, places, requestedDates },
  });
  if (status === "forbidden") return new Response(null, { status: 401, headers });
  return Response.json(
    { status },
    { headers, status: status === "saved" ? 200 : status === "conflict" ? 409 : 400 },
  );
}

export function decideBooking(input: StaffInvocation): StaffDecision {
  if (input.collection !== "bookings") return { status: "forbidden" };
  if (input.operation === "apply") {
    const values = booking.parse(input.record.values);
    if (values.confirmedDate) return { status: "conflict" };
    if (!values.requestedDates.includes(input.value)) return { status: "invalid" };
    return { status: "update", changes: { confirmedDate: input.value } };
  }
  const fr = input.locale === "fr";
  const format = (date: string) => formatDay(date, fr ? "fr" : "en", { dateStyle: "full" });
  return {
    status: "allowed",
    cards: input.records.map(({ id, values }) => {
      const { contact, places, requestedDates, confirmedDate } = booking.parse(values);
      const size = places === 1 ? "1 place" : `${places} places`;
      const status = confirmedDate
        ? (fr ? "Confirmée pour le " : "Confirmed for ") + format(confirmedDate)
        : fr
          ? "En attente"
          : "Pending";
      return {
        id,
        title: contact,
        description: size + " · " + status,
        choices: confirmedDate
          ? []
          : requestedDates.map((value) => ({
              value,
              label: (fr ? "Confirmer le " : "Confirm ") + format(value),
            })),
      };
    }),
  };
}
