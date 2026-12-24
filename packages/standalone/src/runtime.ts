import { checkProviders, runtimeFingerprint } from "@repo/publish-worker";
import type { ReleaseBuild } from "@repo/release-format";
import { deploymentRuntime } from "@repo/runtime-assembly";

import type { Runtime, Target } from "./ledger.ts";

export type RuntimeOptions = Target &
  Omit<Parameters<typeof checkProviders>[0], "config"> & {
    runtimeSource: string;
    runtimeMajor: number;
    catalogue?: string | undefined;
  };

export function runtimeSettings(options: RuntimeOptions, config: ReleaseBuild["config"]) {
  const providers = checkProviders({ ...options, config });
  function identity(staffToken: string) {
    return {
      major: options.runtimeMajor,
      sdk: "modules-v2" as const,
      providerFingerprint: runtimeFingerprint({ ...providers, staffToken }),
    };
  }
  return {
    providers,
    identity,
    assemble() {
      return deploymentRuntime(options.runtimeSource, config, providers, {
        catalogue: options.catalogue,
      });
    },
    verify(runtime: Runtime, staffToken: string) {
      if (runtime.providerFingerprint !== identity(staffToken).providerFingerprint)
        throw new Error("Restore the installed Runtime provider settings before continuing.");
      return runtime;
    },
  };
}
