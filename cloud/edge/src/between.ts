import { fromPakshi } from "@repo/definition/hosting";
import { WorkerEntrypoint } from "cloudflare:workers";

import type { Bindings } from "./bindings.ts";
import { isPreviewName, type ProjectProps } from "./names.ts";
import { runtimeOf, siteOf } from "./project-workers.ts";

// A Worker in a dispatch namespace can't be bound to another one there, so the two Workers of a
// project reach each other through these.

export class ToRuntime extends WorkerEntrypoint<Bindings, ProjectProps & { release: number }> {
  override fetch(request: Request) {
    const { project, release } = this.ctx.props;
    return runtimeOf(this.env, project, { door: "site", release }).fetch(request);
  }
}

export class ToSite extends WorkerEntrypoint<Bindings, ProjectProps> {
  override async fetch(request: Request) {
    const { project } = this.ctx.props;
    const site = await siteOf(this.env, isPreviewName(project) ? "PREVIEWS" : "SITES", project, {
      props: fromPakshi,
    });
    return site.fetch(request);
  }
}

export class ToCandidate extends WorkerEntrypoint<Bindings, ProjectProps> {
  override async fetch(request: Request) {
    const site = await siteOf(this.env, "SITE_CANDIDATES", this.ctx.props.project, {
      props: fromPakshi,
    });
    return site.fetch(request);
  }
}
