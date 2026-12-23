import { gatewayPropsSchema, readinessProof, type Target } from "@repo/domains";
import type { SiteApi } from "@repo/forms-contract";
import { WorkerEntrypoint } from "cloudflare:workers";

interface Bindings {
  ENVIRONMENT: Target["environment"];
  RUNTIMES: {
    get(name: string): SiteApi & { ready(): Promise<string> };
  };
}

export default class Gateway extends WorkerEntrypoint<Bindings> implements SiteApi {
  #connection() {
    const props = gatewayPropsSchema.safeParse(this.ctx.props);
    if (!props.success || props.data.environment !== this.env.ENVIRONMENT) {
      throw new Error("Invalid Runtime identity");
    }
    return { runtime: this.env.RUNTIMES.get(props.data.runtime), nonce: props.data.nonce };
  }

  override async fetch(request: Request) {
    if (request.method !== "GET" || new URL(request.url).pathname !== "/ready") {
      return new Response(null, { status: 404 });
    }
    const { runtime, nonce } = this.#connection();
    return new Response(readinessProof(nonce, await runtime.ready()), {
      headers: { "Cache-Control": "no-store" },
    });
  }

  guest(...args: Parameters<SiteApi["guest"]>) {
    return this.#connection().runtime.guest(...args);
  }

  get(...args: Parameters<SiteApi["get"]>) {
    return this.#connection().runtime.get(...args);
  }

  submit(...args: Parameters<SiteApi["submit"]>) {
    return this.#connection().runtime.submit(...args);
  }
}
