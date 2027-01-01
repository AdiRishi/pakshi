import { PressedBySchema } from "@repo/definition/schema";
import { Call, Site } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { expect, it } from "vitest";

import { answerSelection, resumeAudience, selectAudience } from "../../src/runtime.ts";
import { business, openDesk, perth } from "../desk.ts";

const read = Schema.decodeUnknownSync(
  Schema.Struct({ handler: Schema.String, pressedBy: PressedBySchema }),
);

const name = "notices";
const input = { subject: "Schedule change" };
const denied = { code: "not_allowed" };

async function school(
  handle: (message: ReturnType<typeof read>) => Promise<void>,
  needs: "notices.read" | "any staff" = "notices.read",
) {
  const session = await openDesk(undefined, undefined, async (request) => {
    await handle(read(await request.json()));
    return Response.json({ ok: { recipients: [{ accountId: "one" }] } });
  });
  const { desk, definition } = session;
  const site = {
    ...definition,
    handlers: {
      ...definition.handlers,
      audiences: [
        {
          name,
          label: "Readers",
          kind: "custom",
          needs,
          input: { subject: { kind: "text" } },
        },
      ],
    },
  } as const;
  await desk.release(site);
  const ana = await session.signInAs("ana");
  const select = () => desk.during(selectAudience(name, input, Effect.void), ana);
  return { ...session, site, ana, select };
}

it("restores staff and input through nested site calls and expires the selection on return", async () => {
  let replay: ReturnType<typeof read> | undefined;
  const { desk, select } = await school(async ({ handler, pressedBy }) => {
    const caller = { ...business, pressedBy };
    if (handler === "selection:audience:notices") {
      const { call } = await desk.during(resumeAudience, caller);
      await desk.during(
        Site.use((site) => site.run("job:helper", {})).pipe(Effect.provideService(Call, call)),
      );
      return;
    }
    replay = { handler, pressedBy };
    const resumed = await desk.during(resumeAudience, caller);
    expect(resumed).toMatchObject({
      staff: { id: "ana" },
      input,
      audience: { name },
      call: { onlyReads: true, initiator: { id: "ana" } },
    });
    await expect(
      desk.during(resumeAudience, { ...caller, pressedBy: { ...pressedBy, id: "ben" } }),
    ).rejects.toMatchObject(denied);
    await expect(desk.during(resumeAudience, { ...caller, release: 1 })).rejects.toMatchObject(
      denied,
    );
  });
  await expect(select()).resolves.toEqual({ kind: "custom", recipients: [{ accountId: "one" }] });
  expect(replay?.handler).toBe("selection:job:helper");
  await expect(
    desk.during(resumeAudience, { ...business, pressedBy: replay?.pressedBy ?? null }),
  ).rejects.toMatchObject(denied);
});

it("discards the entire answer when staff assignments change during selection", async () => {
  const { assign, select } = await school(async () => {
    await assign("ana", [perth]);
  });
  await expect(select()).rejects.toMatchObject(denied);
});

it("discards the entire answer when another release goes live", async () => {
  const { desk, site, select } = await school(async () => {
    await desk.release(site);
  });
  await expect(select()).rejects.toMatchObject(denied);
});

it("limits a selector's business list to the initiating member's branches", async () => {
  const { desk, select } = await school(async ({ pressedBy }) => {
    const caller = { ...business, pressedBy };
    const page = {
      collection: "requests",
      language: null,
      where: {},
      withPrivate: false,
      orderBy: [],
      include: [],
      limit: 250,
      isAll: true,
      cursor: null,
    };
    const result = await desk.during(answerSelection("data.list", page), caller);
    expect(result).toMatchObject({
      ok: { items: [{ id: "music" }, { id: "dance" }, { id: "art" }], nextCursor: null },
    });
    await expect(
      desk.during(answerSelection("data.list", { ...page, withPrivate: true }), caller),
    ).rejects.toMatchObject({ code: "invalid" });
  }, "any staff");
  await select();
});

it("opens only the active audience and refuses unrelated business calls", async () => {
  const { desk, select } = await school(async ({ pressedBy }) => {
    const ask = (call: string) =>
      desk.during(answerSelection(call, "audience:notices"), { ...business, pressedBy });
    expect(await ask("audience.open")).toEqual({ ok: { email: "ana@example.com", input } });
    for (const operation of [
      "data.write",
      "data.count",
      "email.send",
      "events.emit",
      "kiln-equipment.pending",
    ])
      await expect(ask(operation)).rejects.toMatchObject(denied);
  });
  await select();
});

it("never runs a selector for a role preview", async () => {
  const { desk, ana } = await school(async () => {
    throw new Error("The site ran in role preview");
  });
  await expect(
    desk.during(selectAudience(name, input, Effect.void), {
      staff: { ...ana.staff, isLooking: true },
    }),
  ).rejects.toMatchObject(denied);
});
