import { Refused } from "@repo/cloud-contract";
import { commandVersion, commandVersionHeader } from "@repo/definition/hosting";
import { expect, it } from "vitest";

import { openTeamFor } from "../../src/people/people";
import { addProject } from "../../src/projects/projects";
import { invite, local } from "../cloud";

it("deploys only what was uploaded for the same project", async () => {
  const [olga, petr] = [await invite("olga"), await invite("petr")];
  const build = await olga.deploy("one");
  await expect(petr.want(build)).rejects.toThrow("has no build");
  // The command wouldn't send this, but its login works without the command.
  const outside = await petr.visitor.fetch("/api/projects/petr-site/deploy", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${petr.token}`,
      "Content-Type": "application/json",
      [commandVersionHeader]: String(commandVersion),
    },
    body: JSON.stringify({ build: `../../${olga.projectId}/builds/${build}` }),
  });
  expect(outside.status).toBe(409);
  expect(await petr.status()).toMatchObject({ working: null, refused: null });
});

it("gives a name once, in any team", async () => {
  const [paul, rita] = [await invite("paul"), await invite("rita")];
  const make = ({ visitor, accountId, teamId }: typeof paul, name: string) =>
    visitor.run(async () => addProject(await openTeamFor(accountId, teamId, "lead"), name, "asia"));
  await expect(make(rita, "paul-site")).rejects.toThrow("is taken");
  for (const name of [
    "admin",
    "postmaster",
    "hostmaster",
    "webmaster",
    "noreply",
    "no-reply",
    "support",
    "security",
    "billing",
  ])
    await expect(make(rita, name)).rejects.toThrow(Refused);
  await make(paul, "paul-two");
});

it("tells a command that is too old to update", async () => {
  const visitor = await local.visitor();
  const answer = await visitor.fetch("/api/me", { headers: { "Pakshi-Contract": "0" } });
  expect(await answer.json()).toEqual({ _tag: "CommandTooOld" });
});
