import type {
  CloudflareStep,
  RunEvent,
  WorkflowsBinding,
} from "../calling/cloudflare-workflows.ts";
import { now } from "../time.ts";

const wait = () => new Promise((resolve) => setTimeout(resolve, 5));

const minutes = { minute: 1, hour: 60, day: 24 * 60, week: 7 * 24 * 60 };
function millisecondsOf(duration: string) {
  const [amount, unit = ""] = duration.split(" ");
  // SAFETY: `Step` only takes these units.
  return Number(amount) * minutes[unit.replace(/s$/u, "") as keyof typeof minutes] * 60_000;
}

/**
 * Follows the runs on Cloudflare's local Workflows. They sleep by the clock that a test moves, and a
 * step is tried again at once. A test can wait until every run has ended or sleeps.
 */
export class WorkflowRuns {
  /** Those that go on, by their ID, with the time until which each one sleeps. */
  readonly #open = new Map<string, number | null>();
  readonly binding: WorkflowsBinding;

  constructor(cloudflare: WorkflowsBinding) {
    this.binding = {
      createBatch: async (options) => {
        const added = options.instances.map(({ id }) => this.#expect(id));
        try {
          const batch = await cloudflare.createBatch(options);
          if (!batch.errors.length) added.length = 0;
          return batch;
        } finally {
          for (const undo of added) undo();
        }
      },
      get: async (id) => {
        const instance = await cloudflare.get(id);
        return {
          restart: (options) => {
            this.#expect(id);
            return instance.restart(options);
          },
        };
      },
    };
  }

  /** Counts a run before Cloudflare gets to it, so that nobody misses it. */
  #expect(id: string) {
    if (this.#open.has(id)) return () => {};
    this.#open.set(id, null);
    return () => void this.#open.delete(id);
  }

  async follow({ instanceId }: RunEvent, run: () => Promise<void>) {
    try {
      await run();
    } finally {
      this.#open.delete(instanceId);
    }
  }

  stepOf({ instanceId }: RunEvent, step: CloudflareStep): CloudflareStep {
    const sleepUntil = async (name: string, time: number) => {
      await step.sleep(name, 1);
      this.#open.set(instanceId, time);
      while (now().getTime() < time) await wait();
      this.#open.set(instanceId, null);
    };
    return {
      do: (name, { retries }, run) => step.do(name, { retries: { ...retries, delay: 0 } }, run),
      sleep: (name, duration) =>
        sleepUntil(name, now().getTime() + millisecondsOf(String(duration))),
      sleepUntil: (name, time) => sleepUntil(name, time.getTime()),
    };
  }

  /** Whether one of them has something to do now. */
  get areBusy() {
    return [...this.#open.values()].some((time) => time === null || time <= now().getTime());
  }

  /** When the first of them wakes up. */
  get nextTime() {
    return Math.min(...[...this.#open.values()].flatMap((time) => time ?? []));
  }

  async rest() {
    while (this.areBusy) await wait();
  }
}
