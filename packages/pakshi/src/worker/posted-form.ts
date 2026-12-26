import { createHash } from "node:crypto";

import type { Context } from "../calling/context.ts";
import { actionParameter, parts } from "../page/pack.ts";
import type { PostedForm } from "../page/typed.ts";
import { offlineFor } from "./page.ts";

/**
 * The action that an `<ActionForm>` asks for which the browser itself has sent. Anybody can write the
 * address of one, and what stands before the site, such as Cloudflare Access, only sees the path of the
 * page. So it has to be a server function: `serverFunctions` is what their addresses begin with, and an
 * app without TanStack Start has none.
 */
export function postedAction({ method, url }: Request, serverFunctions: string | undefined) {
  const { origin, searchParams } = new URL(url);
  const written = searchParams.get(actionParameter);
  if (method !== "POST" || !written || !serverFunctions) return null;
  const action = URL.parse(written, origin);
  // Compared as the site will see it, so without the dots that lead out of there.
  const isFunction = action?.origin === origin && action.pathname.startsWith(serverFunctions);
  return isFunction ? action.pathname + action.search : null;
}

/** For a cookie: which form it is, by its action and what it adds to it. */
export const nameOfForm = (action: string, fixed: string) =>
  createHash("sha256").update(`${action} ${fixed}`).digest("hex").slice(0, 32);

const withoutBody = (from: Headers) => {
  const headers = new Headers(from);
  for (const name of ["Content-Type", "Content-Length"]) headers.delete(name);
  return headers;
};

/** The page that the form is on. */
export const pageOfForm = ({ url, headers }: Request) =>
  new Request(url, { headers: withoutBody(headers) });

const goTo = (href: string) => new Response(null, { status: 303, headers: { Location: href } });

/**
 * Runs the action. If it worked, the browser asks for the page again, so that a reload doesn't do it
 * twice. Otherwise the answer is the page of the form with what they typed and what is wrong.
 */
export async function answerPostedForm(
  request: Request,
  action: string,
  visit: Context,
  answer: (request: Request) => Promise<Response> | Response,
) {
  const { origin, pathname, searchParams } = new URL(request.url);
  const form = await request.formData().catch(() => null);
  if (!form)
    return new Response(offlineFor(request, visit.site.definition)("retry"), { status: 400 });
  const fixed = form.get(parts.values);
  const posted: PostedForm = {
    action,
    fixed: typeof fixed === "string" ? fixed : "",
    typed: {},
    sent: null,
  };
  visit.posted = posted;
  const headers = withoutBody(request.headers);
  const ran = await answer(new Request(origin + action, { method: "POST", headers, body: form }));
  const { sent } = posted;
  // It was refused before it ran, or it leads somewhere else, or it is a file.
  if (!sent || !ran.headers.has("x-tss-serialized")) return ran;
  searchParams.delete(actionParameter);
  const here = searchParams.size ? `${pathname}?${searchParams}` : pathname;
  if (sent.signIn) return goTo(`${sent.signIn.at}?${new URLSearchParams({ returnTo: here })}`);
  if (sent.answer.ok) {
    if (sent.answer.go !== null) return goTo(sent.answer.go);
    const value = nameOfForm(posted.action, posted.fixed);
    visit.newCookies.push({ kept: "done", value, seconds: 60 });
    return goTo(here);
  }
  const page = await answer(pageOfForm(request));
  const shown = new Response(page.body, {
    status: page.ok ? 422 : page.status,
    headers: page.headers,
  });
  // It has what somebody typed in it.
  shown.headers.set("Cache-Control", "no-store");
  return shown;
}
