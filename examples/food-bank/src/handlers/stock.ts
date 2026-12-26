import { field } from "pakshi";

import { showUseBy } from "../calendar";
import { findShortages, findUseSoon, readStock } from "../server/stock";
import { site } from "../site";

site.studio.button("lots", "write-off", {
  label: "Thrown away",
  needs: "lots.edit",
  when: { left: { gt: 0 } },
  confirm: "What is left of it no longer counts as stock.",
  async run({ record }) {
    await site.system.data.lots.update(record.id, { left: 0 });
    return `${record.left} taken out of the stock.`;
  },
});

site.studio.report("shelves", {
  label: "What is on the shelves",
  needs: "lots.read",
  help: "Food past its date isn't counted.",
  columns: {
    shelf: field.text(),
    food: field.text(),
    here: field.number({ label: "We have" }),
    wanted: field.number({ label: "We want" }),
    missing: field.number(),
    oldest: field.date({ label: "Use the oldest by", optional: true }),
  },
  async rows() {
    const foods = await readStock();
    return foods.map(({ shelf, name, here, wanted, lots }) => ({
      shelf,
      food: name,
      here,
      wanted,
      missing: Math.max(wanted - here, 0),
      oldest: lots[0]?.useBy ?? null,
    }));
  },
});

site.studio.report("use-soon", {
  label: "Use within ten days",
  needs: "lots.read",
  help: "Also what is past its date. Press Thrown away on it under Stock.",
  columns: {
    useBy: field.date({ label: "Use by" }),
    food: field.text(),
    shelf: field.text(),
    left: field.number(),
  },
  rows: findUseSoon,
});

site.job("monday-email", {
  cron: "0 7 * * 1",
  async run() {
    const [short, soon] = await Promise.all([findShortages(), findUseSoon()]);
    const today = site.today();
    const late = soon.filter(({ useBy }) => useBy < today);
    const lines = (title: string, rows: string[]) =>
      [title, ...(rows.length ? rows : ["Nothing."])].join("\n");
    const showLot = ({ useBy, left, food, shelf }: (typeof soon)[number]) =>
      `${showUseBy(useBy)}: ${left} x ${food}, shelf ${shelf}`;

    await site.system.email.send({
      to: "staff",
      subject: `This week: ${short.length} short, ${soon.length - late.length} to use soon`,
      text: [
        lines(
          "We have too little of:",
          short.map(({ name, here, wanted }) => `${name}: ${here} of ${wanted}`),
        ),
        lines("Use within ten days:", soon.filter(({ useBy }) => useBy >= today).map(showLot)),
        ...(late.length ? [lines("Past its date, take it off the shelf:", late.map(showLot))] : []),
      ].join("\n\n"),
      once: `monday:${today}`,
    });
  },
});
