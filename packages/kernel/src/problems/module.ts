import type { Permission } from "@repo/definition";
import { tellAt, tellJob } from "@repo/module/host";
import {
  Call,
  Database,
  doing,
  type EmailKind,
  type Jobs,
  mayDo,
  type Module,
  nightly,
  type Refusal,
  rowsOf,
  Studio,
} from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { findProblems } from "../attention/problems.ts";
import { problemsEmail } from "./email.ts";

/**
 * Sends an email to all of the staff who want them. `factsFor` gives `null` for somebody who doesn't
 * get this one. The kernel knows no other module, so whoever joins them brings it.
 */
export type TellStaff<Services> = <Facts>(
  kind: EmailKind<Facts, Call | Studio>,
  factsFor: (reader: { readonly permissions: readonly Permission[] | null }) => Facts | null,
  once: string,
) => Effect.Effect<void, Refusal, Services | Call>;

const betweenEmails = 3_600_000;
/** An hour less than a day, because the nightly job doesn't start at the same minute each time. */
const betweenTheSame = 23 * 3_600_000;

const readTold = rowsOf(Schema.Struct({ kind: Schema.String, at: Schema.Int }));

const tell = <Services, Sending>(
  modules: readonly Module<Services>[],
  tellStaff: TellStaff<Sending>,
) =>
  Effect.gen(function* () {
    const { definition } = (yield* Call).release;
    if (!definition.email) return;
    const { sql } = yield* Database;
    const now = yield* Clock.currentTimeMillis;
    const rows = yield* readTold(sql`SELECT kind, at FROM pakshi_problems_told`);
    const told = new Map(rows.map(({ kind, at }) => [kind, at]));
    const last = Math.max(0, ...told.values());
    const news = (yield* findProblems(modules)).flatMap((problem) => {
      const before = told.get(problem.kind) ?? 0;
      const dueAt = Math.max(last + betweenEmails, before + betweenTheSame);
      return problem.at > before ? [{ problem, dueAt }] : [];
    });
    const due = news.flatMap(({ problem, dueAt }) => (dueAt <= now ? [problem] : []));
    const heard = new Set<string>();
    if (due.length) {
      const page = (yield* Studio).linkTo("/");
      yield* tellStaff(
        problemsEmail,
        ({ permissions }) => {
          const all = due.filter(({ needs }) => mayDo(permissions && { permissions }, needs));
          for (const { kind } of all) heard.add(kind);
          return all.length ? { site: definition.name, all, page } : null;
        },
        `problems:${last}`,
      );
    }
    for (const kind of heard)
      yield* sql`INSERT INTO pakshi_problems_told (kind, at) VALUES (${kind}, ${now})
        ON CONFLICT (kind) DO UPDATE SET at = excluded.at`;
    const later = news.flatMap(({ dueAt }) => (dueAt > now ? [dueAt] : []));
    if (later.length) yield* tellAt(Math.min(...later));
  });

/**
 * Tells staff by email what they would only see on Studio's first page. Whoever writes down a problem
 * asks for it with `tellSoon`, and once a night it looks for what else went wrong.
 */
export const problemsModule = <Services, Sending>(
  modules: readonly Module<Services>[],
  tellStaff: TellStaff<Sending>,
): Module<Services | Sending | Database | Jobs | Studio> => ({
  id: "problems",
  migrations: [],
  work: [doing(tellJob, () => tell(modules, tellStaff))],
  schedules: (site) => [nightly(tellJob, site)],
  emails: [problemsEmail],
});
