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
  function identity(staffToken: string, major = options.runtimeMajor) {
    return {
      major,
      sdk: "modules-v2" as const,
      providerFingerprint: runtimeFingerprint({ ...providers, staffToken }),
    };
  }
  return {
    providers,
    identity,
    assemble() {
      return deploymentRuntime(options.runtimeSource, config, options.catalogue);
    },
    async verify(runtime: Runtime, staffToken: string, readSource: () => Promise<string>) {
      if ("fingerprint" in runtime) {
        // Before 1.0 the ledger hashed the deployed bundle and provider settings together.
        const { fingerprint, ...installed } = runtime;
        const previous = runtimeFingerprint({
          ...options,
          ...providers,
          runtimeSource: await readSource(),
        });
        if (fingerprint !== previous)
          throw new Error("Cannot verify the installed Runtime source and provider settings.");
        return { ...installed, ...identity(staffToken, 0), sdk: "legacy" as const };
      }
      if (runtime.providerFingerprint !== identity(staffToken).providerFingerprint)
        throw new Error("Restore the installed Runtime provider settings before continuing.");
      return runtime;
    },
  };
}
