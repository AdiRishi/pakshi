import type { ModuleBinding, ModuleCall } from "@repo/protocol";
import type {
  WorkflowHost,
  WorkflowRevision,
  WorkflowRun,
  WorkflowRuntime,
} from "@repo/workflow-protocol";
import { makeWorkflowRuns } from "@repo/workflow-protocol/runtime";
import { standaloneWorkflows } from "@repo/workflow-protocol/worker";
import { WorkerEntrypoint } from "cloudflare:workers";
import { z } from "zod";

interface Bindings {
  DB: D1Database;
  ID: string;
  ORIGINAL: WorkflowRevision;
  UPDATED: WorkflowRevision;
  HOST?: WorkflowHost;
  FIRST: Workflow<WorkflowRun>;
  SECOND: Workflow<WorkflowRun>;
  RUNTIME: WorkflowRuntime;
}

const booking = z.strictObject({ bookingId: z.string() });
const offer = booking.extend({ decisionId: z.string(), cents: z.int(), hours: z.int() });

function bookings(db: D1Database, release = ""): ModuleBinding {
  return {
    async request(module, request) {
      return new Response(`${module} ${await request.text()}`);
    },
    async invoke({ module, operation, input, credentials }) {
      if (module !== "bookings" || credentials) throw new Error("Invalid booking request.");
      if (operation === "quote") {
        const { bookingId } = booking.parse(input);
        return db
          .prepare("SELECT price FROM bookings WHERE id = ?")
          .bind(bookingId)
          .first<number>("price");
      }
      if (operation !== "offerIfApproved") throw new Error("Unknown booking operation.");
      const { bookingId, decisionId, cents, hours } = offer.parse(input);
      const result = await db
        .prepare(`UPDATE bookings SET cents = ?, hours = ?, release = ?
        WHERE id = ? AND decision_id = ? AND cancelled = 0 AND allowed = 1 AND hours IS NULL`)
        .bind(cents, hours, release, bookingId, decisionId)
        .run();
      return result.meta.changes === 1;
    },
  };
}

const hostOf = ({ HOST, ORIGINAL, UPDATED, FIRST, SECOND }: Bindings) =>
  HOST ??
  standaloneWorkflows([
    { ...ORIGINAL, binding: FIRST },
    { ...UPDATED, binding: SECOND },
  ]);

function workflows(env: Bindings) {
  const { DB, ID, ORIGINAL, UPDATED } = env;
  return makeWorkflowRuns({
    db: DB,
    environment: ID,
    host: hostOf(env),
    sdks: new Set([ORIGINAL.sdk, UPDATED.sdk]),
    connect: (release) => bookings(DB, release),
  });
}

export class WorkflowOperations extends WorkerEntrypoint<Bindings> implements WorkflowRuntime {
  async workflowInput(run: WorkflowRun) {
    const { meta } = await this.env.DB.prepare("DELETE FROM outages").run();
    if (meta.changes) throw new Error("Database unavailable.");
    return workflows(this.env).workflowInput(run);
  }

  workflowInvoke(run: WorkflowRun, call: ModuleCall) {
    return workflows(this.env).workflowInvoke(run, call);
  }

  workflowRequest(run: WorkflowRun, module: string, request: Request) {
    return workflows(this.env).workflowRequest(run, module, request);
  }
}

export default class Runtime extends WorkflowOperations {
  async initialize() {
    const runs = workflows(this.env);
    await runs.initialize();
    await runs.activate([this.env.ORIGINAL], [], { release: "spring" });
    await this.env.DB.prepare(`CREATE TABLE bookings (
      id TEXT PRIMARY KEY, price INTEGER NOT NULL DEFAULT 1500, decision_id TEXT,
      allowed INTEGER NOT NULL DEFAULT 0, cancelled INTEGER NOT NULL DEFAULT 0,
      cents INTEGER, hours INTEGER, release TEXT
    ) STRICT`).run();
    await this.env.DB.prepare("CREATE TABLE outages (id INTEGER PRIMARY KEY) STRICT").run();
  }

  async failNextRead() {
    await this.env.DB.prepare("INSERT INTO outages VALUES (1)").run();
  }

  upgrade() {
    return workflows(this.env).activate([this.env.UPDATED], [this.env.ORIGINAL], {
      release: "summer",
    });
  }

  async start(bookingId: string) {
    await this.env.DB.prepare("INSERT OR IGNORE INTO bookings (id) VALUES (?)")
      .bind(bookingId)
      .run();
    return workflows(this.env).start({
      name: "booking",
      key: bookingId,
      input: { bookingId },
    });
  }

  async decide(id: string, state: "approved" | "cancelled" | "revoked") {
    await this.env.DB.prepare(`UPDATE bookings SET price = 2200, decision_id = 'dec-8',
      allowed = ?, cancelled = ? WHERE id = ?`)
      .bind(state !== "revoked", state === "cancelled", id)
      .run();
  }

  signal(id: string) {
    return workflows(this.env).signal(id, {
      type: "staff-decision",
      payload: { decisionId: "dec-8" },
    });
  }

  remove(id: string) {
    return workflows(this.env).remove(id);
  }

  /** What Cloudflare itself still knows. */
  async atCloudflare({ environment, id, name, revision, sdk }: WorkflowRun) {
    try {
      return (await hostOf(this.env).status({ environment, id, name, revision, sdk })).status;
    } catch (error) {
      return String(error);
    }
  }

  inspect(id: string) {
    return workflows(this.env).inspect(id);
  }

  payment(id: string) {
    return this.env.DB.prepare(
      "SELECT cents, hours, release FROM bookings WHERE id = ? AND hours IS NOT NULL",
    )
      .bind(id)
      .first<{ cents: number; hours: number; release: string }>();
  }
}

// Miniflare's dispatch namespace needs a remote account. Use a private local service at that seam.
export class Namespace extends WorkerEntrypoint<Bindings> {
  get(name: string) {
    if (name !== this.env.ID) throw new Error("Unknown Runtime.");
    return this.env.RUNTIME;
  }
}
