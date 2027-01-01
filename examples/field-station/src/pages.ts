import { action, field, query } from "pakshi";

import { site } from "./site";
import { bunksPerStay, lastFortnight, nightsAhead, nightsOnChart } from "./station";

function bookingWindow() {
  const today = site.today();
  const start = Temporal.PlainDate.from(today);
  const onDay = (days: number) => start.add({ days }).toString();
  return { today, onDay, lastDay: onDay(nightsAhead) };
}

export const openStation = query({
  input: { fortnight: field.number({ min: 0, max: lastFortnight }) },
  async run({ input }) {
    const { today, onDay, lastDay } = bookingWindow();
    const first = input.fortnight * nightsOnChart;
    const [notes, account, chart] = await Promise.all([
      site.data.home.get(),
      site.accounts.current(),
      Promise.all(
        Array.from({ length: nightsOnChart }, async (_, i) => {
          const arrival = onDay(first + i);
          const departure = onDay(first + i + 1);
          return { arrival, departure, left: await site.data.stays.left({ arrival, departure }) };
        }),
      ),
    ]);
    const stays = account
      ? await site.data.stays.all({
          where: { status: "Booked", departure: { gt: today } },
          orderBy: { arrival: "asc" },
          select: { arrival: true, departure: true, bunks: true },
        })
      : [];

    return {
      notes,
      today,
      lastDay,
      volunteer: account?.name ?? null,
      stays,
      nights: chart.map((night) => ({
        ...night,
        yours: stays
          .filter((stay) => stay.arrival <= night.arrival && stay.departure > night.arrival)
          .reduce((bunks, stay) => bunks + stay.bunks, 0),
      })),
    };
  },
});

export const reserveBunks = action({
  signedIn: true,
  input: {
    arrival: field.date(),
    departure: field.date(),
    bunks: field.number({ min: 1, max: bunksPerStay }),
  },
  refusals: {
    past: "Choose an arrival date from today onwards.",
    dates: "Leave at least one day after you arrive.",
    too_far: "Bookings open a year ahead. Choose an earlier departure.",
    full: "There aren't enough bunks on every night of that stay. Try other nights or fewer bunks.",
  },
  async run({ account, input, refuse }) {
    const { today, lastDay } = bookingWindow();
    if (input.arrival < today) return refuse("past");
    if (input.departure <= input.arrival) return refuse("dates");
    if (input.departure > lastDay) return refuse("too_far");
    await site.data.stays.create({ ...input, volunteer: account.name });
  },
});

export const cancelStay = action({
  signedIn: true,
  input: { id: field.text() },
  refusals: {
    not_found: "We couldn't find that stay.",
    condition: "This stay has already ended or been cancelled.",
  },
  async run({ input }) {
    await site.data.stays.update(
      input.id,
      { status: "Cancelled" },
      { if: { status: "Booked", departure: { gt: site.today() } } },
    );
  },
});
