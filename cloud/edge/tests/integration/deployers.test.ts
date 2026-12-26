import { newDeployerKey } from "@repo/definition/hosting";
import { env, exports } from "cloudflare:workers";
import { expect, it } from "vitest";

it("tells a project's Runtime about the keys of this project, and about nothing else", async () => {
  const { file } = await newDeployerKey(Date.now());
  await env.BUILDS.put(`projects/walks/${file}`, "");
  await env.BUILDS.put("projects/walks/builds/one.json", "{}");
  const deployersOf = (project: string) =>
    exports.Deployers({ props: { project, folder: `projects/${project}/` } });
  expect(await deployersOf("walks").head(file)).not.toBeNull();
  expect(await deployersOf("songs").head(file)).toBeNull();
  expect(await deployersOf("walks").head("builds/one.json")).toBeNull();
  expect(await deployersOf("walks").head(`${file}/../../builds/one.json`)).toBeNull();
});
