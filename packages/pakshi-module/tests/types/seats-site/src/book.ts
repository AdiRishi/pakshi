import { notFound, redirect } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { refused } from "pakshi";
import { z } from "zod";

import { site } from "./site";

export const bookSeat = createServerFn({ method: "POST" })
  .validator(
    z.object({
      slug: z.string(),
      row: z.number().int().positive(),
      place: z.number().int().positive(),
    }),
  )
  .handler(async ({ data: { slug, row, place } }) => {
    const show = await site.data.shows.get({ slug });
    if (!show) throw notFound();
    const title = `${show.title}, row ${row}, seat ${place}`;
    try {
      const { url } = await site.extensions.seats.buy({
        event: show.id,
        row,
        place,
        title,
        amount: show.price,
        returnTo: `/shows/${slug}`,
      });
      throw redirect({ href: url });
    } catch (error) {
      if (refused(error, "duplicate")) return "Someone else has that seat.";
      throw error;
    }
  });
