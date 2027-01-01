import { job } from "@repo/module/contract";
import { dispatcherOf, runHandler, saveOutgoing } from "@repo/module/host";
import {
  ask,
  Call,
  CurrentWork,
  Database,
  doing,
  Jobs,
  Modules,
  RetryJob,
  Site,
  type SiteStorage,
  Studio,
} from "@repo/module/runtime";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import { assert, expect, it } from "vitest";

import { attention, jobs as recovery } from "../../src/contract.ts";
import {
  type Taken,
  attentionModule,
  siteModule,
  activateRelease,
  addRelease,
  findRelease,
  isOfLaterRelease,
  leaveToRelease,
  listGivenUp,
  pretendReceivers,
  releaseOf,
  runTaken,
  tick,
  webhooksModule,
  whenLiveOf,
} from "../../src/index.ts";
import {
  confirm,
  inbox,
  notify,
  problems,
  retry,
  runQueue,
  school,
  take,
  takeOne,
  withQueue,
} from "../queue.ts";
import { full, openRegister } from "../register.ts";
import { schedules } from "../schedules.ts";
import { inObject } from "../site-object.ts";

it(
  "saves a class booking and its confirmation together and neither for a full class",
  withQueue(function* () {
    const { batch } = yield* Database;
    const jobs = yield* Jobs;
    const register = yield* openRegister;
    const book = Effect.fnUntraced(
      function* (student: string) {
        yield* batch([
          register.book(student),
          yield* jobs.save(confirm, { student }),
          register.capacity(1),
        ]);
      },
      Effect.catchTag("RuleBroken", () => full),
    );
    yield* book("Mira");
    expect(yield* Effect.result(book("Ben"))).toMatchObject({ failure: { code: "full" } });
    const mail = inbox();
    yield* mail.deliver;
    expect(yield* register.students).toEqual(["Mira"]);
    expect(mail.received).toEqual(["Mira"]);
  }),
);

const retryDelays = [20, 40, 80, 160, 320, 640, 1280, 2560, 5120, 10240];
const offline = Effect.die(new Error("Mail is unavailable."));

it(
  "shows staff a temporary failure until the confirmation succeeds on a later attempt",
  withQueue(function* () {
    yield* notify("Ana");
    yield* runTaken(yield* takeOne, () => offline);
    expect(yield* problems).toMatchObject([{ section: "problem" }]);
    expect(yield* listGivenUp).toEqual([]);
    yield* TestClock.adjust("20 seconds");
    yield* runTaken(yield* takeOne, () => offline);
    yield* TestClock.adjust("39 seconds");
    expect(yield* take).toEqual([]);
    yield* TestClock.adjust("1 second");
    const mail = inbox();
    yield* mail.deliver;
    expect(mail.received).toEqual(["Ana"]);
    expect(yield* problems).toEqual([]);
  }),
);

it(
  "lets staff retry an exhausted confirmation using the original log reference",
  withQueue(function* () {
    yield* notify("Ana");
    let request: string | undefined;
    yield* runTaken(yield* takeOne, () =>
      Effect.gen(function* () {
        request = (yield* CurrentWork)?.request;
        return yield* offline;
      }),
    );
    for (const seconds of retryDelays) {
      expect(yield* listGivenUp).toEqual([]);
      yield* TestClock.adjust(seconds * 1000);
      yield* runTaken(yield* takeOne, () => offline);
    }
    assert.isDefined(request);
    expect(yield* listGivenUp).toMatchObject([{ what: "classes.confirm", request }]);
    yield* TestClock.adjust("1 day");
    expect(yield* take).toEqual([]);
    yield* retry;
    const mail = inbox();
    yield* mail.deliver;
    expect(mail.received).toEqual(["Ana"]);
    expect(yield* problems).toEqual([]);
  }),
);

const failed = (key: string) => ({ key, error: "Offline", says: null, canRunAgain: true });

it(
  "shows staff their own confirmations even when other courses and handlers fail more recently",
  withQueue(function* () {
    const jobs = yield* Jobs;
    const course = job("classes.remind", { course: Schema.String });
    const reminders = attentionModule([
      siteModule,
      {
        id: "classes",
        migrations: [],
        work: [doing(course, () => Effect.void)],
        explainJob: (_, payload) => {
          const { course: title } = Schema.decodeUnknownSync(course.payloadSchema)(payload);
          return { needs: title === "Clay" ? "settings.edit" : "people.edit", title };
        },
      },
    ]);
    yield* jobs.giveUp(course, { course: "Clay" }, failed("clay"));
    yield* TestClock.adjust(1);
    yield* jobs.giveUp(course, { course: "Glass" }, failed("glass"));
    const view = Modules.layer([reminders], { areAll: false });
    const list = problems.pipe(Effect.provide(view));
    const own = yield* list;
    expect(own).toMatchObject([{ title: "Clay", at: 0 }]);
    yield* TestClock.adjust(1);
    for (let i = 0; i < 25; i++)
      yield* jobs.giveUp(runHandler, { handler: "job:report" + i, input: {} }, failed(String(i)));
    const first = yield* list;
    const after = first.find((item) => item.nextFailures)?.nextFailures;
    assert.isDefined(after);
    const next = yield* ask(attention, "list", { after }).pipe(Effect.provide(view));
    expect(next).toContainEqual(own[0]);
    const call = yield* Call;
    assert.isNotNull(call.staff);
    const restricted = { ...call.staff, permissions: ["people.edit"] } as const;
    const visible = yield* list.pipe(Effect.provideService(Call, { ...call, staff: restricted }));
    expect(visible).toMatchObject([{ title: "Glass", count: 1 }]);
    expect(JSON.stringify(visible)).not.toContain("clay");
  }),
);

it(
  "reaches each tied handler failure once and keeps the last one visible after a retry",
  withQueue(function* () {
    const jobs = yield* Jobs;
    const notices = attentionModule([
      siteModule,
      {
        id: "classes",
        migrations: [],
        attention: Effect.succeed([
          {
            section: "next",
            title: "Term starts",
            needs: "settings.edit",
            at: 1,
            count: null,
            by: null,
            opens: null,
          },
        ]),
      },
    ]);
    const view = Modules.layer([notices], { areAll: false });
    const reports = Array.from({ length: 101 }, (_, i) => "report" + i);
    for (const name of reports)
      yield* jobs.giveUp(runHandler, { handler: "job:" + name, input: {} }, failed(name));
    const pages = Effect.gen(function* () {
      let page = yield* problems;
      const all = [page];
      let after = page.find((item) => item.nextFailures)?.nextFailures;
      while (after) {
        page = yield* ask(attention, "list", { after });
        all.push(page);
        after = page.find((item) => item.nextFailures)?.nextFailures;
      }
      return all;
    }).pipe(Effect.provide(view));
    const expected = ["Term starts", ...reports.map((name) => `"${name}" failed`)];
    const before = yield* pages;
    expect(before.length).toBeGreaterThan(1);
    expect(before[0]).toContainEqual(expect.objectContaining({ title: "Term starts" }));
    const listed = before.flat();
    expect(listed.map(({ title }) => title).sort()).toEqual(expected.toSorted());

    const selected = before[0]?.find((item) => item.failedJobs);
    assert.isDefined(selected?.failedJobs);
    yield* ask(recovery, "run_again", { ids: selected.failedJobs.ids }).pipe(Effect.provide(view));
    const refreshed = (yield* pages).flat();
    expect(refreshed).toContainEqual(listed.at(-1));
    expect(refreshed.map(({ title }) => title).sort()).toEqual(
      expected.filter((title) => title !== selected.title).sort(),
    );
  }),
);

it(
  "retries only the displayed batch and leaves later arrivals for a separate decision",
  withQueue(function* () {
    const jobs = yield* Jobs;
    const fail = (student: string) => jobs.giveUp(confirm, { student }, failed(student));
    for (let i = 0; i < 60; i++) {
      yield* fail("Student " + i);
      yield* TestClock.adjust(1);
    }
    const [group] = yield* problems;
    assert.isDefined(group?.failedJobs);
    expect(group.count).toBe(60);
    expect(group.failedJobs.ids).toHaveLength(50);
    expect(yield* listGivenUp).toMatchObject([{ count: 60, since: 0, at: 59 }]);
    yield* fail("New arrival");
    yield* ask(recovery, "run_again", { ids: group.failedJobs.ids });
    const mail = inbox();
    for (let i = 0; i < 5; i++) yield* mail.deliver;
    expect(mail.received).toHaveLength(50);
    expect(mail.received).toContain("Student 59");
    expect(mail.received).not.toContain("Student 0");
    expect(mail.received).not.toContain("New arrival");
    expect(yield* listGivenUp).toMatchObject([{ count: 11, at: 60 }]);
    const [rest] = yield* problems;
    assert.isDefined(rest?.failedJobs);
    yield* ask(recovery, "dismiss", { ids: rest.failedJobs.ids });
    expect(yield* problems).toEqual([]);
  }),
);

it(
  "refuses a stale batch when a new failure replaces a confirmation under the same key",
  withQueue(function* () {
    const jobs = yield* Jobs;
    yield* jobs.giveUp(confirm, { student: "Ana" }, failed("seat"));
    yield* jobs.giveUp(confirm, { student: "Mira" }, failed("other"));
    const [before] = yield* problems;
    assert.isDefined(before?.failedJobs);
    yield* jobs.giveUp(confirm, { student: "Ben" }, failed("seat"));
    for (const action of ["run_again", "dismiss"] as const)
      expect(
        yield* Effect.result(ask(recovery, action, { ids: before.failedJobs.ids })),
      ).toMatchObject({
        failure: { code: "not_found" },
      });
    yield* retry;
    const mail = inbox();
    yield* mail.deliver;
    expect(mail.received.toSorted()).toEqual(["Ben", "Mira"]);
  }),
);

it(
  "retries a crashed job on schedule even if the error has an unrelated deadline",
  withQueue(function* () {
    yield* notify("Mira");
    yield* runTaken(yield* takeOne, () =>
      Effect.die(Object.assign(new Error("Request failed"), { againAt: 86_400_000 })),
    );
    yield* TestClock.adjust("20 seconds");
    const mail = inbox();
    yield* mail.deliver;
    expect(mail.received).toEqual(["Mira"]);
  }),
);

it(
  "waits for each provider deadline without exhausting retries or reusing attempts",
  withQueue(function* () {
    yield* notify("Mira");
    for (let day = 1; day <= 12; day++) {
      const againAt = day * 86_400_000;
      const limited = doing(confirm, () => new RetryJob({ message: "Daily limit", againAt }));
      yield* runTaken(yield* takeOne, dispatcherOf([], [limited]).run);
      yield* TestClock.setTime(againAt - 1);
      expect(yield* take).toEqual([]);
      yield* TestClock.setTime(againAt);
    }
    const next = yield* takeOne;
    expect(next.attempts).toBe(13);
    const mail = inbox();
    yield* runTaken(next, mail.send);
    expect(mail.received).toEqual(["Mira"]);
    expect(yield* problems).toEqual([]);
  }),
);

const reclaim = Effect.gen(function* () {
  yield* TestClock.adjust("1 minute");
  assert.isEmpty(yield* take);
  yield* TestClock.adjust("20 seconds");
  return yield* takeOne;
});

it(
  "retries an interrupted confirmation once and ignores the abandoned claim",
  withQueue(function* () {
    yield* notify("Ana");
    const original = yield* takeOne;
    yield* TestClock.adjust("59 seconds");
    expect(yield* take).toEqual([]);
    yield* TestClock.adjust("1 second");
    expect(yield* take).toEqual([]);
    yield* TestClock.adjust("20 seconds");
    const next = yield* takeOne;
    const mail = inbox();
    yield* runTaken(original, mail.send);
    expect(mail.received).toEqual([]);
    yield* runTaken(next, mail.send);
    expect(mail.received).toEqual(["Ana"]);
    expect(yield* problems).toEqual([]);
  }),
);

it(
  "stops restarting repeatedly interrupted work and leaves it for staff",
  withQueue(function* () {
    yield* notify("Mira");
    for (const seconds of retryDelays) {
      yield* takeOne;
      yield* TestClock.adjust("1 minute");
      expect(yield* take).toEqual([]);
      yield* TestClock.adjust(seconds * 1000);
    }
    yield* takeOne;
    yield* TestClock.adjust("1 minute");
    const mail = inbox();
    yield* mail.deliver;
    expect(mail.received).toEqual([]);
    expect(yield* listGivenUp).toMatchObject([{ what: "classes.confirm" }]);
    yield* retry;
    yield* mail.deliver;
    expect(mail.received).toEqual(["Mira"]);
  }),
);

it(
  "delivers all other confirmations when one repeatedly interrupts the entire batch",
  withQueue(function* () {
    const students = ["Ana", "Ben", "Cam", "Dev", "Eve", "Fay", "Gus", "Han", "Ivy"];
    yield* notify("Jo");
    for (const student of students) yield* notify(student);
    const interrupted = yield* take;
    expect(interrupted).toHaveLength(10);
    const mail = inbox();
    yield* TestClock.adjust("1 minute");
    expect(yield* take).toEqual([]);
    yield* TestClock.adjust("20 seconds");
    const read = Schema.decodeUnknownSync(confirm.payloadSchema);
    for (const _ of interrupted) {
      const batch = yield* take;
      if (batch.some(({ payload }) => read(payload).student === "Jo")) {
        yield* TestClock.adjust("1 minute");
      } else {
        for (const job of batch) yield* runTaken(job, mail.send);
      }
    }
    expect(mail.received.sort()).toEqual(students);
  }),
);

it(
  "keeps sending confirmations while a site's interrupted job is running again",
  withQueue(function* () {
    const jobs = yield* Jobs;
    for (const handler of ["job:register", "job:attendance"])
      yield* jobs.send(runHandler, { handler, input: {} });
    expect(yield* take).toHaveLength(2);
    yield* TestClock.adjust("1 minute");
    expect(yield* take).toEqual([]);
    yield* TestClock.adjust("20 seconds");
    expect((yield* takeOne).name).toBe("site.run");
    yield* notify("Ana");
    const mail = inbox();
    yield* mail.deliver;
    expect(mail.received).toEqual(["Ana"]);
  }),
);

it(
  "delivers a private code while normal slots are full and keeps it out of the public payload",
  withQueue(function* () {
    for (let i = 0; i < 11; i++) yield* notify("Student " + i);
    expect(yield* take).toHaveLength(10);
    const signIn = job("accounts.code", { code: Schema.String });
    const codes: string[] = [];
    const handler = doing(signIn, ({ code }) => Effect.sync(() => void codes.push(code)));
    const jobs = yield* Jobs;
    yield* jobs.saveSecret(signIn, { code: "482915" }, { recipient: "Mira" });
    const code = yield* takeOne;
    expect(code.payload).toEqual({ recipient: "Mira" });
    expect(code.secret).not.toContain('"482915"');
    yield* runTaken(code, dispatcherOf([], [handler]).run);
    expect(codes).toEqual(["482915"]);
    yield* jobs.saveSecret(signIn, { code: "829114" }, { recipient: "Ben" });
    yield* runTaken(yield* takeOne, () => full);
    expect(yield* problems).toMatchObject([{ failedJobs: { canRunAgain: false } }]);
  }),
);

it(
  "keeps a private invitation out of the failure notice when its public payload is null",
  withQueue(function* () {
    const invite = job("classes.invite", { email: Schema.String });
    const work = [doing(invite, () => full)];
    const notices = attentionModule([
      {
        id: "classes",
        migrations: [],
        work,
        explainJob: (_, payload) => ({
          needs: "settings.edit",
          title:
            payload === null
              ? "Private invitation failed"
              : `Could not invite ${Schema.decodeUnknownSync(invite.payloadSchema)(payload).email}`,
        }),
      },
    ]);
    yield* (yield* Jobs).saveSecret(invite, { email: "mira@example.com" }, null);
    yield* runTaken(yield* takeOne, dispatcherOf([], work).run);
    const view = Modules.layer([notices], { areAll: false });
    expect(yield* problems.pipe(Effect.provide(view))).toMatchObject([
      { title: "Private invitation failed", failedJobs: { canRunAgain: false } },
    ]);
  }),
);

const queueParcel = Effect.fnUntraced(function* (webhook: string, id: string) {
  yield* Effect.all(yield* saveOutgoing({ webhook, id, event: null, data: { parcel: id } }));
});

it(
  "gives the free receiver slot to the oldest message even when another awaits a release",
  withQueue(function* () {
    yield* pretendReceivers({ ...school, webhooks: { "warehouse-1": { events: [] } } });
    yield* queueParcel("warehouse-1", "paused");
    yield* leaveToRelease(yield* takeOne);
    yield* queueParcel("warehouse-1", "running");
    yield* takeOne;
    yield* queueParcel("warehouse-1", "first");
    yield* TestClock.adjust("1 second");
    yield* queueParcel("warehouse-1", "later");
    expect((yield* takeOne).payload).toMatchObject({ id: "first" });
    expect(yield* take).toEqual([]);
  }),
);

it(
  "delivers to another receiver while one warehouse has filled its own slots",
  withQueue(function* () {
    yield* pretendReceivers({
      ...school,
      webhooks: { slow: { events: [] }, quick: { events: [] } },
    });
    for (const id of ["a", "b", "c"]) yield* queueParcel("slow", id);
    expect(yield* take).toHaveLength(2);
    yield* notify("Mira");
    const mail = inbox();
    yield* mail.deliver;
    expect(mail.received).toEqual(["Mira"]);
    yield* queueParcel("quick", "tea");
    const next = yield* takeOne;
    const arrivals: Schema.Json[] = [];
    const send = dispatcherOf([], webhooksModule.work);
    yield* runTaken(next, send.run).pipe(
      Effect.provideService(Site, {
        address: "https://school.example",
        run: (_, input) => {
          arrivals.push(input);
          return Effect.succeed({ status: 204, answer: "", problem: null, after: null });
        },
      }),
      Effect.provide(Studio.layer("https://school.example")),
    );
    expect(arrivals).toMatchObject([
      { address: "https://quick.example/", data: { parcel: "tea" } },
    ]);
    expect(yield* take).toEqual([]);
  }),
);

it(
  "skips a superseded confirmation without losing the other class's booking",
  withQueue(function* () {
    yield* notify("Ana", "wheel");
    const original = yield* takeOne;
    yield* notify("Ben", "wheel");
    yield* notify("Cam", "glazing");
    const mail = inbox();
    yield* runTaken(original, mail.send);
    yield* mail.deliver;
    expect(mail.received.sort()).toEqual(["Ben", "Cam"]);
    expect(yield* problems).toEqual([]);
  }),
);

it(
  "keeps the next register update and clears the alert when a retry schedules it",
  withQueue(function* () {
    yield* notify("Ana", "register");
    yield* runTaken(yield* takeOne, () => offline);
    yield* TestClock.adjust("20 seconds");
    yield* runTaken(yield* takeOne, () => notify("Ben", "register").pipe(Effect.orDie));
    expect(yield* problems).toEqual([]);
    const mail = inbox();
    yield* mail.deliver;
    expect(mail.received).toEqual(["Ben"]);
  }),
);

it(
  "lets staff retry a failed replacement after the original finishes late",
  withQueue(function* () {
    yield* notify("Ana", "register");
    const replace = Effect.gen(function* () {
      yield* notify("Ben", "register");
      yield* runTaken(yield* takeOne, () => full);
    }).pipe(Effect.orDie);
    yield* runTaken(yield* takeOne, () => replace);
    yield* retry;
    const mail = inbox();
    yield* mail.deliver;
    expect(mail.received).toEqual(["Ben"]);
  }),
);

it(
  "keeps a newer claim when the first handler finishes after losing its lease",
  withQueue(function* () {
    yield* notify("Mira");
    let retryClaim: Taken | undefined;
    // Only the restarted object sees time advance. The old handler cannot renew its lease.
    const restart = Effect.gen(function* () {
      retryClaim = yield* reclaim;
    }).pipe(Effect.provide(TestClock.layer()), Effect.orDie);
    yield* runTaken(yield* takeOne, () => restart);
    assert.isDefined(retryClaim);
    yield* runTaken(retryClaim, () => full);
    expect(yield* listGivenUp).toMatchObject([{ what: "classes.confirm" }]);
  }),
);

it(
  "retries the replacement even when its first attempt was interrupted",
  withQueue(function* () {
    yield* notify("Ana", "register");
    yield* runTaken(yield* takeOne, () => full);
    yield* notify("Ben", "register");
    yield* takeOne;
    yield* runTaken(yield* reclaim, () => full);
    yield* retry;
    const mail = inbox();
    yield* mail.deliver;
    expect(mail.received).toEqual(["Ben"]);
  }),
);

it("recovers a confirmation if storage fails while committing its refusal", () =>
  inObject((storage) => {
    const interrupted = new Error("Object stopped before commit");
    let stop = false;
    const unreliable: SiteStorage = {
      sql: storage.sql,
      transactionSync: (work) =>
        storage.transactionSync(() => {
          const result = work();
          if (stop) throw interrupted;
          return result;
        }),
    };
    return runQueue(unreliable, function* () {
      yield* notify("Ana");
      const result = yield* Effect.exit(
        runTaken(yield* takeOne, () => {
          stop = true;
          return full;
        }),
      );
      stop = false;
      assert(Exit.isFailure(result));
      expect(Cause.squash(result.cause)).toBe(interrupted);
      expect(yield* problems).toEqual([]);
      const mail = inbox();
      yield* runTaken(yield* reclaim, mail.send);
      expect(mail.received).toEqual(["Ana"]);
    });
  }));

it(
  "forgets failures after 30 days, except of jobs that staff have to settle",
  withQueue(function* () {
    const jobs = yield* Jobs;
    const certificate = job("classes.certificate", { student: Schema.String });
    yield* jobs.giveUp(confirm, { student: "Ana" }, failed("ana"));
    yield* jobs.giveUp(certificate, { student: "Ben" }, failed("ben"));
    yield* jobs.giveUp(confirm, { student: "Mira" }, failed("mira"));
    const { sql } = yield* Database;
    // A restore leaves a delivery like this until somebody has checked it.
    yield* sql`UPDATE pakshi_jobs_failed SET status = 'unconfirmed' WHERE payload ->> 'student' = 'Mira'`;
    const left = Effect.map(listGivenUp, (all) => all.map(({ what, count }) => [what, count]));

    yield* TestClock.adjust("29 days");
    yield* tick([], [certificate]);
    expect(yield* left).toEqual(
      expect.arrayContaining([
        ["classes.confirm", 2],
        ["classes.certificate", 1],
      ]),
    );
    yield* TestClock.adjust("70 days");
    yield* tick([], [certificate]);
    expect(yield* left).toEqual([
      ["classes.certificate", 1],
      ["classes.confirm", 1],
    ]);
  }),
);

const daily = {
  name: "reminder",
  job: confirm._tag,
  payload: { student: "Mira" },
  cron: "0 9 * * *",
  timeZone: "Asia/Kolkata",
};

it(
  "delivers once at nine in Kolkata even when two schedulers wake together",
  withQueue(function* () {
    yield* TestClock.setTime(Date.parse("2027-01-01T00:00:00Z"));
    yield* tick([daily]);
    const mail = inbox();
    yield* TestClock.setTime(Date.parse("2027-01-01T03:29:59Z"));
    yield* tick([daily]);
    yield* mail.deliver;
    expect(mail.received).toEqual([]);
    yield* TestClock.adjust("1 second");
    yield* Effect.all([tick([daily]), tick([daily])], { concurrency: "unbounded" });
    yield* mail.deliver;
    yield* tick([daily]);
    yield* mail.deliver;
    expect(mail.received).toEqual(["Mira"]);
  }),
);

it(
  "runs a London reminder across the clock change even when another schedule is invalid",
  withQueue(function* () {
    const wanted = [
      { ...daily, name: "typo", cron: "daily" },
      { ...daily, timeZone: "Europe/London" },
    ];
    yield* TestClock.setTime(Date.parse("2027-03-27T08:59:00Z"));
    yield* tick(wanted);
    for (const at of ["2027-03-27T09:00:00Z", "2027-03-28T08:00:00Z"]) {
      const mail = inbox();
      yield* TestClock.setTime(Date.parse(at) - 1);
      yield* tick(wanted);
      yield* mail.deliver;
      expect(mail.received).toEqual([]);
      yield* TestClock.setTime(Date.parse(at));
      yield* tick(wanted);
      yield* mail.deliver;
      expect(mail.received).toEqual(["Mira"]);
    }
  }),
);

it(
  "delivers each supported schedule once after missing several years",
  withQueue(function* () {
    const report = job("school.report", { cron: Schema.String });
    const wanted = schedules.map((cron, index) => ({
      ...daily,
      name: `report${index}`,
      cron,
      job: report._tag,
      payload: { cron },
    }));
    yield* TestClock.setTime(Date.parse("2027-01-01T00:00:00Z"));
    yield* tick(wanted);
    yield* TestClock.setTime(Date.parse("2031-01-01T00:00:00Z"));
    yield* tick(wanted);
    const reports: string[] = [];
    const send = doing(report, ({ cron }) => Effect.sync(() => void reports.push(cron)));
    const dispatch = dispatcherOf([], [send]);
    for (let batch = yield* take; batch.length; batch = yield* take)
      for (const job of batch) yield* runTaken(job, dispatch.run);
    expect(reports.sort()).toEqual(schedules.toSorted());
  }),
);

it(
  "runs waiting work on the rollback but keeps later submissions on the newer release",
  withQueue(function* () {
    const first = yield* addRelease(school);
    yield* activateRelease(first);
    const second = yield* addRelease({ ...school, name: "Summer School" });
    yield* activateRelease(second);
    const summer = { ...(yield* Call), release: yield* findRelease(second) };
    yield* notify("Mira").pipe(Effect.provideService(Call, summer));
    yield* activateRelease(first);
    const waiting = yield* takeOne;
    expect(yield* isOfLaterRelease(waiting)).toBe(true);
    expect(yield* releaseOf(waiting)).toBeNull();

    yield* notify("Ben").pipe(Effect.provideService(Call, summer));
    expect(yield* releaseOf(yield* takeOne)).toBe(second);
  }),
);

it(
  "retries a module's launch work only for an activated release",
  withQueue(function* () {
    const published: string[] = [];
    let down = true;
    const hooks = whenLiveOf([
      {
        id: "register",
        migrations: [],
        whenLive: ({ name }) => (down ? offline : Effect.sync(() => void published.push(name))),
      },
    ]);
    const release = yield* addRelease(school);
    const follow = yield* hooks.save(undefined);
    expect(yield* Effect.result(activateRelease(7, follow))).toMatchObject({
      failure: { code: "not_found" },
    });
    expect(yield* take).toEqual([]);
    yield* activateRelease(release, follow);
    yield* runTaken(yield* takeOne, (_, payload) => hooks.run(payload));
    expect(yield* problems).toMatchObject([{ section: "problem" }]);
    down = false;
    yield* TestClock.adjust("20 seconds");
    yield* runTaken(yield* takeOne, (_, payload) => hooks.run(payload));
    expect(published).toEqual(["Clay School"]);
    expect(yield* problems).toEqual([]);
  }),
);

it(
  "delays the next attempt when the provider deadline has already passed",
  withQueue(function* () {
    yield* TestClock.setTime(1000);
    yield* notify("Mira");
    const limited = doing(confirm, () => new RetryJob({ message: "Daily limit", againAt: 999 }));
    yield* runTaken(yield* takeOne, dispatcherOf([], [limited]).run);
    expect(yield* take).toHaveLength(0);
  }),
);
