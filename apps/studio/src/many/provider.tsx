import { StaffRefusal, type ManyResult } from "@repo/staff-client";
import { toast, useFormat } from "@repo/ui";
import { useQueryClient } from "@tanstack/react-query";
import {
  createContext,
  use,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { api } from "../api.ts";
import { refreshLists } from "../content/data.ts";
import { useWords } from "../i18n/words.ts";
import { refreshRecords } from "../records/data.ts";
import { useMe } from "../shell/me.ts";
import { changeKept, keep, putAway, readKept, type Kept, type ManyCall } from "./kept.ts";
import { words } from "./words.ts";

type Many<Name extends ManyCall> = Parameters<typeof api.callMany<Name>>;

/** What somebody wants done to what they chose. */
export interface Job<Name extends ManyCall> extends Pick<
  Kept,
  "label" | "list" | "area" | "collection" | "count"
> {
  readonly call: Name;
  readonly input: Many<Name>[1];
  readonly selection: Many<Name>[2];
}

export interface Work extends Kept {
  readonly standing:
    | { readonly kind: "running" }
    | {
        readonly kind: "stopped";
        readonly why: "closed" | "stopped" | "code" | "elsewhere" | Error;
      }
    | { readonly kind: "over"; readonly refused: ManyResult["refused"] };
}

interface ManyWork {
  readonly works: readonly Work[];
  /**
   * Begins, and is done as soon as somebody can go on with something else. If it can't begin, such
   * as when the list has changed, it throws and nothing was done.
   */
  readonly begin: <Name extends ManyCall>(job: Job<Name>) => Promise<void>;
  readonly goOn: (work: Kept) => Promise<void>;
  /** Stops after the few that are on their way. */
  readonly stop: (work: Kept) => void;
  readonly close: (work: Kept) => void;
}

const Works = createContext<ManyWork | undefined>(undefined);

export function useMany() {
  const many = use(Works);
  if (!many) throw new Error("Only pages inside the shell can do something to many.");
  return many;
}

/** The Runtime does this many with one request, so whoever chose no more waits for them. */
const fewEnough = 20;
export const isShort = ({ count }: Pick<Kept, "count">) => count <= fewEnough;

/** A window holds it while it is at a piece of work, so that another one leaves that alone. */
const lockOf = ({ id }: Pick<Kept, "id">) => `pakshi.many.${id}`;

/** What stopped because its window closed. */
async function findLeft(staffId: string) {
  const { held = [] } = await navigator.locks.query();
  return readKept(staffId).filter((one) => !held.some(({ name }) => name === lockOf(one)));
}

type Send = (options: Parameters<typeof api.goOnWithMany>[1]) => Promise<ManyResult>;

/** Does things to many, whichever page somebody goes to meanwhile. */
export function ManyProvider({ children }: { children: ReactNode }) {
  const text = useWords(words);
  const { number } = useFormat();
  const client = useQueryClient();
  const { id: staffId } = useMe();
  const [works, setWorks] = useState<readonly Work[]>([]);
  const stopping = useRef(new Set<string>());

  const show = (work: Work) =>
    setWorks((now) =>
      now.some(({ id }) => id === work.id)
        ? now.map((one) => (one.id === work.id ? work : one))
        : [...now, work],
    );
  const close = ({ id }: Kept) => {
    putAway(staffId, id);
    setWorks((now) => now.filter((one) => one.id !== id));
  };

  /** Only throws what comes before the first progress, when nothing is done yet. */
  async function follow(kept: Kept, send: Send, onBegun?: () => void) {
    const { id, call, label, area } = kept;
    const requests = new AbortController();
    let { done } = kept;
    let hasBegun = onBegun === undefined;
    const refresh = () => (area === "content" ? refreshLists : refreshRecords)(client);
    stopping.current.delete(id);
    try {
      const { refused, ...result } = await send({
        id,
        signal: requests.signal,
        onProgress: (now) => {
          done = now;
          if (hasBegun) changeKept(staffId, id, { done });
          else keep(staffId, kept);
          hasBegun = true;
          show({ ...kept, done, standing: { kind: "running" } });
          if (!isShort(kept)) onBegun?.();
          if (stopping.current.has(id)) requests.abort();
        },
      });
      await refresh();
      if (refused.length) {
        changeKept(staffId, id, { isOver: true });
        show({ ...kept, done: result.done, standing: { kind: "over", refused } });
      } else {
        close(kept);
        toast.success(text.outcomes[call](result.done, number(result.done), label));
      }
    } catch (thrown) {
      await refresh();
      if (!hasBegun) throw thrown;
      const why = () => {
        if (requests.signal.aborted || !(thrown instanceof Error)) return "stopped";
        const wantsCode = thrown instanceof StaffRefusal && thrown.fields.includes("code");
        return wantsCode ? "code" : thrown;
      };
      show({ ...kept, done, standing: { kind: "stopped", why: why() } });
    }
    onBegun?.();
  }

  const alone = (kept: Kept, work: () => Promise<void>) =>
    navigator.locks.request(lockOf(kept), { ifAvailable: true }, async (lock) => {
      if (lock) await work();
      else show({ ...kept, standing: { kind: "stopped", why: "elsewhere" } });
    });
  const goOn = (kept: Kept) =>
    alone(kept, () => follow(kept, (options) => api.goOnWithMany(kept.call, options)));

  const begin = <Name extends ManyCall>({ input, selection, ...job }: Job<Name>) =>
    new Promise<void>((resolve, reject) => {
      const kept = { ...job, id: crypto.randomUUID(), done: 0, isOver: false };
      const send: Send = (options) => api.callMany(job.call, input, selection, options);
      // Whoever goes on in this list has read what became of the last ones.
      for (const one of works)
        if (one.standing.kind === "over" && one.collection === job.collection) close(one);
      alone(kept, () => follow(kept, send, resolve)).catch(reject);
    });

  const offer = useEffectEvent(async (left: readonly Kept[]) => {
    for (const one of left) show({ ...one, standing: { kind: "stopped", why: "closed" } });
    // Only its result is missing.
    await Promise.all(left.filter(({ isOver }) => isOver).map(goOn));
  });
  useEffect(() => {
    findLeft(staffId).then(offer).catch(reportError);
  }, [staffId]);

  const stop = ({ id }: Kept) => void stopping.current.add(id);
  return <Works value={{ works, begin, goOn, stop, close }}>{children}</Works>;
}
