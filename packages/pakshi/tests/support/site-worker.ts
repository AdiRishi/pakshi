import type { SiteDefinition } from "@repo/definition";
import { fromPakshi, type SiteCaller } from "@repo/definition/hosting";
import type { CallAnswer, CallMessage, HandleAnswer, Json } from "@repo/definition/wire";
import { createSiteWorker, endHandlers, type SiteBindings, startHandlers } from "pakshi/worker";

export type WorkflowEvent = Parameters<ReturnType<typeof createSiteWorker>["runWorkflow"]>[0];
type Site = Parameters<typeof createSiteWorker>[0]["site"];
type Problem = Exclude<CallAnswer, { ok: Json }>;

interface Received extends CallMessage {
  readonly files: readonly File[];
}

interface Surroundings {
  readonly workflows?: SiteBindings["WORKFLOWS"];
  /** Stands in for the modules of the Runtime. */
  readonly answer?: (call: Received) => Json | Problem | Promise<Json | Problem>;
  /** Whether the Runtime says that it kept something for this browser. */
  readonly remembersGuest?: boolean;
  /** As Cloudflare runs it, and not a developer's computer. */
  readonly isOnline?: boolean;
  /** The site's pages, where a test needs real ones. */
  readonly pages?: (request: Request) => Promise<Response>;
}

async function readCall(request: Request): Promise<Received> {
  if (!request.headers.get("Content-Type")?.startsWith("multipart/form-data")) {
    // SAFETY: The package under test sent it, and the tests look at what is in it.
    const call = (await request.json()) as CallMessage;
    return { ...call, files: [] };
  }
  const form = await request.formData();
  const files = [...form.values()].filter((part) => part instanceof File);
  const written = form.get("call");
  if (written === null || written instanceof File) throw new Error("The message is missing.");
  const call: CallMessage = JSON.parse(written);
  return { ...call, files };
}

const isProblem = (answer: Json | Problem): answer is Problem =>
  answer instanceof Object && ("refused" in answer || "failed" in answer);

/** A site's Worker, with a Runtime that remembers what it was asked. */
export function openSite(
  site: Site,
  {
    answer = () => null,
    remembersGuest = false,
    isOnline = false,
    pages,
    workflows,
  }: Surroundings = {},
) {
  const calls: Received[] = [];
  const forwarded: string[] = [];
  const visits = new Map<string, () => Promise<Response>>();
  const worker = createSiteWorker({
    site,
    handler: {
      fetch: async (request) =>
        pages?.(request) ??
        visits.get(request.headers.get("X-Visit") ?? "")?.() ??
        new Response("A page"),
    },
  });

  const askRuntime = async (request: Request) => {
    const { pathname } = new URL(request.url);
    if (pathname === "/studio-origin") return new Response("https://desk.school.example");
    if (pathname !== "/call") {
      forwarded.push(pathname);
      return new Response("from the Runtime");
    }
    const call = await readCall(request);
    calls.push(call);
    const answered = await answer(call);
    const headers = new Headers();
    if (remembersGuest) headers.set("Pakshi-Remember-Guest", "1");
    return Response.json(isProblem(answered) ? answered : { ok: answered }, { headers });
  };
  const env = {
    PAKSHI: { fetch: askRuntime },
    SMS_KEY: "sms-1",
    ...(workflows && { WORKFLOWS: workflows }),
    ...(isOnline && { VERSION: { id: "v1" } }),
  };
  const open = (path: string, init?: RequestInit, caller?: SiteCaller) =>
    worker.fetch(new Request(`https://saanjh.example${path}`, init), env, caller);

  /** Runs code while the site answers one request, and gives back what the code returned. */
  const visit = async <Result>(
    code: () => Promise<Result>,
    cookie = "",
    page = "/courses?page=2",
    headers: Readonly<Record<string, string>> = {},
  ) => {
    const id = crypto.randomUUID();
    const result = Promise.withResolvers<Result>();
    visits.set(id, async () => {
      await code().then(result.resolve, result.reject);
      return new Response("A page");
    });
    const response = open(page, { headers: { ...headers, Cookie: cookie, "X-Visit": id } });
    return { result: await result.promise, response: await response };
  };

  const handle = async (handler: string, input: Json, run: string | null = null) => {
    const body = JSON.stringify({ handler, input, run, pressedBy: null });
    const response = await open("/pakshi/handle", { method: "POST", body }, fromPakshi);
    const answered: HandleAnswer = await response.json();
    return answered;
  };

  const readDefinition = async () => {
    const response = await open("/pakshi/definition", {}, fromPakshi);
    const definition: SiteDefinition = await response.json();
    return definition;
  };

  const runWorkflow = (event: WorkflowEvent) =>
    worker.runWorkflow(
      event,
      {
        do: (_name, _settings, run) => run(),
        sleep: async () => {},
        sleepUntil: async () => {},
      },
      env,
    );
  return { calls, forwarded, open, visit, handle, readDefinition, runWorkflow };
}

/** Adds handlers as a file in `src/handlers` does. */
export function inHandlers<A>(add: () => A) {
  startHandlers("a test");
  try {
    return add();
  } finally {
    endHandlers("a test");
  }
}
