// Brings the Effect source for agents, in `.repos/effect`, to the version that the workspace uses.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const root = `${import.meta.dirname}/../../..`;
const catalog = readFileSync(`${root}/pnpm-workspace.yaml`, "utf8");
const [, version] = /^ {2}effect: (\S+)$/mu.exec(catalog) ?? [];
const from = ["https://github.com/Effect-TS/effect.git", `effect@${version}`];

execFileSync("git", ["subtree", "pull", "--prefix=.repos/effect", ...from, "--squash"], {
  cwd: root,
  stdio: "inherit",
});
