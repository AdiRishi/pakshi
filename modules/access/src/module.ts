import { accounts } from "@repo/accounts/contract";
import { nightly, answerTo, Call, defineModule, doing, Refusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { end, give, has, list, opened } from "./calls.ts";
import { access } from "./contract/index.ts";
import { claimGrants, copyGrants, forgetGrants, whatIsOpen } from "./grants.ts";
import { listHolders } from "./holders.ts";
import {
  compareJob,
  compareLater,
  compareMembers,
  compareMembersLater,
  membersJob,
  recheckReferences,
} from "./members.ts";
import { forgetShared, share, unshare, whatJoiningOpens } from "./shared.ts";
import { migrations } from "./tables.ts";
import { accessThing } from "./thing.ts";
import { compare, compareExpired, compareExpiredJob } from "./union.ts";

const needsAccounts = Effect.gen(function* () {
  if ((yield* Call).release.definition.accounts) return;
  return yield* new Refusal({
    code: "invalid",
    message: "Nobody can have access on a site without accounts.",
    fix: 'Add accounts: { join: "anyone" } to defineSite in src/site.ts.',
  });
});

const withAccounts =
  <Input, Output, E, R>(run: (input: Input) => Effect.Effect<Output, E, R>) =>
  (input: Input) =>
    Effect.andThen(needsAccounts, run(input));

/** What each account may open, and why. */
export const accessModule = defineModule(access, {
  migrations,
  goesLive: recheckReferences,
  handlers: {
    has: withAccounts(has),
    opened,
    holders: withAccounts(listHolders),
    list: withAccounts(list),
    give: withAccounts(give),
    share: withAccounts(share),
    unshare: withAccounts(unshare),
    forget: forgetShared,
    end: withAccounts(end),
  },
  things: { access: accessThing },
  jobs: [
    doing(compareJob, ({ accountId }) => compare(accountId)),
    doing(membersJob, compareMembers),
    doing(compareExpiredJob, () => compareExpired),
  ],
  answers: [
    answerTo(accounts, "claimed", claimGrants),
    answerTo(accounts, "erased", forgetGrants),
    answerTo(accounts, "copied", copyGrants),
    answerTo(accounts, "opens", whatIsOpen),
    answerTo(accounts, "joins", whatJoiningOpens),
    answerTo(accounts, "referencesChanged", ({ subject }) =>
      Effect.gen(function* () {
        if ("account" in subject) yield* yield* compareLater(subject.account);
        else yield* compareMembersLater(subject);
      }),
    ),
  ],
  // Each comparison plans the next one for the moment when something ends. This finds what got lost.
  schedules: (site) => (site.accounts ? [nightly(compareExpiredJob, site)] : []),
});
