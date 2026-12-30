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
import { refreshShopAndMoney } from "../money/data.ts";
import { refreshPeople } from "../people/data.ts";
import { refreshAccess, refreshRecords } from "../records/data.ts";
import { useMe } from "../shell/me.ts";
import { changeKept, keep, putAway, readKept, type Kept, type ManyCall } from "./kept.ts";
import { words } from "./words.ts";

type Many<Name extends ManyCall> = Parameters<typeof api.callMany<Name>>;

/** What somebody wants done to what they chose. */
export interface Job<Name extends ManyCall> extends Pick<
  Kept,
  "label" | "list" | "area" | "collection" | "count" | "isForGood"
> {
  readonly call: Name;
  readonly input: Many<Name>[1];
  readonly selection: Many<Name>[2];
}

export interface Work extends Kept {
  readonly standing:
    /** `isStopping` once somebody has pressed "Stop", until the few on their way are done. */
    | { readonly kind: "running"; readonly isStopping: boolean }
    /** Nothing was done, such as when the list has changed. */
    | { readonly kind: "refused"; readonly message: string }
    | {
        readonly kind: "stopped";
        readonly why: "closed" | "stopped" | "code" | "elsewhere" | Error;
      }
    | { readonly kind: "over"; readonly result: ManyResult };
}

interface ManyWork {
  readonly works: readonly Work[];
  /**
   * Begins, and is done as soon as somebody can go on with something else. `false` if it was refused
   * as a whole, which then stands above the page. It throws if nobody answered.
   */
  readonly begin: <Name extends ManyCall>(job: Job<Name>) => Promise<boolean>;
  readonly goOn: (work: Kept) => Promise<void>;
  /** Stops after the few that are on their way. */
  readonly stop: (work: Work) => void;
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

/** What this person has begun and isn't at in any window. */
async function findLeft(staffId: string) {
  const { held = [] } = await navigator.locks.query();
  const kept = readKept(staffId);
  const isHeld = (one: Kept) => held.some(({ name }) => name === lockOf(one));
  return { left: kept.filter((one) => !isHeld(one)), atWork: kept.filter(isHeld) };
}

/** What a sentence says that has become of those that it was done to. */
export function useOutcome() {
  const text = useWords(words);
  const { number } = useFormat();
  return ({ call, label, isForGood }: Kept, done: number) =>
    isForGood
      ? text.goneForGood(done, number(done))
      : text.outcomes[call](done, number(done), label);
}

const refreshes = {
  records: refreshRecords,
  forms: refreshRecords,
  content: refreshLists,
  people: refreshPeople,
  payments: refreshShopAndMoney,
  memberships: refreshShopAndMoney,
};

const backs = {
  "records.delete": "records.bring_back",
  "content.delete": "content.bring_back",
} as const;

/** What takes it back, if there is something to take back. */
export const undoOf = ({ call, done, isForGood }: Kept) =>
  done > 0 && !isForGood && (call === "records.delete" || call === "content.delete")
    ? backs[call]
    : undefined;

type Send = (options: Parameters<typeof api.goOnWithMany>[1]) => Promise<ManyResult>;

/** Does things to many, whichever page somebody goes to meanwhile. */
export function ManyProvider({ children }: { children: ReactNode }) {
  const client = useQueryClient();
  const { id: staffId, isLooking, accessRevision } = useMe();
  const [works, setWorks] = useState<readonly Work[]>([]);
  const outcomeOf = useOutcome();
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

  /** Whether it has begun. It throws if nobody answered before that. */
  async function follow(kept: Kept, send: Send, onBegun?: () => void): Promise<boolean> {
    const { id, area } = kept;
    const requests = new AbortController();
    let { done } = kept;
    let hasBegun = onBegun === undefined;
    const refresh = () => refreshes[area](client);
    // A refusal can mean that this person was assigned to something else meanwhile.
    const refreshRefused = () =>
      area === "records" && accessRevision !== undefined ? refreshAccess(client) : refresh();
    const isStopping = () => stopping.current.has(id);
    stopping.current.delete(id);
    try {
      const result = await send({
        id,
        signal: requests.signal,
        onProgress: (now) => {
          done = now;
          if (hasBegun) changeKept(staffId, id, { done });
          else keep(staffId, kept);
          hasBegun = true;
          show({ ...kept, done, standing: { kind: "running", isStopping: isStopping() } });
          if (!isShort(kept)) onBegun?.();
          if (isStopping()) requests.abort();
        },
      });
      await (result.refused.length ? refreshRefused() : refresh());
      const over = { ...kept, done: result.done, isOver: true };
      if (result.refused.length || result.added || undoOf(over)) {
        changeKept(staffId, id, { done: over.done, isOver: true });
        show({ ...over, standing: { kind: "over", result } });
      } else {
        close(kept);
        toast.success(`${outcomeOf(kept, over.done)}.`);
      }
    } catch (thrown) {
      await (thrown instanceof StaffRefusal ? refreshRefused() : refresh());
      if (!hasBegun) {
        if (!(thrown instanceof StaffRefusal)) throw thrown;
        show({ ...kept, standing: { kind: "refused", message: thrown.message } });
        return false;
      }
      const why = () => {
        if (requests.signal.aborted || !(thrown instanceof Error)) return "stopped";
        const wantsCode = thrown instanceof StaffRefusal && thrown.fields.includes("code");
        return wantsCode ? "code" : thrown;
      };
      show({ ...kept, done, standing: { kind: "stopped", why: why() } });
    }
    return true;
  }

  const alone = (kept: Kept, work: () => Promise<boolean>) =>
    navigator.locks.request(lockOf(kept), { ifAvailable: true }, async (lock) => {
      if (lock) return work();
      show({ ...kept, standing: { kind: "stopped", why: "elsewhere" } });
      return true;
    });
  const goOn = async (kept: Kept) => {
    await alone(kept, () => follow(kept, (options) => api.goOnWithMany(kept.call, options)));
  };

  const begin = <Name extends ManyCall>({ input, selection, ...job }: Job<Name>) =>
    new Promise<boolean>((resolve, reject) => {
      const kept = { ...job, id: crypto.randomUUID(), done: 0, isOver: false };
      const send: Send = (options) => api.callMany(job.call, input, selection, options);
      const here = works.filter((one) => one.collection === job.collection);
      for (const one of here) if (one.standing.kind === "refused") close(one);
      const begun = () => {
        // Whoever goes on in this list has read what became of the last ones.
        for (const one of here) if (one.standing.kind === "over") close(one);
        resolve(true);
      };
      alone(kept, () => follow(kept, send, begun)).then(
        (hasBegun) => (hasBegun ? begun() : resolve(false)),
        reject,
      );
    });

  const offer = useEffectEvent(async (left: readonly Kept[]) => {
    for (const one of left) show({ ...one, standing: { kind: "stopped", why: "closed" } });
    // Only its result is missing.
    await Promise.all(left.filter(({ isOver }) => isOver).map(goOn));
  });
  useEffect(() => {
    // They could only be told that nothing can be changed.
    if (isLooking) return undefined;
    const ends = new AbortController();
    /** Waits until the other window closes, or has done it all. */
    const waitFor = async (one: Kept) => {
      await navigator.locks.request(lockOf(one), { signal: ends.signal }, () => {});
      const still = readKept(staffId).find(({ id }) => id === one.id);
      if (still && !still.isOver) await offer([still]);
    };
    const report = (error: Error) => {
      if (!ends.signal.aborted) reportError(error);
    };
    findLeft(staffId)
      .then(({ left, atWork }) => {
        for (const one of atWork) waitFor(one).catch(report);
        return offer(left);
      })
      .catch(report);
    return () => ends.abort();
  }, [staffId, isLooking]);

  const stop = (work: Work) => {
    stopping.current.add(work.id);
    show({ ...work, standing: { kind: "running", isStopping: true } });
  };
  return <Works value={{ works, begin, goOn, stop, close }}>{children}</Works>;
}
