import { cameFromHeader, pageHeader } from "@repo/definition/wire";
import type { ValueObject } from "@repo/module/site";
import { isRedirect, type AnyRouter } from "@tanstack/react-router";

import type { ComeBack, Sent } from "./action.ts";
import { about, type ActionDescription, type Returned } from "./call.ts";
import { followRedirects } from "./follow-redirects.ts";
import { keepHeads } from "./heads-in-browser.ts";
import { leaveFor, moveOn } from "./move-on.ts";
import { connectionBroke } from "./offline.ts";
import { readAgain } from "./on-this-page.ts";
import { formPage, pack, parts, hiddenText } from "./pack.ts";
import type { Shown } from "./query.ts";
import { saveFile } from "./save-file.ts";
import { addProof } from "./turnstile.ts";
import type { Answer } from "./types.ts";
import { forgetOthers, keep, noticeUse } from "./waiting.ts";

/** The server function that the plugin wrote for a query or an action. */
interface ServerFunction {
  (options: {
    readonly data: ValueObject | FormData;
    readonly headers?: HeadersInit;
    readonly fetch?: typeof fetch;
  }): Promise<Returned>;
  readonly url: string;
}
type FindRouter = () => AnyRouter | Promise<AnyRouter>;

/** The page that the data is for, which the browser may still be on its way to. */
const pageOf = ({ latestLocation }: AnyRouter) => ({
  [pageHeader]: new URL(latestLocation.publicHref, location.href).href,
});

/**
 * The page that the visitor leaves, for a query of the next one. The browser already names that one
 * as the page that asks.
 */
function pageBefore({ state: { resolvedLocation } }: AnyRouter) {
  const { href } = location;
  const before = resolvedLocation && new URL(resolvedLocation.href, href).href;
  return before === undefined || before === href ? {} : { [cameFromHeader]: before };
}

/**
 * Chromium keeps a request back while another one asks at the same address, in case the answer can be
 * kept. That one can be for a page in the language that the visitor has just left.
 */
const fetchAtOnce: typeof fetch = (input, init) => fetch(input, { ...init, cache: "no-store" });

/** A query, as the browser has it. */
export function query(serverFunction: ServerFunction, findRouter: FindRouter) {
  followRedirects(findRouter);
  const read = async (input: ValueObject = {}) => {
    const data = pack(input);
    if (data instanceof FormData) throw new Error("A query takes no file. Use an action.");
    const router = await findRouter();
    const headers = { ...pageOf(router), ...pageBefore(router) };
    const sent = await serverFunction({ data, headers, fetch: fetchAtOnce });
    if (sent instanceof Response) return saveFile(sent);
    // SAFETY: `serve` answers a query in no other form.
    const { answer, heads } = sent as Shown;
    keepHeads(heads);
    return answer;
  };
  return Object.assign(read, { [about]: { kind: "query", url: serverFunction.url } });
}

const failed = (): Answer<never> => ({
  ok: false,
  code: "failed",
  message: connectionBroke(),
  fields: {},
});

export type FormAnswer = Sent["answer"] & { readonly signInAt?: string };

let hasLooked = false;
/** Each page looks once whether something is left that nobody comes back for. */
function lookOnce() {
  if (hasLooked) return;
  hasLooked = true;
  noticeUse();
  forgetOthers().catch(console.error);
}

/** An action, as the browser has it. It does the same whether a component calls it or a hook. */
export function action(serverFunction: ServerFunction, findRouter: FindRouter) {
  const { url } = serverFunction;
  lookOnce();

  async function send(data: ValueObject | FormData, form?: string): Promise<FormAnswer> {
    const router = await findRouter();
    const refresh = async (goTo: string | null) => {
      await moveOn(router, goTo);
      // Without another page, all of this one was read again.
      if (goTo !== null) await readAgain();
    };
    let sent: Returned;
    try {
      sent = await serverFunction({
        data: data instanceof FormData ? data : pack(data),
        headers: pageOf(router),
      });
    } catch (error) {
      if (!isRedirect(error)) {
        console.error(error);
        return failed();
      }
      await leaveFor(router.resolveRedirect(error).options.href ?? "/");
      return failed();
    }
    if (sent instanceof Response) {
      const value = await saveFile(sent);
      await refresh(null);
      return { ok: true, value, go: null };
    }
    // SAFETY: `serve` answers an action in no other form.
    const { answer, signIn, keepsPage } = sent as Sent;
    const goTo = answer.ok ? answer.go : null;
    if (goTo !== null || !keepsPage) await refresh(goTo);
    if (signIn) {
      const { at, waits, goesOnFor: forWhom } = signIn;
      let returnTo = formPage(location.pathname + location.search);
      if (form && data instanceof FormData) {
        if (!waits) return { ...answer, signInAt: at };
        const inputs = [...data].filter(
          ([name]) => name === parts.values || signIn.inputs.includes(name),
        );
        const back = await keep({ form, inputs, forWhom }).catch(() => null);
        if (!back) return { ...answer, signInAt: at };
        returnTo = back;
      }
      await leaveFor(`${at}?${new URLSearchParams({ returnTo })}`);
    }
    return answer;
  }

  /** The inputs of its form, for a page that the browser made itself. */
  async function describe() {
    const data = new FormData();
    data.set(parts.describe, "");
    const headers = pageOf(await findRouter());
    // SAFETY: `serve` answers this in no other form.
    return (await serverFunction({ data, headers })) as ActionDescription;
  }

  /** Asks whether what a form kept for the sign-in goes on. */
  async function comeBack(forWhom: string): Promise<ComeBack> {
    const data = new FormData();
    data.set(parts.comeBack, forWhom);
    try {
      const headers = pageOf(await findRouter());
      // SAFETY: `serve` answers this in no other form.
      return (await serverFunction({ data, headers })) as ComeBack;
    } catch {
      return { goesOn: false, message: connectionBroke() };
    }
  }

  const act = async (input: ValueObject = {}) => {
    const mount = [...document.querySelectorAll<HTMLElement>("[data-pakshi-action]")].find(
      (element) => element.dataset["pakshiAction"] === url,
    );
    if (!mount) return send(input);
    const { turnstile } = await describe().catch(() => ({ turnstile: null }));
    if (!turnstile) return turnstile === null ? failed() : send(input);
    const packed = pack(input);
    const body = packed instanceof FormData ? packed : new FormData();
    if (!(packed instanceof FormData)) body.set(parts.input, hiddenText(input));
    const error = await addProof(body, mount, turnstile);
    return error ?? send(body);
  };
  return Object.assign(act, { [about]: { kind: "action", url, send, describe, comeBack } });
}
