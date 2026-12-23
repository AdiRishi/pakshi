import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, expect, it } from "@effect/vitest";

import { checkoutStage, worktreeStage } from "../../src/dev-stages.ts";

const root = mkdtempSync(join(tmpdir(), "pakshi-stages-"));
afterAll(() => rmSync(root, { recursive: true }));

it("keeps worktrees with the same folder name on separate stages", () => {
  const first = worktreeStage(join(root, "a", "fix-login"));
  const second = worktreeStage(join(root, "b", "fix-login"));
  expect(first).not.toBe(second);
  expect(worktreeStage(join(root, "a", "fix-login"))).toBe(first);
});

it("gives a worktree without ASCII letters a valid local stage", () => {
  expect(worktreeStage(join(root, "修正"))).toMatch(/^dev-[a-z0-9]+$/u);
});

it("uses the worktree root even when launched in the infra workspace", () => {
  const main = join(root, "main");
  const linked = join(root, "linked");
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...args], {
      cwd: root,
      stdio: "ignore",
    });
  git("init", main);
  git("-C", main, "commit", "--allow-empty", "--message", "start");
  git("-C", main, "worktree", "add", "--detach", linked);
  mkdirSync(join(linked, "infra"));
  expect(checkoutStage(main)).toBe("dev");
  expect(checkoutStage(join(linked, "infra"))).toBe(checkoutStage(linked));
  expect(checkoutStage(linked)).not.toBe("dev");
});
