import type { Reporter, TestModule } from "vitest/node";

export default class OneCase implements Reporter {
  onTestRunEnd(modules: readonly TestModule[]) {
    const [file] = modules;
    if (!file || modules.length !== 1) {
      console.error(`Expected one test file, found ${modules.length}.`);
      process.exitCode = 1;
      return;
    }

    const tests = [...file.children.allTests()];
    const pattern = file.project.config.testNamePattern;
    const matches = tests.filter((test) => pattern?.test(test.fullName));
    if (matches.length !== 1) {
      console.error(`Expected one case in ${file.relativeModuleId}, found ${matches.length}.`);
      for (const test of tests) console.error(test.fullName);
      process.exitCode = 1;
    } else if (matches[0]?.result().state === "skipped") {
      console.error("The selected case was skipped.");
      process.exitCode = 1;
    }
  }
}
