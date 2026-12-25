import type { CalendarEvent } from "@repo/ui";

/** The days of a week from a Monday on. */
const days = ["2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"];

const lessons = [
  [0, "09:00", "09:45", "Voice, beginners", "Anaïs, room 1"],
  [0, "10:00", "11:30", "Choir, seniors", "Dev, hall"],
  [0, "17:00", "17:45", "Voice, Tara", "Anaïs, room 1"],
  [0, "17:15", "18:00", "Voice, Emil", "Ruth, room 2"],
  [1, "09:30", "10:30", "Breathing workshop", "Ruth, room 2"],
  [1, "18:30", "20:00", "Choir, adults", "Dev, hall"],
  [1, "18:30", "19:15", "Voice, Imani", "Anaïs, room 1"],
  [1, "19:00", "19:45", "Voice, Jun", "Ruth, room 2"],
  [2, "11:00", "12:00", "Parents and toddlers", "Ruth, hall"],
  [2, "16:00", "17:30", "Children's choir", "Dev, hall"],
  [3, "10:00", "10:45", "Voice, Tara", "Anaïs, room 1"],
  [3, "14:00", "16:00", "Dress rehearsal", "Everybody, hall"],
  [3, "19:00", "21:00", "New Year's concert", "Everybody, St Jude's"],
  [5, "10:00", "11:00", "Open house", "Ruth, hall"],
] as const;

const lessonEvents: CalendarEvent[] = lessons.map(([day, start, end, title, detail], at) => ({
  id: `lesson-${at}`,
  title,
  start: `${days[day]}T${start}`,
  end: `${days[day]}T${end}`,
  detail,
  tone: title.includes("concert") || title.includes("rehearsal") ? "waiting" : "neutral",
}));

type EnquiryColumn = "new" | "trial" | "offered" | "joined";

export interface Enquiry {
  readonly id: string;
  readonly name: string;
  readonly wants: string;
  readonly since: string;
}

export const schoolWeek: CalendarEvent[] = [
  ...lessonEvents,
  {
    id: "night",
    title: "Night of singing",
    start: "2027-01-01T20:00",
    end: "2027-01-02T01:30",
    detail: "Everybody, hall",
  },
];

export type Enquiries = { readonly [Column in EnquiryColumn]: readonly Enquiry[] };

export const enquiries = {
  new: [
    { id: "e1", name: "Tara Whitlock", wants: "Voice, beginner", since: "Today" },
    {
      id: "e2",
      name: "Jun Watanabe",
      wants: "Voice, returning after ten years",
      since: "Yesterday",
    },
    {
      id: "e3",
      name: "The Okafor family",
      wants: "Children's choir, two places",
      since: "Tuesday",
    },
  ],
  trial: [
    { id: "e4", name: "Emil Lindqvist", wants: "Trial on Monday, 17:15", since: "Monday" },
    { id: "e5", name: "Imani Clarke", wants: "Trial on Tuesday, 18:30", since: "Monday" },
  ],
  offered: [{ id: "e6", name: "Rosa Delgado", wants: "Choir, adults", since: "12 Dec" }],
  joined: [{ id: "e7", name: "Priya Nair", wants: "Voice, weekly", since: "9 Dec" }],
} satisfies Enquiries;
