import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { rmSync } from "node:fs";

import { resetStaffPassword, rollback } from "@repo/standalone";

import {
  bundle,
  calendar,
  forms,
  media,
  members,
  onEachHost,
  records,
  refuse,
  seal,
  seats,
  target,
  writeSeats,
} from "./host.ts";

const walks = { title: { type: "text" }, guide: { type: "text" } } as const;

const content = (fields: Record<string, { type: "text" | "number" }>) =>
  calendar({ walks: { publishing: true, fields } });

await onEachHost(
  "the live release keeps the modules that a failed deployment removes",
  async (context, account) => {
    const { publish, open, page, call, operate } = await account(context);
    const bookings = { fields: { guest: { type: "text" } } };
    const weekly = { name: "weekly", cron: "0 9 * * MON", timeZone: "Europe/London" } as const;
    writeSeats();
    await publish(
      seal("calendar", {
        modules: [media, records({ bookings }), seats(8)],
        site: { handlers: [], schedules: [weekly] },
      }),
    );
    await operate("data/bookings.create", {
      key: "first",
      values: { guest: "Ada" },
    });
    // The next site no longer has the module's package.
    rmSync("seats.ts");
    const next = seal("map", { modules: [forms()] });
    const accept = refuse(context, "/schema/begin");
    await assert.rejects(publish(next), /Refused/u);
    accept();
    assert.equal(await page(), "calendar");
    assert.equal(await call("seats/free"), 8);
    assert.equal(await (await operate("seats/total")).json(), 8);
    assert.partialDeepStrictEqual(await (await operate("data/bookings.list", {})).json(), {
      items: [{ guest: "Ada" }],
    });
    const manual = { module: "site", name: "weekly", id: randomUUID() };
    assert.deepEqual(await (await operate("jobs/run", manual)).json(), { started: true });

    await publish(next);
    assert.equal(await page(), "map");
    assert.equal((await operate("seats/total")).status, 404);
    await rollback({ ...bundle, settings: {} }, open);
    assert.equal(await call("seats/free"), 8);
  },
);

await onEachHost(
  "a new version of a module must accept the live release's settings",
  async (context, account) => {
    const { publish, call } = await account(context);
    writeSeats();
    await publish(seal("calendar", { modules: [seats(8)] }));
    writeSeats("rows");
    const next = seal("map", { modules: [{ ...seats(0), options: { rows: 3 } }] });
    await assert.rejects(
      publish(next),
      /The live release still has to run.*Invalid seats settings/su,
    );
    assert.equal(await call("seats/free"), 8);
  },
);

await onEachHost(
  "an older checkout cannot replace the module code that a rollback needs",
  async (context, account) => {
    const { publish, open, page, call } = await account(context);
    writeSeats("capacity", 2);
    await publish(seal("calendar", { modules: [seats(8)] }));
    await publish(seal("map", { modules: [seats(9)] }));
    writeSeats("capacity", 1);
    await assert.rejects(
      publish(seal("list", { modules: [seats(10)] })),
      /The installed module is newer/u,
    );
    rmSync("seats.ts");
    await rollback({ ...bundle, settings: {} }, open);
    assert.equal(await page(), "calendar");
    assert.equal(await call("seats/free"), 8);
  },
);

await onEachHost(
  "visitors keep an interrupted release when the next deployment fails",
  async (context, account) => {
    const { publish, open, page, call } = await account(context);
    writeSeats();
    await publish(seal("calendar", { modules: [content(walks)] }));
    const accept = refuse(context, "/schema/confirm");
    await assert.rejects(
      publish(seal("map", { modules: [content(walks), seats(8)] })),
      /Refused.*Run the command again/su,
    );
    accept();
    const unsafe = { ...walks, title: { type: "number" } } as const;
    await assert.rejects(publish(seal("broken", { modules: [content(unsafe)] })), /walks\.title/u);
    assert.equal(await page(), "map");
    assert.equal(await call("seats/free"), 8);
    await rollback({ ...bundle, settings: {} }, open);
    assert.equal(await page(), "calendar");
  },
);

await onEachHost(
  "visitors can still sign in after a deployment that removes sign-in fails",
  async (context, account) => {
    const { publish, site } = await account(context);
    const settings = { PAKSHI_EMAIL_FROM: "walks@example.com" };
    await publish(seal("members", members), settings);
    const accept = refuse(context, "/schema/begin");
    await assert.rejects(publish(seal("map", { modules: [forms()] }), settings), /Refused/u);
    accept();
    const requested = await fetch(site + "/__pakshi/auth/email-otp/send-verification-otp", {
      method: "POST",
      headers: { origin: site, "Content-Type": "application/json" },
      body: JSON.stringify({ email: "camille@example.com", type: "sign-in" }),
    });
    assert.equal(requested.status, 200, await requested.text());
  },
);

await onEachHost(
  "scripts of an interrupted release survive a failed deployment",
  async (context, account) => {
    const { publish, page } = await account(context);
    await publish(seal("calendar", { modules: [forms()] }));
    let accept = refuse(context, "/schema/confirm");
    await assert.rejects(publish(seal("map", { modules: [forms()] })), /Refused/u);
    accept();
    accept = refuse(context, "/schema/begin");
    await assert.rejects(publish(seal("broken", { modules: [forms()] })), /Refused/u);
    accept();
    await publish(seal("list", { modules: [forms()] }));
    assert.equal(await page("/assets/map-Xb6x2vDt.js"), 'console.log("map")');
  },
);

await onEachHost("staff tools still work after a deployment fails", async (context, account) => {
  const { publish, open } = await account(context);
  await publish(seal("calendar", { modules: [forms()] }));
  const accept = refuse(context, "/schema/begin");
  await assert.rejects(publish(seal("map", { modules: [forms()] })), /Refused/u);
  accept();
  await assert.rejects(
    resetStaffPassword({ ...target, email: "ada@example.com" }, open),
    /current Studio member/u,
  );
});

await onEachHost(
  "a restored module must keep the fields it had before it was removed",
  async (context, account) => {
    const { publish, page, write } = await account(context);
    await publish(seal("calendar", { modules: [forms(), content(walks)] }));
    await write("walks", { guide: "Ada" });
    await publish(seal("news", { modules: [forms()] }));
    const missing = content({ title: { type: "text" } });
    await assert.rejects(
      publish(seal("map", { modules: [forms(), missing] })),
      /walks\.guide disappeared/u,
    );
    assert.equal(await page(), "news");
    await publish(seal("map", { modules: [forms(), content(walks)] }));
    assert.equal(await page(), "map");
  },
);

await onEachHost(
  "deploying the live build again keeps the scripts of the release before it",
  async (context, account) => {
    const { publish, page } = await account(context);
    await publish(seal("calendar", { modules: [forms()] }));
    await publish(seal("map", { modules: [forms()] }));
    await publish(seal("map", { modules: [forms()] }));
    assert.equal(await page("/assets/calendar-Xb6x2vDt.js"), 'console.log("calendar")');
  },
);
