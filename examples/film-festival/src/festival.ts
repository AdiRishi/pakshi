import { z } from "zod";

export const days = [
  { key: "friday", label: "Friday", date: "2027-06-18", shortDate: "18 June" },
  { key: "saturday", label: "Saturday", date: "2027-06-19", shortDate: "19 June" },
  { key: "sunday", label: "Sunday", date: "2027-06-20", shortDate: "20 June" },
] as const;

export const halls = [
  { key: "old-mill", label: "Old Mill" },
  { key: "fell-hall", label: "Fell Hall" },
  { key: "boathouse", label: "Boathouse" },
] as const;

/** An address with an unknown filter still opens the programme. */
export const programmeSearch = z.object({
  day: z
    .enum(days.map((day) => day.key))
    .optional()
    .catch(undefined),
  hall: z
    .enum(halls.map((hall) => hall.key))
    .optional()
    .catch(undefined),
  captions: z.literal("yes").optional().catch(undefined),
});

export type ProgrammeSearch = z.infer<typeof programmeSearch>;

export function describeSelection(search: ProgrammeSearch) {
  const day = days.find((day) => day.key === search.day);
  return [
    day ? `${day.label} ${day.shortDate}` : "All days",
    halls.find((hall) => hall.key === search.hall)?.label ?? "all halls",
    ...(search.captions ? ["open captions only"] : []),
  ].join(", ");
}
