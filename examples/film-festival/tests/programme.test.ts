import { startTestSite } from "pakshi/testing";
import { afterAll, beforeAll, expect, it } from "vitest";

import { site } from "../src/site";
import { layOutDay } from "../src/timeline";

const local = await startTestSite(site);
const visitor = await local.visitor();
afterAll(() => local.stop());

const selection = "/?day=saturday&hall=old-mill&captions=yes";
const saturdayRepeat = "/screenings/cloud-steps-saturday-old-mill";
const fridayRepeat = "/screenings/cloud-steps-friday-fell-hall";
let repeatId: string;

beforeAll(async () => {
  const film = await local.publish("films", {
    title: "Cloud Steps",
    director: "Mira Penn",
    minutes: 52,
    synopsis: "A climber returns to a ledge above the quarry.",
  });
  const otherFilm = await local.publish("films", {
    title: "Above the Tarn",
    director: "Noor Wynn",
    minutes: 31,
    synopsis: "A photographer spends a winter beside the water.",
  });

  const repeat = await local.publish("screenings", {
    title: "Cloud Steps (Saturday, Old Mill)",
    slug: "cloud-steps-saturday-old-mill",
    filmId: film.id,
    day: "Saturday",
    starts: "10:15",
    hall: "Old Mill",
    captioned: true,
  });
  repeatId = repeat.id;

  await local.publish("screenings", {
    title: "Cloud Steps (Friday, Fell Hall)",
    slug: "cloud-steps-friday-fell-hall",
    filmId: film.id,
    day: "Friday",
    starts: "10:15",
    hall: "Fell Hall",
    captioned: true,
  });

  await local.publish("screenings", {
    title: "Above the Tarn (Friday, Old Mill)",
    filmId: otherFilm.id,
    day: "Friday",
    starts: "10:30",
    hall: "Old Mill",
    captioned: true,
  });
  await local.publish("screenings", {
    title: "Above the Tarn (Saturday, Fell Hall)",
    filmId: otherFilm.id,
    day: "Saturday",
    starts: "11:30",
    hall: "Fell Hall",
    captioned: true,
  });
  await local.publish("screenings", {
    title: "Above the Tarn (Saturday, Old Mill)",
    filmId: otherFilm.id,
    day: "Saturday",
    starts: "12:30",
    hall: "Old Mill",
    captioned: false,
  });
}, 30_000);

async function pageAt(path: string) {
  const page = await visitor.fetch(path);
  expect(page.status).toBe(200);
  return (await page.text()).replace(/<script\b[^>]*>[\s\S]*?<\/script>|<!--[\s\S]*?-->/g, "");
}

it("renders only the selected day, hall and captioned screenings in the initial HTML", async () => {
  const page = await pageAt(selection);
  expect(page).toContain("1 screening");
  expect(page).toContain("Saturday 19 June, Old Mill, open captions only");
  expect(page).toContain(`${saturdayRepeat}"`);
  expect(page).not.toContain(fridayRepeat);
  expect(page).not.toContain("Above the Tarn");
});

it("keeps a cancelled showing in the selection and at its original URL", async () => {
  await local.publish(
    "screenings",
    {
      status: "Cancelled",
      cancellationNote: "The screening copy is damaged.",
    },
    { id: repeatId },
  );

  const programme = await pageAt(selection);
  expect(programme).toContain(`${saturdayRepeat}"`);
  expect(programme).toMatch(/<strong\b[^>]*>Cancelled<\/strong>/);
  expect(programme).toContain("The screening copy is damaged.");

  const screening = await pageAt(saturdayRepeat);
  expect(screening).toMatch(/<strong\b[^>]*>Cancelled<\/strong>/);
  expect(screening).toContain("10:15");
  expect(screening).toContain("A climber returns to a ledge above the quarry.");
  expect(await pageAt(fridayRepeat)).not.toContain("The screening copy is damaged.");
});

it("links to the film's other showings", async () => {
  expect(await pageAt(saturdayRepeat)).toContain(`${fridayRepeat}"`);
});

it("keeps a cancelled showing visible when its replacement takes the same hall and time", () => {
  const film = { minutes: 45 };
  const { slots } = layOutDay([
    { hall: "Old Mill", starts: "16:30", film },
    { hall: "Old Mill", starts: "16:30", film },
    { hall: "Old Mill", starts: "19:00", film },
  ]);
  expect(slots.map(({ row, end }) => [row, end])).toEqual([
    [3, 4],
    [4, 13],
    [13, 16],
  ]);
});

it("returns a useful empty selection and a 404 for an unknown screening", async () => {
  expect(await pageAt("/?day=sunday&hall=old-mill")).toContain("No screenings match these filters");
  expect((await visitor.fetch("/screenings/unknown")).status).toBe(404);
});
