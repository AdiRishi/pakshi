import { notFound } from "@tanstack/react-router";
import { field, query } from "pakshi";

import { days, halls } from "./festival";
import { site } from "./site";

export const openProgramme = query({
  input: {
    day: field.select({ options: days.map((day) => day.key), optional: true }),
    hall: field.select({ options: halls.map((hall) => hall.key), optional: true }),
    captions: field.select({ options: ["yes"], optional: true }),
  },
  run: ({ input }) => {
    const day = days.find((day) => day.key === input.day)?.label;
    const hall = halls.find((hall) => hall.key === input.hall)?.label;
    return site.data.screenings.all({
      where: {
        ...(day && { day }),
        ...(hall && { hall }),
        ...(input.captions && { captioned: true }),
      },
      orderBy: { starts: "asc", hall: "asc", title: "asc" },
      include: { film: true },
    });
  },
});

export const readScreening = query({
  input: { slug: field.text() },
  run: async ({ input }) => {
    const screening = await site.data.screenings.get(input, { include: { film: true } });
    if (!screening) return notFound();
    const showings = await site.data.screenings.all({
      where: { filmId: screening.filmId },
      orderBy: { day: "asc", starts: "asc" },
    });
    return { ...screening, others: showings.filter(({ id }) => id !== screening.id) };
  },
});
