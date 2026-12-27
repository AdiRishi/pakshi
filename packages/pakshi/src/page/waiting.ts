import { goOnParameter } from "@repo/definition/wire";

import { actionParameter, goesOnFor } from "./pack.ts";

/** A form that somebody sent before they had signed in. The action hasn't run. */
interface Waiting {
  /** Which form it is: its action, and what it adds to it. */
  readonly form: string;
  /** Its inputs. A browser can keep files too. */
  readonly inputs: readonly (readonly [string, string | File])[];
  /** For whom it goes on by itself. See `goesOnFor`. */
  readonly forWhom: string;
  readonly at: number;
}

const database = "pakshi";
const store = "waiting";
const longest = 15 * 60 * 1000;
/** Only the tab in which somebody began goes on. */
const inThisTab = "pakshi.waiting";
/** Says that there may be something to delete, so that other pages needn't open the database. */
const somewhere = "pakshi.waiting";

const done = <Result>(request: IDBRequest<Result>) =>
  new Promise<Result>((resolve, reject) => {
    request.addEventListener("success", () => resolve(request.result));
    request.addEventListener("error", () =>
      reject(request.error ?? new Error("Nothing was kept.")),
    );
  });

async function open() {
  const request = indexedDB.open(database, 1);
  request.addEventListener("upgradeneeded", () => request.result.createObjectStore(store));
  const opened = await done(request);
  return opened.transaction(store, "readwrite").objectStore(store);
}

/** The address that this page was opened with. The router can have left out what it doesn't know. */
const openedAt = () => performance.getEntriesByType("navigation")[0]?.name ?? location.href;

const isOld = ({ at }: Waiting) => Date.now() - at > longest;

/** Keeps it in this browser, and gives the address to come back to. */
export async function keep(waiting: Omit<Waiting, "at">) {
  const id = crypto.randomUUID();
  localStorage.setItem(somewhere, "yes");
  const entries = await open();
  const before = sessionStorage.getItem(inThisTab);
  if (before !== null) entries.delete(before);
  entries.put({ ...waiting, at: Date.now() }, id);
  // The write can succeed before the browser checks its storage quota at commit.
  const { transaction } = entries;
  await new Promise<void>((resolve, reject) => {
    transaction.addEventListener("complete", () => resolve());
    transaction.addEventListener("abort", () => reject(transaction.error));
  });
  sessionStorage.setItem(inThisTab, id);
  const back = new URL(location.href);
  back.searchParams.delete(actionParameter);
  back.searchParams.set(goOnParameter, id);
  return back.pathname + back.search;
}

let isTaken = false;

/** Whether somebody has pressed something on this page. */
let isUsed = false;

/** Begins with the first action of a page, whose code can load because of a click. */
export function noticeUse() {
  isUsed = navigator.userActivation.isActive;
  const notice = () => {
    isUsed = true;
  };
  for (const event of ["pointerdown", "keydown"])
    addEventListener(event, notice, { capture: true, once: true });
}

/** What this tab came back for. It is taken out at once, so that nobody gets it twice. */
async function takeOut(): Promise<Waiting | undefined> {
  const id = new URL(openedAt()).searchParams.get(goOnParameter);
  if (id === null || sessionStorage.getItem(inThisTab) !== id) return undefined;
  sessionStorage.removeItem(inThisTab);
  const entries = await open();
  // Both are one transaction, so a second tab finds nothing.
  const [found] = await Promise.all([done(entries.get(id)), done(entries.delete(id))]);
  // SAFETY: Only `keep` writes here.
  const waiting = found as Waiting | undefined;
  if (waiting)
    setTimeout(() => {
      if (!isTaken)
        console.warn(
          `Somebody filled in a form before they signed in, and it isn't on this page now: ${waiting.form}. In a dialog, it is filled in once that opens. A form whose values are others each time never finds it.`,
        );
    }, 3000);
  return waiting;
}

let cameBackFor: ReturnType<typeof takeOut> | undefined;

/** This page without what the sign-in added to its address. */
export function withoutGoOn({ href }: Location) {
  const { pathname, searchParams, hash } = new URL(href);
  searchParams.delete(goOnParameter);
  return pathname + (searchParams.size ? `?${searchParams}` : "") + hash;
}

/**
 * Gives a form what waited for it, once. If somebody has done something on the page already, such as
 * opened a dialog with the form in it, nothing is sent any more that they don't send themselves.
 */
export async function takeBack(form: string): Promise<Waiting | null> {
  const waiting = await (cameBackFor ??= takeOut());
  // React runs an effect twice while somebody develops, and both wait for the same answer.
  if (isTaken || waiting?.form !== form) return null;
  isTaken = true;
  if (isOld(waiting)) return { ...waiting, inputs: [], forWhom: goesOnFor.tooLate };
  return isUsed ? { ...waiting, forWhom: goesOnFor.nobody } : waiting;
}

/**
 * Deletes what is too old, and what this tab has left behind: whoever comes to another page than the
 * sign-in has started again.
 */
export async function forgetOthers() {
  if (localStorage.getItem(somewhere) === null) return;
  const own = sessionStorage.getItem(inThisTab);
  const entries = await open();
  const [ids, all] = await Promise.all([done(entries.getAllKeys()), done(entries.getAll())]);
  const others = ids.filter((id) => !(typeof id === "string" && openedAt().includes(id)));
  // SAFETY: Only `keep` writes here.
  const over = others.filter((id) => id === own || isOld(all[ids.indexOf(id)] as Waiting));
  for (const id of over) entries.delete(id);
  if (over.length === ids.length) localStorage.removeItem(somewhere);
}
