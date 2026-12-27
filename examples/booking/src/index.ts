import { field, type Site, type SiteDefinition } from "pakshi";

export const bookingPermissions = {
  "register.read": "Read the attendance register",
  "register.mark": "Mark attendance",
};

/** Each occurrence has its own capacity. The site supplies the reference and the unique key. */
export function groupBookings<const Max extends Record<string, string>>(max: Max) {
  return {
    owned: true,
    whenAccountDeleted: "delete",
    staff: "read",
    capacity: { max, per: ["starts"] },
    indexes: ["starts", ["accountId", "starts"]],
  } as const;
}

interface BookingFields {
  starts: ReturnType<typeof field.datetime<false>>;
  who: ReturnType<typeof field.text<false>>;
  present: ReturnType<typeof field.boolean<false>>;
}

export const bookingFields: BookingFields = {
  starts: field.datetime(),
  who: field.text({ label: "Who comes" }),
  present: field.boolean({ default: false }),
};

type Clock = Pick<Site<SiteDefinition>, "today" | "at">;

/** A range for a starts filter, including the first midnight and excluding the next. */
export function today(clock: Clock) {
  return {
    gte: clock.at(clock.today(), "00:00"),
    lt: clock.at(clock.today({ days: 1 }), "00:00"),
  };
}

interface AttendanceAction {
  label: string;
  needs: readonly ["register.read", "register.mark"];
  input: Pick<BookingFields, "present">;
}

export const attendance: AttendanceAction = {
  label: "Save attendance",
  needs: ["register.read", "register.mark"],
  input: { present: field.boolean({ label: "Present" }) },
};

interface Booking {
  id: string;
  starts: Date;
  who: string;
  present: boolean;
}

interface Bookings {
  update(
    id: string,
    changes: { present: boolean },
    options: { if: { starts: { gte: Date; lte: Date }; present: boolean } },
  ): Promise<Booking>;
}

/** Apply the requested state to the booking that staff reviewed. */
export async function markAttendance(
  clock: Clock,
  bookings: Bookings,
  {
    record,
    input,
    refuse,
  }: {
    record: Booking;
    input: { present: boolean };
    refuse: (message: string) => never;
  },
) {
  const { gte, lt } = today(clock);
  const { id, starts, who, present } = record;
  if (starts < gte || starts >= lt) return refuse("Choose a booking from today's register.");
  await bookings.update(
    id,
    { present: input.present },
    {
      if: { starts: { gte: starts, lte: starts }, present },
    },
  );
  return input.present ? `${who} is marked present.` : `${who} is no longer marked present.`;
}
