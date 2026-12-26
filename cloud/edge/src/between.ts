import { fromPakshi } from "@repo/definition/hosting";
import { WorkerEntrypoint } from "cloudflare:workers";

import type { Bindings } from "./bindings.ts";
import type { ProjectProps } from "./names.ts";
import { runtimeOf, siteOf } from "./project-workers.ts";

// A Worker in a dispatch namespace can't be bound to another one there, so the two Workers of a
// project reach each other through these.

export class ToRuntime extends WorkerEntrypoint<Bindings, ProjectProps & { release: number }> {
  override fetch(request: Request) {
    const { project, release } = this.ctx.props;
    return runtimeOf(this.env.RUNTIMES, project, { door: "site", release }).fetch(request);
  }
}

/** For a build that visitors don't get. The Runtime only lets it look. */
export class PreviewToRuntime extends WorkerEntrypoint<
  Bindings,
  ProjectProps & { release: number }
> {
  override fetch(request: Request) {
    const { project, release } = this.ctx.props;
    return runtimeOf(this.env.RUNTIMES, project, { door: "preview", release }).fetch(request);
  }
}

export class ToSite extends WorkerEntrypoint<Bindings, ProjectProps> {
  override fetch(request: Request) {
    return siteOf(this.env.SITES, this.ctx.props.project, fromPakshi).fetch(request);
  }
}

export class ToCandidate extends WorkerEntrypoint<Bindings, ProjectProps> {
  override fetch(request: Request) {
    return siteOf(this.env.SITE_CANDIDATES, this.ctx.props.project, fromPakshi).fetch(request);
  }
}
