import type { Client } from "pakshi";
import { z } from "zod";

import type config from "../pakshi.config";
import { dayKey } from "./dates";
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

const headers = { "Cache-Control": "private, no-store" };

export async function bookingRequest(request: Request, site: Client<typeof config>) {
  const url = new URL(request.url);
  const user = await site.auth.currentUser();
  if (request.method === "GET") {
    if (!user) return new Response(null, { status: 401, headers });
    const page = await site.data.bookings.list({
      where: { requestedBy: user.id },
      cursor: url.searchParams.get("cursor") ?? undefined,
    });
    const items = page.items.map(({ id, createdAt, places, requestedDates, confirmedDate }) => ({
      id,
      createdAt: createdAt.getTime(),
      places,
      requestedDates,
      confirmedDate,
    }));
    return Response.json({ items, nextCursor: page.nextCursor }, { headers });
  }
  if (request.method !== "POST")
    return new Response(null, { status: 405, headers: { ...headers, Allow: "GET, POST" } });
  if (request.headers.get("Origin") !== url.origin)
    return new Response(null, { status: 403, headers });
  if (request.headers.get("Content-Type")?.split(";")[0] !== "application/json")
    return new Response(null, { status: 415, headers });
  if (!user) return new Response(null, { status: 401, headers });
  if (!(await site.limit("book"))) return new Response(null, { status: 429, headers });
  const input = proposal.safeParse(await request.json().catch(() => null));
  if (!input.success) return new Response(null, { status: 400, headers });
  if (input.data.expectedVisitorId !== user.id) return new Response(null, { status: 401, headers });
  const { key, places, requestedDates } = input.data;
  const { items } = await site.data.bookings.list({
    where: { request: key, requestedBy: user.id },
    limit: 1,
  });
  // A first try may have been saved although its reply was lost.
  const [earlier] = items;
  if (earlier) {
    const same =
      earlier.places === places && earlier.requestedDates.join() === requestedDates.join();
    return Response.json(
      { status: same ? "saved" : "conflict" },
      { headers, status: same ? 200 : 409 },
    );
  }
  const today = dayKey(new Date());
  if (requestedDates.some((day) => day <= today))
    return Response.json({ status: "invalid" }, { headers, status: 400 });
  const { status } = await site.data.bookings.create({
    request: key,
    requestedBy: user.id,
    contact: user.email,
    places,
    requestedDates,
  });
  return Response.json({ status }, { headers, status: status === "invalid" ? 400 : 200 });
}
