import { deploymentSchema, type Deployment } from "@repo/cloud-contract";
import { DurableObject } from "cloudflare:workers";
import { z } from "zod";

interface Bindings {
  PROJECTS: DurableObjectNamespace<ProjectReleases>;
  CLOUDFLARE_API_TOKEN: string;
  OPERATOR_TOKEN: string;
  PROJECT_KEY: string;
  /** The names of what the projects share, for the service in the container. */
  INSTALLATION: object;
}

const stateSchema = z.object({
  busy: z.boolean(),
  deployment: deploymentSchema.nullable(),
  deletion: z.enum(["running", "done", "failed"]).nullable(),
});

/** Saved before anything is deleted. The alarm repeats the deletion until nothing is left. */
interface Deletion {
  readonly by: string;
  readonly controlUrl: string;
  readonly failures: number;
  /** Null while it waits for the next try. */
  readonly startedAt: number | null;
}

/** A release takes about a minute. One that takes this long will never finish. */
const longest = 30 * 60_000;

/** Runs a project's container and remembers how its last deployment went. */
export class ProjectReleases extends DurableObject<Bindings> {
  private get container() {
    const { container } = this.ctx;
    if (!container) throw new Error("This Durable Object has no container.");
    return container;
  }

  private get service() {
    return this.container.getTcpPort(8080);
  }

  private async saved() {
    return (await this.ctx.storage.get<Deployment>("deployment")) ?? null;
  }

  private async state() {
    // A container that hangs still accepts the connection.
    const signal = AbortSignal.timeout(5000);
    const response = await this.service.fetch("http://container/", { signal });
    return stateSchema.parse(await response.json());
  }

  /** Starts the container if it sleeps, and waits until the service in it answers. Returns whether it does. */
  private async start(controlUrl: string) {
    const { container, ctx, env } = this;
    const image = container.images.ReleaseService;
    if (!image) throw new Error("The container has no image.");
    const deadline = Date.now() + 60_000;
    while (Date.now() < deadline) {
      if (!container.running) {
        container.start({
          image,
          instance: "standard-1",
          enableInternet: true,
          env: {
            PROJECT: ctx.id.name ?? "",
            CONTROL_URL: controlUrl,
            CLOUDFLARE_API_TOKEN: env.CLOUDFLARE_API_TOKEN,
            OPERATOR_TOKEN: env.OPERATOR_TOKEN,
            PROJECT_KEY: env.PROJECT_KEY,
            INSTALLATION: JSON.stringify(env.INSTALLATION),
          },
        });
        container.monitor().catch(console.error);
      }
      const state = await this.state().catch(() => null);
      if (state) {
        await container.setInactivityTimeout(60_000);
        return true;
      }
      await scheduler.wait(200);
    }
    return false;
  }

  override async fetch(request: Request) {
    const { origin, pathname, search } = new URL(request.url);
    const [, project, ...path] = pathname.split("/");
    const deletion = await this.ctx.storage.get<Deletion>("deletion");
    if (path[0] === "deletion") {
      const { by } = await request.json<{ by: string }>();
      const answer = await this.erase(
        deletion ?? { by, controlUrl: origin, failures: 0, startedAt: null },
        by === "operator",
      );
      return (
        answer ??
        new Response("The release service did not start. The deletion goes on by itself.", {
          status: 409,
        })
      );
    }
    if (deletion && path.length)
      return new Response(`${project} is being deleted.`, { status: 409 });
    // Before the container starts again, this also notes that it stopped during a deployment.
    const deployment = await this.follow();
    if (!path.length) return Response.json(deployment);
    if (!(await this.start(origin)))
      return new Response("The release service did not start. Run the command again.", {
        status: 409,
      });
    await this.ctx.storage.setAlarm(Date.now() + 5000);
    const { method, body } = request;
    return this.service.fetch(`http://container/${path.join("/")}${search}`, { method, body });
  }

  /** Keeps the record up to date, also if nobody is connected to the deployment any more. */
  private async follow() {
    const saved = await this.saved();
    if (!this.container.running) {
      if (!saved || saved.endedAt !== null) return saved;
      return this.end(saved, "The release service stopped during the deployment. Run it again.");
    }
    // A service that is shutting down finishes its release and answers nobody.
    const state = await this.state().catch(() => null);
    const deployment = state?.deployment ?? saved;
    if (deployment) await this.ctx.storage.put("deployment", deployment);
    if (deployment?.endedAt === null && Date.now() - deployment.startedAt > longest) {
      await this.container.destroy();
      return this.end(deployment, "The deployment took too long and was stopped. Run it again.");
    }
    if (state ? state.busy : deployment?.endedAt === null)
      await this.ctx.storage.setAlarm(Date.now() + 5000);
    return deployment;
  }

  private async end(deployment: Deployment, error: string) {
    const ended = { ...deployment, endedAt: Date.now(), error };
    await this.ctx.storage.put("deployment", ended);
    return ended;
  }

  /** Starts to delete the project, or follows the deletion that runs. An operator sees each error. */
  private async erase(deletion: Deletion, operator: boolean) {
    const running = this.container.running ? deletion.startedAt : null;
    const startedAt = running ?? Date.now();
    await this.ctx.storage.put("deletion", { ...deletion, startedAt } satisfies Deletion);
    await this.ctx.storage.setAlarm(Date.now() + 5000);
    if (!(await this.start(deletion.controlUrl))) return null;
    return this.service.fetch("http://container/deletion", {
      method: "POST",
      body: JSON.stringify({ by: deletion.by, operator }),
    });
  }

  /** Looks after a deletion until it's done, whoever has gone away or stopped. */
  private async continueDeletion(deletion: Deletion) {
    const { container, ctx } = this;
    // If this throws, the next alarm is already set.
    await ctx.storage.setAlarm(Date.now() + 60_000);
    const state = container.running ? await this.state().catch(() => null) : null;
    // The service can also be running without knowing of the deletion, if the request got lost.
    if (deletion.startedAt === null || state?.deletion === null) {
      const answer = await this.erase(deletion, false);
      await answer?.body?.cancel();
      return;
    }
    if (state?.deletion === "done") {
      await container.destroy();
      await ctx.storage.deleteAll();
      return;
    }
    const late = Date.now() - deletion.startedAt > longest;
    if (container.running && !late && state?.deletion !== "failed") {
      await ctx.storage.setAlarm(Date.now() + 5000);
      return;
    }
    if (container.running) await container.destroy();
    const failures = deletion.failures + 1;
    await ctx.storage.put("deletion", {
      ...deletion,
      failures,
      startedAt: null,
    } satisfies Deletion);
    await ctx.storage.setAlarm(Date.now() + Math.min(2 ** (failures - 1), 60) * 60_000);
  }

  override async alarm() {
    const deletion = await this.ctx.storage.get<Deletion>("deletion");
    await (deletion ? this.continueDeletion(deletion) : this.follow());
  }
}

export default {
  /** Only the control Worker can call this. It names the project in the path. */
  fetch(request, env) {
    const [, project = ""] = new URL(request.url).pathname.split("/");
    return env.PROJECTS.getByName(project).fetch(request);
  },
} satisfies ExportedHandler<Bindings>;
