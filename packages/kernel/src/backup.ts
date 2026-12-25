import type { Module } from "@repo/module/runtime";

export const allBackupRules = <Services>(modules: readonly Module<Services>[]) => {
  const rules = modules.flatMap(({ backup }) => backup ?? []);
  return {
    without: rules.flatMap(({ without = [] }) => without),
    files: rules.flatMap(({ files }) => files ?? []),
    afterwards: rules.flatMap(({ afterwards = [] }) => afterwards),
    withoutKey: rules.flatMap(({ withoutKey = [] }) => withoutKey),
  };
};
