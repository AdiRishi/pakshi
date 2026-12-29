import { expect, it } from "vitest";

import { buy, send } from "../src/actions";
import { listHomework } from "../src/homework";
import { openSchool, placeAfter } from "./school";

const { local, student } = await openSchool({ courses: true });

it("removes year-old homework and keeps newer recordings", async () => {
  const chitra = await student("chitra");
  await local.pay(placeAfter(await chitra.run(() => buy({ slug: "first-steps" }))));
  const upload = async (note: string) => {
    const singer = await student("chitra");
    const recording = new File(["la"], "la.mp3", { type: "audio/mpeg" });
    expect(await singer.run(() => send({ who: "Chitra", note, recording }))).toMatchObject({
      ok: true,
    });
  };
  await upload("Scales");
  const submissions = async () => (await student("chitra")).run(listHomework);
  await local.advance("364 days");
  expect(await submissions()).toMatchObject([{ note: "Scales" }]);
  await upload("New song");
  await local.advance("2 days");
  expect(await submissions()).toMatchObject([{ note: "New song" }]);
  // The clock stops on each day of the year, which takes a slow computer a minute.
}, 180_000);
