import type { AccessProblem, ProblemReport } from "@repo/access-contract";
import type { SiteUser } from "@repo/auth-contract/site";
import type {
  Cart,
  CartQuery,
  Catalogue,
  CatalogueQuery,
  ClaimCart,
  Forbidden,
  Prepare,
  PrepareResult,
  SaveCart,
  SaveResult,
} from "@repo/commerce-contract";
import type { Entry, Page, Query } from "@repo/content-contract";
import type { SubmitInput, SubmitResult, UploadInput, UploadResult } from "@repo/forms-contract";
import type { RuntimeConfig } from "@repo/module-plan";
import type { Order, OrderByCheckout, OrderQuery } from "@repo/orders-contract";
import type {
  CheckoutResult,
  CheckoutStatus,
  Confirm,
  Confirmation,
  Recovery,
  Start,
} from "@repo/payments-contract";
import type { Credentials, Json, ModuleBinding } from "@repo/protocol";
import type { JobMessage, JobQueue } from "@repo/runtime-context";
import { connect } from "@repo/sdk-client";
import type { Pass } from "@repo/subscriptions-contract";

import type Runtime from "../src/index.ts";

type Find = { input: typeof Recovery.Type; result: CheckoutStatus | null };
type Shop = {
  prepare: { input: Prepare; result: PrepareResult | Forbidden };
  catalogue: { input: CatalogueQuery; result: Catalogue | null };
  cart: { input: CartQuery; result: Cart | null };
  claimCart: { input: ClaimCart; result: SaveResult | Forbidden };
  saveCart: { input: SaveCart; result: SaveResult | Forbidden };
  resources: { input: readonly string[] | null; result: string[] };
  reportProblem: { input: AccessProblem; result: ProblemReport };
  list: { input: null; result: Pass[] };
  get: { input: OrderQuery; result: Order | null };
  byCheckout: { input: OrderByCheckout; result: Order | null };
  cancelAtPeriodEnd: { input: string; result: boolean };
  start: { input: typeof Start.Type; result: CheckoutResult };
  status: { input: string; result: CheckoutStatus | null };
  recover: Find;
  cancel: Find;
  confirm: { input: typeof Confirm.Type; result: Confirmation };
};

const shopModules = {
  start: "payments",
  status: "payments",
  recover: "payments",
  cancel: "payments",
  prepare: "commerce",
  confirm: "payments",
  catalogue: "commerce",
  cart: "commerce",
  claimCart: "commerce",
  saveCart: "commerce",
  get: "orders",
  byCheckout: "orders",
  resources: "access",
  reportProblem: "access",
  list: "subscriptions",
  cancelAtPeriodEnd: "subscriptions",
} as const satisfies Record<keyof Shop, string>;

interface Installation {
  readonly CONFIG: RuntimeConfig;
  readonly STAFF_TOKEN?: string | undefined;
  readonly STAFF_ORIGIN?: string | undefined;
}

/** Installs a Runtime and prepares its first release, as a host does before the site goes up. */
export async function setUp(
  runtime: Runtime,
  { CONFIG, STAFF_TOKEN, STAFF_ORIGIN = "https://staff" }: Installation,
) {
  for (const path of ["/initialize", "/schema/prepare"]) {
    const response = await runtime.fetch(
      new Request(STAFF_ORIGIN + path, {
        method: "POST",
        headers: { Authorization: "Bearer " + STAFF_TOKEN },
        body: JSON.stringify(CONFIG),
      }),
    );
    if (!response.ok) throw new Error(await response.text());
  }
}

/** The site's connection, with the types its SDK packages give each call. */
export function siteClient(binding: ModuleBinding) {
  const invoke = <Output>(
    module: string,
    operation: string,
    input: Json,
    credentials?: Credentials,
  ) => connect(binding, module, credentials).invoke<Output>(operation, input);
  return {
    invoke,
    connection: (module: string, credentials: Credentials) => connect(binding, module, credentials),
    shop: <Name extends keyof Shop>(
      operation: Name,
      input: Shop[Name]["input"],
      visitor: Credentials,
    ) =>
      connect(binding, shopModules[operation], visitor).invoke<Shop[Name]["result"]>(
        operation,
        input,
      ),
    guest: (credential?: string) =>
      invoke<string>("guests", "issue", { credential: credential ?? null }),
    authUser: (cookie: string) => invoke<SiteUser | null>("auth", "currentUser", null, { cookie }),
    authHandle: (request: Request) => binding.request("auth", request),
    submit: (form: string, input: SubmitInput, guest?: string) =>
      connect(binding, "forms", { guest }).invoke<SubmitResult>("submit", { form, input }),
    async upload(form: string, input: UploadInput, request: Request, guest?: string) {
      const url = new URL("https://runtime/upload/" + form);
      url.searchParams.set("input", JSON.stringify(input));
      const response = await binding.request("forms", new Request(url, request), { guest });
      return response.json<UploadResult>();
    },
    contentGet: (collection: string, id: string, query: Query) =>
      connect(binding, "content").invoke<Entry | null>("get", { collection, id, query }),
    contentList: (collection: string, query: Query) =>
      connect(binding, "content").invoke<Page>("list", { collection, query }),
  };
}

/** Holds messages until a test delivers them, as Cloudflare would with ten retries. */
export function memoryQueue() {
  const live = "jobs";
  const dead = "jobs-dead";
  let waiting: { body: JobMessage; attempts: number; queue: string }[] = [];
  const add = (body: JobMessage) => void waiting.push({ body, attempts: 1, queue: live });
  const queue: JobQueue = {
    async send(body) {
      add(body);
    },
    async sendBatch(messages) {
      for (const { body } of messages) add(body);
    },
  };
  async function deliver(runtime: Runtime) {
    const taken = waiting;
    waiting = [];
    for (const name of [live, dead]) {
      const batch = {
        queue: name,
        messages: taken
          .filter((message) => message.queue === name)
          .map(({ body, attempts }) => ({
            body,
            attempts,
            ack() {},
            retry() {
              if (attempts <= 10) waiting.push({ body, attempts: attempts + 1, queue: name });
              else if (name === live) waiting.push({ body, attempts: 1, queue: dead });
            },
          })),
      };
      // The Runtime reads only these parts of Cloudflare's batch.
      if (batch.messages.length) await runtime.queue(Object.assign(Object.create(null), batch));
    }
    return taken.length;
  }
  return { queue, deliver, waiting: () => waiting.length };
}
