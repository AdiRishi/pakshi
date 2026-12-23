import type { AuthApi } from "@repo/auth-contract/site";
import type { ContentApi } from "@repo/content-contract";
import { gatewayPropsSchema, readinessProof, type Target } from "@repo/domains";
import type { SiteApi } from "@repo/forms-contract";
import type { MediaApi } from "@repo/media-contract/site";
import type { Shop, ShopBinding, Visitor } from "@repo/payments-contract/api";
import type { ModuleBinding, ModuleRequest } from "@repo/protocol";
import type { RecordsApi } from "@repo/records/types";
import { dispatchSite } from "@repo/site-callbacks/dispatch";
import type { InvokeDiscount } from "@repo/site-callbacks/types";
import { WorkerEntrypoint } from "cloudflare:workers";

type Collections = ContentApi & RecordsApi;

interface Bindings {
  ENVIRONMENT: Target["environment"];
  SITES: {
    get(...args: Parameters<DispatchNamespace["get"]>): { discount: InvokeDiscount };
  };
  RUNTIMES: {
    get(name: string): SiteApi &
      AuthApi &
      ContentApi &
      MediaApi &
      RecordsApi &
      ModuleBinding & {
        shop<K extends keyof Shop>(
          operation: K,
          input: Shop[K]["input"],
          visitor: Visitor,
          schema?: string,
          discount?: InvokeDiscount,
        ): Promise<Shop[K]["result"]>;
        ready(schema?: string): Promise<string>;
        collection<K extends keyof Collections>(
          schema: string,
          method: K,
          args: Parameters<Collections[K]>,
        ): Promise<Awaited<ReturnType<Collections[K]>>>;
      };
  };
}

export default class Gateway
  extends WorkerEntrypoint<Bindings>
  implements SiteApi, AuthApi, ContentApi, MediaApi, RecordsApi, ModuleBinding, ShopBinding<Shop>
{
  #connection() {
    const props = gatewayPropsSchema.safeParse(this.ctx.props);
    if (!props.success || props.data.environment !== this.env.ENVIRONMENT) {
      throw new Error("Invalid Runtime identity");
    }
    const { runtime, nonce, runtimeAttempt, schema, discountSite } = props.data;
    const invokeDiscount: InvokeDiscount | undefined = discountSite
      ? (input) => dispatchSite(this.env.SITES, discountSite).discount(input)
      : undefined;
    return {
      runtime: this.env.RUNTIMES.get(runtime),
      nonce,
      runtimeAttempt,
      schema,
      discountSite,
      invokeDiscount,
    };
  }

  override async fetch(request: Request) {
    if (request.method !== "GET" || new URL(request.url).pathname !== "/ready") {
      return new Response(null, { status: 404 });
    }
    const { runtime, nonce, runtimeAttempt, schema, discountSite } = this.#connection();
    return new Response(
      readinessProof(nonce, await runtime.ready(schema), runtimeAttempt, schema, discountSite),
      {
        headers: { "Cache-Control": "no-store" },
      },
    );
  }

  authHandle(request: Request) {
    return this.#connection().runtime.authHandle(request);
  }

  shop<K extends keyof Shop>(operation: K, input: Shop[K]["input"], visitor: Visitor) {
    const { runtime, schema, invokeDiscount } = this.#connection();
    return operation === "prepare"
      ? runtime.shop(operation, input, visitor, schema, invokeDiscount)
      : runtime.shop(operation, input, visitor);
  }

  invoke(request: ModuleRequest) {
    return this.#connection().runtime.invoke(request);
  }

  authUser(cookie?: string) {
    return this.#connection().runtime.authUser(cookie);
  }

  recordCreate(...args: Parameters<RecordsApi["recordCreate"]>) {
    const { runtime, schema } = this.#connection();
    return schema
      ? runtime.collection(schema, "recordCreate", args)
      : runtime.recordCreate(...args);
  }

  recordCreateIfAbsent(...args: Parameters<RecordsApi["recordCreateIfAbsent"]>) {
    const { runtime, schema } = this.#connection();
    return schema
      ? runtime.collection(schema, "recordCreateIfAbsent", args)
      : runtime.recordCreateIfAbsent(...args);
  }

  recordGet(...args: Parameters<RecordsApi["recordGet"]>) {
    const { runtime, schema } = this.#connection();
    return schema ? runtime.collection(schema, "recordGet", args) : runtime.recordGet(...args);
  }

  recordUpdate(...args: Parameters<RecordsApi["recordUpdate"]>) {
    const { runtime, schema } = this.#connection();
    return schema
      ? runtime.collection(schema, "recordUpdate", args)
      : runtime.recordUpdate(...args);
  }

  recordList(...args: Parameters<RecordsApi["recordList"]>) {
    const { runtime, schema } = this.#connection();
    return schema ? runtime.collection(schema, "recordList", args) : runtime.recordList(...args);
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
    const { runtime, schema } = this.#connection();
    return schema ? runtime.collection(schema, "contentList", args) : runtime.contentList(...args);
  }

  contentGet(...args: Parameters<ContentApi["contentGet"]>) {
    const { runtime, schema } = this.#connection();
    return schema ? runtime.collection(schema, "contentGet", args) : runtime.contentGet(...args);
  }

  contentPreview(...args: Parameters<ContentApi["contentPreview"]>) {
    const { runtime, schema } = this.#connection();
    return schema
      ? runtime.collection(schema, "contentPreview", args)
      : runtime.contentPreview(...args);
  }

  mediaGetMany(...args: Parameters<MediaApi["mediaGetMany"]>) {
    return this.#connection().runtime.mediaGetMany(...args);
  }

  mediaRead(...args: Parameters<MediaApi["mediaRead"]>) {
    return this.#connection().runtime.mediaRead(...args);
  }
}
