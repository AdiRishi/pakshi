import { deployersFolder } from "@repo/definition/hosting";
import { WorkerEntrypoint } from "cloudflare:workers";

import type { Bindings } from "./bindings.ts";
import type { ProjectProps } from "./names.ts";

/**
 * Where a project's Runtime looks for the file of a key. Only Pakshi Cloud can write there. An admin
 * of the project can write into its own bucket, with a restore.
 */
export class Deployers extends WorkerEntrypoint<
  Bindings,
  ProjectProps & {
    /** The project's folder in the bucket. */
    readonly folder: string;
  }
> {
  /** Says only whether it is there, and only for keys. */
  async head(file: string) {
    if (!file.startsWith(deployersFolder)) return null;
    return (await this.env.BUILDS.head(this.ctx.props.folder + file)) && {};
  }
}
