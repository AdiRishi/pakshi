import { expect, it } from "vitest";

import { hostedSchool, refused } from "../hosted.ts";
import { openFolder } from "../run-command.ts";

const time = "2025-05-10T12:15:00+10:00";

it("explains the possible loss before confirming a timestamp rewind", async ({
  onTestFinished,
}) => {
  const { pakshi } = await hostedSchool(onTestFinished, "production", async () => refused());
  const result = await pakshi("rewind", time, "--json");
  expect(result.code).toBe(1);
  expect(JSON.parse(result.stdout)).toMatchObject({
    error: {
      code: "NotConfirmed",
      message: expect.stringContaining(`rewind ${time} --confirm school`),
    },
  });
  expect(result.stdout).toContain("2025-05-10T02:15:00.000Z");
  expect(result.stdout).toContain("minutes earlier");
  expect(result.stdout).toContain("discard all changes");
  expect(result.stdout).toMatch(/doesn't reverse payments.*messages.*shipments/u);
});

it("warns on stderr even when the host refuses a preconfirmed rewind", async ({
  onTestFinished,
}) => {
  const { pakshi } = await hostedSchool(onTestFinished, "production", async () => refused());
  const result = await pakshi("rewind", time, "--confirm", "school", "--json");
  expect(JSON.parse(result.stdout)).toMatchObject({ error: { code: "Refused" } });
  expect(result.stderr).toContain("2025-05-10T02:15:00.000Z");
  expect(result.stderr).toMatch(/doesn't reverse payments.*messages.*shipments/u);
});

it("distinguishes an exact bookmark when confirming an undo", async ({ onTestFinished }) => {
  const { pakshi, write } = await openFolder(onTestFinished);
  await write("package.json", JSON.stringify({ dependencies: { pakshi: "1.0.0" } }));
  await write("pakshi.json", JSON.stringify({ account: "0".repeat(32), name: "shop" }));
  const result = await pakshi("rewind", time, "--bookmark", "123");
  expect(result.code).toBe(1);
  expect(result.stderr).toContain("--bookmark 123 --confirm shop");
  expect(result.stderr).toContain("2025-05-10T02:15:00.000Z");
  expect(result.stderr).not.toContain("minutes earlier");
  expect(result.stderr).toMatch(/doesn't reverse payments.*messages.*shipments/u);
});
