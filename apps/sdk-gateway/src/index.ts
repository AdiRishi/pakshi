import type { AuthApi } from "@repo/auth-contract/site";
import type { ContentApi } from "@repo/content-contract";
import { gatewayPropsSchema, readinessProof, type Target } from "@repo/domains";
import type { SiteApi } from "@repo/forms-contract";
import type { MediaApi } from "@repo/media-contract/site";
import type { ModuleBinding, ModuleRequest } from "@repo/protocol";
import type { RecordsApi } from "@repo/records/types";
import { WorkerEntrypoint } from "cloudflare:workers";

interface Bindings {
  ENVIRONMENT: Target["environment"];
  RUNTIMES: {
    get(
      name: string,
    ): SiteApi &
      AuthApi &
      ContentApi &
      MediaApi &
      RecordsApi &
      ModuleBinding & { ready(): Promise<string> };
  };
}

export default class Gateway
  extends WorkerEntrypoint<Bindings>
  implements SiteApi, AuthApi, ContentApi, MediaApi, RecordsApi, ModuleBinding
{
  #connection() {
    const props = gatewayPropsSchema.safeParse(this.ctx.props);
    if (!props.success || props.data.environment !== this.env.ENVIRONMENT) {
      throw new Error("Invalid Runtime identity");
    }
    const { runtime, nonce, runtimeAttempt } = props.data;
    return { runtime: this.env.RUNTIMES.get(runtime), nonce, runtimeAttempt };
  }

  override async fetch(request: Request) {
    if (request.method !== "GET" || new URL(request.url).pathname !== "/ready") {
      return new Response(null, { status: 404 });
    }
    const { runtime, nonce, runtimeAttempt } = this.#connection();
    return new Response(readinessProof(nonce, await runtime.ready(), runtimeAttempt), {
      headers: { "Cache-Control": "no-store" },
    });
  }

  authHandle(request: Request) {
    return this.#connection().runtime.authHandle(request);
  }

  invoke(request: ModuleRequest) {
    return this.#connection().runtime.invoke(request);
  }

  authUser(cookie?: string) {
    return this.#connection().runtime.authUser(cookie);
  }

  recordCreate(...args: Parameters<RecordsApi["recordCreate"]>) {
    return this.#connection().runtime.recordCreate(...args);
  }

  recordCreateIfAbsent(...args: Parameters<RecordsApi["recordCreateIfAbsent"]>) {
    return this.#connection().runtime.recordCreateIfAbsent(...args);
  }

  recordGet(...args: Parameters<RecordsApi["recordGet"]>) {
    return this.#connection().runtime.recordGet(...args);
  }

  recordUpdate(...args: Parameters<RecordsApi["recordUpdate"]>) {
    return this.#connection().runtime.recordUpdate(...args);
  }

  recordList(...args: Parameters<RecordsApi["recordList"]>) {
    return this.#connection().runtime.recordList(...args);
  }

  guest(...args: Parameters<SiteApi["guest"]>) {
    return this.#connection().runtime.guest(...args);
  }

  get(...args: Parameters<SiteApi["get"]>) {
    return this.#connection().runtime.get(...args);
  }

  upload(...args: Parameters<SiteApi["upload"]>) {
    return this.#connection().runtime.upload(...args);
  }

  submit(...args: Parameters<SiteApi["submit"]>) {
    return this.#connection().runtime.submit(...args);
  }

  contentList(...args: Parameters<ContentApi["contentList"]>) {
    return this.#connection().runtime.contentList(...args);
  }

  contentGet(...args: Parameters<ContentApi["contentGet"]>) {
    return this.#connection().runtime.contentGet(...args);
  }

  contentPreview(...args: Parameters<ContentApi["contentPreview"]>) {
    return this.#connection().runtime.contentPreview(...args);
  }

  mediaGetMany(...args: Parameters<MediaApi["mediaGetMany"]>) {
    return this.#connection().runtime.mediaGetMany(...args);
  }

  mediaRead(...args: Parameters<MediaApi["mediaRead"]>) {
    return this.#connection().runtime.mediaRead(...args);
  }
}
