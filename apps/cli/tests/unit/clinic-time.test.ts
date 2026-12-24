import assert from "node:assert/strict";
import { mkdtempDisposable, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

import { bookingsGuide } from "../../src/guides.ts";

interface ClinicTime {
  readonly momentAt: (day: string, time: string) => Date;
  readonly startOfDay: (day: string) => Date;
}

await test("the time helper that authors copy is right on the days the clocks change", async () => {
  const zone = "Europe/London";
  const code = /src\/clinic-time\.ts\n(.*?)\n\n/su.exec(bookingsGuide)?.[1] ?? "";
  assert(code.includes(zone));
  await using directory = await mkdtempDisposable(join(tmpdir(), "pakshi-clinic-"));
  for (const [place, day, time, moment] of [
    ["America/Havana", "2027-03-14", undefined, "2027-03-14T05:00:00.000Z"],
    ["America/Santiago", "2026-09-06", undefined, "2026-09-06T04:00:00.000Z"],
    ["Atlantic/Azores", "2027-03-28", undefined, "2027-03-28T01:00:00.000Z"],
    ["Pacific/Auckland", "2026-09-27", "09:00", "2026-09-26T20:00:00.000Z"],
    ["Pacific/Auckland", "2027-04-04", "09:00", "2027-04-03T21:00:00.000Z"],
    ["Europe/London", "2027-07-01", "09:00", "2027-07-01T08:00:00.000Z"],
  ] as const) {
    const file = join(directory.path, `${place.replace("/", "-")}.ts`);
    await writeFile(file, code.replace(zone, place));
    const { momentAt, startOfDay }: ClinicTime = await import(pathToFileURL(file).href);
    const found = time ? momentAt(day, time) : startOfDay(day);
    assert.equal(found.toISOString(), moment, `${place} ${day}`);
  }
});
