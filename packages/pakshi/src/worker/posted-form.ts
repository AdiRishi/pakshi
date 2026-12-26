import { createHash } from "node:crypto";

import type { Context } from "../calling/context.ts";
import { actionParameter, parts } from "../page/pack.ts";
import type { PostedForm } from "../page/typed.ts";

/** Whether an `<ActionForm>` was sent by the browser itself. */
export const isPostedForm = ({ method, url }: Request) =>
  method === "POST" && new URL(url).searchParams.has(actionParameter);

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
  visit: Context,
  answer: (request: Request) => Promise<Response> | Response,
) {
  const { origin, pathname, searchParams } = new URL(request.url);
  const action = searchParams.get(actionParameter) ?? "";
  // TanStack Start refuses a form of another website by comparing it with this address, so nobody else
  // may choose its origin.
  if (!/^\/(?!\/)/u.test(action)) return new Response("Not found", { status: 404 });
  const form = await request.formData().catch(() => null);
  if (!form) return new Response("This isn't a form.", { status: 400 });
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
