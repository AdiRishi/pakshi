import { z } from "zod";

export const maxPlaces = 100;
export const maxDates = 5;

const booking = z.object({
  id: z.string(),
  createdAt: z.number(),
  places: z.number(),
  requestedDates: z.array(z.string()),
  confirmedDate: z.string().optional(),
});
const bookingPage = z.object({ items: z.array(booking), nextCursor: z.string().nullable() });

export type Booking = z.infer<typeof booking>;
export type BookingPage = z.infer<typeof bookingPage>;

export interface BookingAttempt {
  key: string;
  expectedVisitorId: string;
  places: number;
  requestedDates: readonly string[];
}

/** Returns nothing when the visitor is signed out. */
export async function listBookings(cursor?: string): Promise<BookingPage | null> {
  const search = cursor ? `?${new URLSearchParams({ cursor })}` : "";
  const response = await fetch(`/api/bookings${search}`, { cache: "no-store" });
  if (response.status === 401) return null;
  if (!response.ok) throw new Error("Bookings unavailable");
  return bookingPage.parse(await response.json());
}

export async function requestBooking(attempt: BookingAttempt) {
  const response = await fetch("/api/bookings", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(attempt),
  });
  if (response.ok) return "received";
  if (response.status === 400) return "invalid";
  if (response.status === 401) return "signed-out";
  if (response.status === 409) return "conflict";
  if (response.status === 429) return "limited";
  throw new Error("Bookings unavailable");
}
