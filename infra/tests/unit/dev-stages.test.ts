import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, expect, it } from "@effect/vitest";

import { checkoutStage } from "../../src/dev-stages.ts";

const root = mkdtempSync(join(tmpdir(), "pakshi-stages-"));
afterAll(() => rmSync(root, { recursive: true }));

it("gives each worktree its own stage, also from the infra workspace", () => {
  const main = join(root, "main");
  const linked = join(root, "a", "fix-login");
  const other = join(root, "b", "fix-login");
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...args], {
      cwd: root,
      stdio: "ignore",
    });
  git("init", main);
  git("-C", main, "commit", "--allow-empty", "--message", "start");
  for (const path of [linked, other]) git("-C", main, "worktree", "add", "--detach", path);
  mkdirSync(join(linked, "infra"));
  expect(checkoutStage(main)).toBe("dev");
  expect(checkoutStage(join(linked, "infra"))).toBe(checkoutStage(linked));
  expect(new Set([main, linked, other].map(checkoutStage)).size).toBe(3);
});
