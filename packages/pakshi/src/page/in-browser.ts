import type { ValueObject } from "@repo/module/site";
import { isRedirect, type AnyRouter } from "@tanstack/react-router";

import type { Sent } from "./action.ts";
import { about, type Returned } from "./call.ts";
import { followRedirects } from "./follow-redirects.ts";
import { connectionBroke } from "./offline.ts";
import { pack } from "./pack.ts";
import type { Answer } from "./types.ts";

/** The server function that the plugin wrote for a query or an action. */
interface ServerFunction {
  (options: { readonly data: ValueObject | FormData }): Promise<Returned>;
  readonly url: string;
}
type FindRouter = () => AnyRouter | Promise<AnyRouter>;

async function fileIn(response: Response) {
  const [, name = "file"] =
    /filename\*=UTF-8''([^;]+)/u.exec(response.headers.get("Content-Disposition") ?? "") ?? [];
  const type = response.headers.get("Content-Type") ?? "";
  return new File([await response.blob()], decodeURIComponent(name), { type });
}

/** Saves a file as a link to it would. */
function save(file: File) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(file);
  link.download = file.name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}

async function saveFile(response: Response) {
  const file = await fileIn(response);
  save(file);
  return file;
}

/** A query, as the browser has it. */
export function query(serverFunction: ServerFunction, findRouter: FindRouter) {
  followRedirects(findRouter);
  const read = async (input: ValueObject = {}) => {
    const data = pack(input);
    if (data instanceof FormData) throw new Error("A query takes no file. Use an action.");
    const answer = await serverFunction({ data });
    return answer instanceof Response ? saveFile(answer) : answer;
  };
  return Object.assign(read, { [about]: { kind: "query", url: serverFunction.url } });
}

/** Leaves the page, so nothing that waits for this goes on. */
const leaveFor = (href: string) => {
  location.assign(href);
  return new Promise<never>(() => {});
};

/** Shows the page as it is now, or goes to another one, and is done when the new data is there. */
async function moveOn(router: AnyRouter, goTo: string | null) {
  if (goTo === null) return router.invalidate({ sync: true });
  // Pakshi's own pages aren't among the routes of the site.
  if (!goTo.startsWith("/") || goTo.startsWith("/pakshi/")) return leaveFor(goTo);
  const began = Date.now();
  router.clearCache();
  await router.navigate({ href: goTo });
  /** A layout that both pages have, whose data is from before. */
  const isOld = ({
    routeId,
    updatedAt,
  }: {
    readonly routeId: string;
    readonly updatedAt: number;
  }) => updatedAt < began && router.routesById[routeId]?.options.loader !== undefined;
  if (router.state.matches.some(isOld)) await router.invalidate({ sync: true, filter: isOld });
}

const failed: Answer<never> = {
  ok: false,
  code: "failed",
  get message() {
    return connectionBroke();
  },
  fields: {},
};

/** An action, as the browser has it. It does the same whether a component calls it or a hook. */
export function action(serverFunction: ServerFunction, findRouter: FindRouter) {
  async function perform(input: ValueObject = {}): Promise<Answer<Returned, string>> {
    const router = await findRouter();
    let sent: Returned;
    try {
      sent = await serverFunction({ data: pack(input) });
    } catch (error) {
      if (isRedirect(error)) return leaveFor(router.resolveRedirect(error).options.href ?? "/");
      console.error(error);
      return failed;
    }
    if (sent instanceof Response) {
      const value = await saveFile(sent);
      await moveOn(router, null);
      return { ok: true, value, go: null };
    }
    // SAFETY: `serve` answers an action in no other form.
    const { answer } = sent as Sent;
    if (answer.ok) await moveOn(router, answer.go);
    return answer;
  }
  return Object.assign(perform, { [about]: { kind: "action", url: serverFunction.url } });
}
