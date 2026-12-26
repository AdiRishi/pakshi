import { action, field, go } from "pakshi";

import { site } from "./site";

export const bookSeat = action({
  input: {
    slug: field.text(),
    row: field.number({ min: 1 }),
    place: field.number({ min: 1 }),
  },
  refusals: { duplicate: "Someone else has that seat." },
  run: async ({ input: { slug, row, place }, refuse }) => {
    const show = await site.data.shows.get({ slug });
    if (!show) return refuse("not_found");
    const { url } = await site.extensions.seats.buy({
      event: show.id,
      row,
      place,
      title: `${show.title}, row ${row}, seat ${place}`,
      amount: show.price,
      returnTo: `/shows/${slug}`,
    });
    return go(url);
  },
});
