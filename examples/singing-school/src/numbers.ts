import { money, type RecordOf } from "pakshi";

import { site } from "./site";
import { hoursAfter } from "./when";

const DAYS_WITHOUT_PRACTICE = 21;

type LedgerLine = RecordOf<typeof site.data.ledger>;

/** `month` is a month in Chennai, as "2027-01". */
export async function readMonth(month: string) {
  const [year = 0, number = 0] = month.split("-").map(Number);
  const nextMonth = new Date(Date.UTC(year, number)).toISOString().slice(0, 7);
  const at = { gte: site.at(`${month}-01`, "00:00"), lt: site.at(`${nextMonth}-01`, "00:00") };

  const lines: LedgerLine[] = [];
  for await (const line of site.data.ledger.all({ where: { at } })) lines.push(line);
  const of = (kind: LedgerLine["kind"]) => lines.filter((line) => line.kind === kind);
  const rupees = (some: LedgerLine[]) =>
    some.reduce((sum, line) => (line.rupees ? money.add(sum, line.rupees) : sum), money(0, "INR"));
  const pounds = (some: LedgerLine[]) =>
    some.reduce((sum, line) => (line.pounds ? money.add(sum, line.pounds) : sum), money(0, "GBP"));

  const [came, went] = await Promise.all([
    site.data.memberMoves.count({ where: { at, move: "Came" } }),
    site.data.memberMoves.count({ where: { at, move: "Went" } }),
  ]);
  return {
    month,
    came,
    went,
    rupeesIn: rupees(of("In")),
    rupeesBack: rupees(of("Back")),
    poundsIn: pounds(of("In")),
    poundsBack: pounds(of("Back")),
  };
}

/** Students with a course who opened no lesson and sent no homework for three weeks. */
export async function listQuietStudents() {
  const since = hoursAfter(site.now(), -24 * DAYS_WITHOUT_PRACTICE);
  const active = new Set<string>();
  for await (const { accountId } of site.data.progress.all({
    where: { updatedAt: { gte: since } },
  }))
    active.add(accountId);
  for await (const { accountId } of site.data.homework.all({
    where: { createdAt: { gte: since } },
  }))
    active.add(accountId);

  const quiet = [];
  for await (const { account, grants } of site.access.holders("courses")) {
    if (active.has(account.id) || grants[0].since > since) continue;
    const { items } = await site.data.progress.list({
      where: { accountId: account.id },
      orderBy: { updatedAt: "desc" },
      limit: 1,
    });
    quiet.push({
      name: account.name ?? account.email,
      email: account.email,
      lastPractice: items[0]?.updatedAt ?? null,
    });
  }
  return quiet;
}
