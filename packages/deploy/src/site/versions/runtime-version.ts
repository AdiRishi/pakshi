import { backupClass, fromPakshi, ownBindings, type Place } from "@repo/definition/hosting";
import type * as Redacted from "effect/Redacted";

import { fingerprint } from "../../build/fingerprint.ts";
import {
  type RuntimeBuild,
  runtimeCompatibility,
  runtimeModules,
  runtimeScript,
} from "../../build/runtime-build.ts";
import type { Asset } from "../../cloudflare/assets.ts";
import { widgetBindings, type Widget } from "../../cloudflare/turnstile.ts";
import type { Module, NewBinding, NewVersion, Version } from "../../cloudflare/workers.ts";
import type { Names } from "../finding/names.ts";
import { writeAssetsRecord } from "./assets-record.ts";
import { accountBinding, runtimeBindings, siteObjectClass } from "./bindings.ts";
import { secretNames } from "./copy-version.ts";
import { type Label, writeLabel } from "./label.ts";

export const readText = ({ bindings = [] }: Version, name: string) =>
  bindings.find((binding) => binding.name === name)?.text;

/** Changes with the code, and with what it is bound to. */
export const runtimeFingerprint = (build: RuntimeBuild, visitsWorker?: string | null) =>
  fingerprint([build.version, build.fingerprint, ...ownBindings, visitsWorker ?? ""]);

/** A new version of the Runtime Worker, with the settings of the live one. */
export function runtimeVersion(
  names: Names,
  build: RuntimeBuild,
  {
    account,
    live,
    widget,
    kept,
    place,
    searchIndex,
    address,
    studioAddress,
    visitsWorker,
    label,
    studio,
  }: {
    readonly account: string;
    readonly live: Version;
    readonly widget: Widget | null;
    /**
     * The modules of the versions that stay in the script, in their order: the one that visitors
     * get now, or all that the script has if nobody could say which one that is.
     */
    readonly kept: readonly Module[];
    readonly place: Place | null;
    /** The index of the search, if the site has one. */
    readonly searchIndex: string | null;
    readonly address: string;
    readonly studioAddress: string;
    readonly visitsWorker: string | null;
    readonly label: Label;
    /** What `uploadAssets` gave for its files. */
    readonly studio: { readonly proof: Redacted.Redacted; readonly kept: readonly Asset[] };
  },
): NewVersion {
  const inherit = (name: string) =>
    ({ type: "inherit", name, version_id: live.id }) satisfies NewBinding;
  const script = runtimeScript(
    kept,
    build.version,
    runtimeModules(build.version, build.code, build.added),
  );
  return {
    main: script.main,
    modules: [...script.modules, writeAssetsRecord(build.studio, studio.kept)],
    compatibility: runtimeCompatibility,
    objects: [siteObjectClass],
    bindings: [
      ...runtimeBindings({
        place,
        bucket: names.bucket,
        searchIndex,
        address,
        studioAddress,
        visits: visitsWorker
          ? {
              service: visitsWorker,
              site: readText(live, "VISITS_SITE") ?? `own-${live.id}`,
            }
          : null,
        JOBS_A_MINUTE: null,
        BACKUPS: { type: "workflow", workflow_name: names.backups, class_name: backupClass },
        EMAIL: { type: "send_email" },
        SITE: { type: "service", service: names.site, props: fromPakshi },
        CANDIDATE: null,
        DEPLOYERS: null,
        HOURS_HEARD_A_DAY: null,
        CODES_A_DAY: null,
        VERSION: { type: "version_metadata" },
        [accountBinding]: { type: "plain_text", text: account },
      }),
      ...(widget ? widgetBindings(widget) : []),
      ...secretNames(live)
        .filter((name) => name !== "PAKSHI_WIDGET_SECRET")
        .map(inherit),
    ],
    assets: { proof: studio.proof, workerFirst: true },
    tag: writeLabel(label),
  };
}
