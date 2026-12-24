import type { Pass } from "@pakshi/subscriptions";
import { createServerFn } from "@tanstack/react-start";
import { setResponseHeader } from "@tanstack/react-start/server";
import { z } from "zod";

import { type WalkId, audioWalks, walkIds } from "./audio-walks";
import type { Visitor } from "./auth";
import { markStop, readVisitedStops } from "./journals.server";

const walk = z.enum(walkIds);

export interface Listening {
  visitor: Visitor | null;
  unlocked: boolean;
  visited: string[];
}

export interface Library {
  visitor: Visitor | null;
  unlocked: WalkId[];
  passes: (Pass & { paidThrough: number })[];
}

export const getListening = createServerFn()
  .validator(z.object({ walk }))
  .handler(async ({ context: { site }, data }): Promise<Listening> => {
    setResponseHeader("Cache-Control", "private, no-store");
    const user = await site.auth.currentUser();
    if (!user) return { visitor: null, unlocked: false, visited: [] };
    const unlocked = await site.access.has(data.walk);
    return {
      visitor: { id: user.id, email: user.email },
      unlocked,
      visited: unlocked ? await readVisitedStops(site.data.journals, user.id, data.walk) : [],
    };
  });

export const reportProblem = createServerFn({ method: "POST" })
  .validator(z.object({ walk, checkoutId: z.string().trim() }))
  .handler(({ context: { site }, data: { walk, checkoutId } }) => {
    setResponseHeader("Cache-Control", "private, no-store");
    return site.access.reportProblem({ resource: walk, ...(checkoutId && { checkoutId }) });
  });

export const getLibrary = createServerFn().handler(
  async ({ context: { site } }): Promise<Library> => {
    setResponseHeader("Cache-Control", "private, no-store");
    const user = await site.auth.currentUser();
    if (!user) return { visitor: null, unlocked: [], passes: [] };
    const [unlocked, passes] = await Promise.all([
      site.access.hasMany(walkIds),
      site.subscriptions.list(),
    ]);
    return {
      visitor: { id: user.id, email: user.email },
      unlocked: walkIds.filter((id) => unlocked.has(id)),
      passes: passes.filter(
        (pass): pass is Pass & { paidThrough: number } => pass.paidThrough !== null,
      ),
    };
  },
);

export const saveVisit = createServerFn({ method: "POST" })
  .validator(z.object({ walk, stop: z.string(), visited: z.boolean() }))
  .handler(async ({ context: { site }, data }) => {
    if (!audioWalks[data.walk].stops.some(({ id }) => id === data.stop)) return null;
    const user = await site.auth.currentUser();
    if (!user || !(await site.access.has(data.walk))) return null;
    return markStop(site.data.journals, { listener: user.id, ...data });
  });

export const stopRenewing = createServerFn({ method: "POST" })
  .validator(z.object({ agreementId: z.string().min(1) }))
  .handler(({ context: { site }, data }) => site.subscriptions.cancelAtPeriodEnd(data.agreementId));
