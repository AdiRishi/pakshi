import { countsOpen } from "@repo/cloud-contract/limits";
import { usageDays } from "@repo/definition/wire";
import { Facts, Notice, Section, SelectField, useUi } from "@repo/ui";
import { getRouteApi, isNotFound, isRedirect, Link, useRouter } from "@tanstack/react-router";
import { useState } from "react";

import { readProjectLimits } from "../../pages/project-limits";
import { openInstallationUsage } from "../../pages/usage";
import { useWords } from "../../words";
import { useSiteLink } from "../frame/frame";
import { Page } from "../frame/page";
import { Row, Rows } from "../frame/rows";
import { words as frameWords } from "../frame/words";
import { audioWords, searchWords, mailWords } from "../installation/search-words";
import { storageWords } from "../installation/storage-words";
import { workflowWords } from "../installation/workflow-words";
import { Billing } from "./billing";
import { ProjectLimits, SiteCapacity } from "./project-limits";
import { InstallationTraffic, SiteTraffic } from "./traffic";
import { words } from "./words";

const installation = getRouteApi("/_app/installation_/usage");
const site = getRouteApi("/_app/sites/$name/usage");
type Report = NonNullable<Site["report"]>;
type Meter = Report["meters"][number];
type Batch = Awaited<ReturnType<typeof openInstallationUsage>>;
type Site = Pick<Batch["items"][number], "name" | "organization" | "report">;
const periods = ["today", "latest", "previous"] as const;
type Time = (at: number) => string;
type Order = "today" | "latest" | "change";

export function InstallationUsage() {
  const text = useWords(words);
  const frame = useWords(frameWords);
  const [first, initialLimits] = installation.useLoaderData();
  const { days } = installation.useLoaderDeps();
  const navigate = installation.useNavigate();
  const router = useRouter();
  const [loaded, setLoaded] = useState<{
    first: Batch;
    page: Batch;
    limits: typeof initialLimits;
    failed: boolean;
  }>();
  const [order, setOrder] = useState<Order>("latest");
  const [busy, setBusy] = useState(false);
  const current = loaded?.first === first ? loaded : undefined;
  const page = current?.page ?? first;
  const limits = current?.limits ?? initialLimits;
  const read = async (cursor: string | null) => {
    setBusy(true);
    try {
      const [next, updated] = await Promise.all([
        openInstallationUsage({ days, cursor }),
        cursor ? limits : readProjectLimits(),
      ]);
      const items = cursor ? [...page.items, ...next.items] : next.items;
      // A request after UTC midnight belongs to a different pair of periods.
      const open = new Set(items.flatMap(({ report }) => (report ? [report.today] : [])));
      if (open.size > 1 || next.grant !== page.grant || next.deployment !== page.deployment)
        return router.invalidate();
      setLoaded({
        first,
        page: { ...(cursor ? page : next), items, nextCursor: next.nextCursor },
        limits: updated,
        failed: false,
      });
    } catch (error) {
      if (isNotFound(error) || isRedirect(error)) return router.invalidate();
      setLoaded({ first, page, limits, failed: true });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Page
      title={frame.usage}
      back={{ label: frame.installation, link: <Link to="/installation" /> }}
      actions={[{ label: text.refresh, isDisabled: busy, onAction: () => read(null) }]}
    >
      <div className="flex flex-wrap gap-3">
        <Period days={days} change={(days) => navigate({ search: { days } })} />
        <SelectField<Order>
          label={text.sort}
          value={order}
          choices={[
            { value: "latest", label: text.first },
            { value: "change", label: text.increase },
            { value: "today", label: text.current },
          ]}
          onChange={(value) => value && setOrder(value)}
        />
      </div>
      {current?.failed && <Notice tone="waiting">{text.failed}</Notice>}
      <ProjectLimits current={limits} refresh={() => read(null)} />
      <InstallationTraffic page={page} />
      {page.billing && <Billing billing={page.billing} days={days} />}
      {page.nextCursor && (
        <Notice
          tone="waiting"
          actions={[{ label: text.more, isDisabled: busy, onAction: () => read(page.nextCursor) }]}
        >
          {text.limited(page.items.length)}
        </Notice>
      )}
      {page.items.length ? (
        <Measurements items={page.items} order={order} days={days} />
      ) : (
        <p>{text.noSites}</p>
      )}
    </Page>
  );
}

export function SiteUsage() {
  const text = useWords(words);
  const [report, capacity] = site.useLoaderData();
  const { name } = site.useParams();
  const { days } = site.useLoaderDeps();
  const navigate = site.useNavigate();
  return (
    <>
      <Period days={days} change={(days) => navigate({ search: { days } })} />
      {report && report.turnstile.length > 0 && (
        <p>
          {text.protection} {report.turnstile.join(", ")}.
        </p>
      )}
      <SiteCapacity capacity={capacity} />
      {report && <SiteTraffic traffic={report.traffic} />}
      <Measurements items={[{ name, organization: "", report }]} order="latest" />
    </>
  );
}

function Period({ days, change }: { days: number; change: (days: number) => Promise<void> }) {
  const text = useWords(words);
  return (
    <div className="w-56 max-w-full">
      <SelectField
        label={text.compare}
        value={String(days)}
        choices={Array.from({ length: usageDays.maximum }, (_, i) => ({
          value: String(i + 1),
          label: text.days(i + 1),
        }))}
        onChange={(value) => {
          if (value) change(Number(value)).catch(reportError);
        }}
      />
    </div>
  );
}

function recordedChange(report: Report, meter: Meter) {
  const { latest, previous } = meter;
  if (
    report.since > report.previous ||
    latest.stale ||
    previous.stale ||
    latest.quantity === null ||
    previous.quantity === null
  )
    return null;
  return latest.quantity - previous.quantity;
}

function Allowance({
  meter,
  items,
  days,
  time,
}: {
  meter: "audio" | "search";
  items: readonly Site[];
  days: number | undefined;
  time: Time;
}) {
  const text = useWords(words);
  const search = useWords(searchWords);
  const audio = useWords(audioWords);
  const labels = meter === "audio" ? { ...search, ...audio } : search;
  const title = meter === "audio" ? audio.warnings : text.warnings;
  const siteLink = useSiteLink();
  const { language } = useUi();
  const quantity = (n: number | null) => (n === null ? labels.observe : n.toLocaleString(language));
  const scopes = ["site", "organization", "installation"] as const;
  const rows = items.flatMap(({ name, report }) => {
    if (!report) return [];
    const balance = report[meter];
    const warnings = scopes.flatMap((scope) => {
      const level = balance.warnings[scope];
      return level ? [text[scope] + " · " + text[level]] : [];
    });
    if ("refused" in balance && balance.refused)
      warnings.push(audio.deferred + " · " + quantity(balance.refused));
    return [{ name, balance, warnings, checked: text.read(time(report.readAt)) }];
  });
  if (days !== undefined) {
    const affected = rows.filter((row) => row.warnings.length);
    if (!affected.length) return null;
    return (
      <Section title={title} description={text.review}>
        <Rows label={title}>
          {affected.map(({ name, warnings, checked, balance }) => (
            <Row
              key={name}
              title={name}
              link={siteLink(name, "/sites/$name/usage", { days })}
              detail={checked}
              state={{
                tone: "waiting",
                label: labels.remaining + " · " + quantity(balance.remaining),
              }}
            >
              <p>{warnings.join(". ")}</p>
              <p className="text-muted-foreground">
                {labels.reset} · {time(balance.until)}
              </p>
            </Row>
          ))}
        </Rows>
      </Section>
    );
  }
  const row = rows[0];
  if (!row) return null;
  const { balance, warnings, checked } = row;
  const { limit, remaining, limiting, until, exception } = balance;
  return (
    <Section title={meter === "audio" ? audio.title : text.allowance} description={checked}>
      {warnings.length > 0 && (
        <Notice tone="waiting">
          {warnings.map((line) => (
            <p key={line}>{line}</p>
          ))}
          {(meter === "audio" || remaining === 0) && <p>{labels.fallback}</p>}
          <p>{meter === "audio" ? audio.remedy : text.remedy}</p>
        </Notice>
      )}
      <Facts
        items={[
          [labels.remaining, <strong key="remaining">{quantity(remaining)}</strong>],
          [text.site, quantity(limit)],
          [audio.submitted, "used" in balance && balance.used !== null && quantity(balance.used)],
          [
            labels.own,
            exception &&
              (exception.expires === null
                ? text.ongoing
                : text.after(time(exception.expires), quantity(exception.inherited))),
          ],
          [labels.limiting, limiting.map((key) => text[key]).join(", ")],
          [labels.reset, time(until)],
        ]}
      />
      {"used" in balance && balance.used === null && <p>{audio.transferred}</p>}
      <p className="text-muted-foreground">{labels.description}</p>
    </Section>
  );
}

function MailAllowance({
  items,
  days,
  time,
}: {
  items: readonly Site[];
  days: number | undefined;
  time: Time;
}) {
  const mail = useWords(mailWords);
  const text = useWords(words);
  const labels = useWords(searchWords);
  const siteLink = useSiteLink();
  const { language } = useUi();
  const count = (value: number | null) =>
    value === null ? labels.observe : value.toLocaleString(language);
  const scopes = ["site", "organization", "installation"] as const;
  const rows = items.flatMap(
    ({ name, report }) =>
      report?.mail.flatMap((entry) => {
        const warnings = scopes.flatMap((scope) => {
          const level = entry.warnings[scope];
          return level ? [text[scope] + " · " + text[level]] : [];
        });
        if (days && !warnings.length) return [];
        return [{ name, entry, warnings }];
      }) ?? [],
  );
  if (!rows.length) return null;
  return (
    <Section title={mail.title} description={mail.description}>
      {rows.some(({ entry }) => entry.pending) && <Notice tone="waiting">{mail.pending}</Notice>}
      <Rows label={mail.title}>
        {rows.map(({ name, entry, warnings }) => {
          const { meter, remaining, limit, used, refused, roomAt, until, limiting, exception } =
            entry;
          const cap = limit === null ? labels.observe : labels.cap(count(limit));
          return (
            <Row
              key={name + ":" + meter}
              title={days ? name + " · " + mail[meter] : mail[meter]}
              link={days ? siteLink(name, "/sites/$name/usage", { days }) : undefined}
              detail={
                entry.pending
                  ? cap
                  : used === null || refused === null
                    ? mail.transferred
                    : labels.count(count(used), cap, count(refused))
              }
              state={{
                tone: remaining === 0 || warnings.length ? "waiting" : "good",
                label: mail.remaining + " · " + count(remaining),
              }}
            >
              {warnings.length > 0 && <p>{warnings.join(". ")}</p>}
              {!entry.pending && (
                <p>
                  {mail.siteReset} ·{" "}
                  {meter !== "recipients" && used === 0 ? mail.first : time(until)}
                </p>
              )}
              {(entry.combined ||
                (!warnings.length && limiting.some((scope) => scope !== "site"))) && (
                <p>
                  {labels.limiting} · {entry.combined && mail.recipients + " · "}
                  {limiting.map((scope) => text[scope]).join(", ")}
                </p>
              )}
              {exception && exception.expires !== null && (
                <p>{text.after(time(exception.expires), count(exception.inherited))}</p>
              )}
              {remaining === 0 && (
                <p>{roomAt === null ? mail.paused : mail.opening + " · " + time(roomAt)}</p>
              )}
            </Row>
          );
        })}
      </Rows>
      <p>
        {mail.fallback} {days ? text.review : mail.remedy}
      </p>
    </Section>
  );
}

function FileAllowance({
  items,
  days,
  time,
}: {
  items: readonly Site[];
  days: number | undefined;
  time: Time;
}) {
  const text = useWords(words);
  const storage = useWords(storageWords);
  const labels = useWords(searchWords);
  const { language } = useUi();
  const link = useSiteLink();
  const number = (value: number | null) =>
    value === null ? labels.observe : value.toLocaleString(language);
  const rows = items.flatMap(
    ({ name, report }) =>
      report?.storage.flatMap((entry) => {
        const warnings = (["site", "organization", "installation"] as const).flatMap((scope) => {
          const level = entry.warnings[scope];
          return level ? [text[scope] + " · " + text[level]] : [];
        });
        if (days && !warnings.length) return [];
        return [{ name, entry, warnings }];
      }) ?? [],
  );
  if (!rows.length) return null;
  return (
    <Section title={storage.title} description={storage.description}>
      <Rows label={storage.title}>
        {rows.map(({ name, entry, warnings }) => {
          const { preview, used, reserved, refused, limit, remaining, limiting, exception } = entry;
          const title = preview ? storage.previews : storage.live;
          const cap = limit === null ? labels.observe : storage.cap(number(limit));
          return (
            <Row
              key={name + title}
              title={days ? name + " · " + title : title}
              link={days ? link(name, "/sites/$name/usage", { days }) : undefined}
              detail={
                used === null || reserved === null
                  ? storage.pending + " · " + cap
                  : [
                      refused === null
                        ? number(used) + " · " + cap
                        : labels.count(number(used), cap, number(refused)),
                      storage.reserved(number(reserved)),
                    ].join(" · ")
              }
              state={{
                tone: warnings.length ? "waiting" : "good",
                label: storage.remaining + " · " + number(remaining),
              }}
            >
              {warnings.length > 0 && <p>{warnings.join(". ")}</p>}
              {limiting.length > 0 && (
                <p>
                  {labels.limiting} · {limiting.map((scope) => text[scope]).join(", ")}
                </p>
              )}
              {exception && (
                <p>
                  {labels.own} ·{" "}
                  {exception.expires === null
                    ? text.ongoing
                    : text.after(time(exception.expires), number(exception.inherited))}
                </p>
              )}
            </Row>
          );
        })}
      </Rows>
      <p>{storage.scope}</p>
      <p>{days ? text.review : storage.fallback}</p>
    </Section>
  );
}

function WorkflowAllowance({
  items,
  days,
  time,
}: {
  items: readonly Site[];
  days: number | undefined;
  time: Time;
}) {
  const workflows = useWords(workflowWords);
  const text = useWords(words);
  const labels = useWords(searchWords);
  const siteLink = useSiteLink();
  const { language } = useUi();
  const count = (value: number | null) =>
    value === null ? labels.observe : value.toLocaleString(language);
  const scopes = ["site", "organization", "installation"] as const;
  const rows = items.flatMap(
    ({ name, report }) =>
      report?.workflows.flatMap((entry) => {
        const warnings = scopes.flatMap((scope) => {
          const level = entry.warnings[scope];
          return level ? [text[scope] + " · " + text[level]] : [];
        });
        return days && !warnings.length ? [] : [{ name, entry, warnings }];
      }) ?? [],
  );
  if (!rows.length) return null;
  return (
    <Section title={workflows.title} description={workflows.description}>
      <Rows label={workflows.title}>
        {rows.map(({ name, entry, warnings }) => {
          const { meter, remaining, limit, used, refused, until, limiting, exception } = entry;
          const cap = limit === null ? labels.observe : labels.cap(count(limit));
          return (
            <Row
              key={name + ":" + meter}
              title={days ? name + " · " + workflows[meter] : workflows[meter]}
              link={days ? siteLink(name, "/sites/$name/usage", { days }) : undefined}
              detail={
                used === null || refused === null
                  ? cap + " · " + workflows.transferred
                  : workflows.count(count(used), cap, count(refused))
              }
              state={{
                tone: warnings.length ? "waiting" : "good",
                label: workflows.remaining + " · " + count(remaining),
              }}
            >
              {warnings.length > 0 && <p>{warnings.join(". ")}</p>}
              <p>{countsOpen(meter) ? workflows.noReset : workflows.reset + " · " + time(until)}</p>
              {limiting.some((scope) => scope !== "site") && (
                <p>
                  {labels.limiting} · {limiting.map((scope) => text[scope]).join(", ")}
                </p>
              )}
              {exception && exception.expires !== null && (
                <p>{text.after(time(exception.expires), count(exception.inherited))}</p>
              )}
            </Row>
          );
        })}
      </Rows>
      <p>
        {workflows.consequence} {days ? text.review : workflows.remedy}
      </p>
    </Section>
  );
}

function Measurements({
  items,
  order,
  days,
}: {
  items: readonly Site[];
  order: Order;
  days?: number;
}) {
  const text = useWords(words);
  const siteLink = useSiteLink();
  const link = (name: string) =>
    days ? siteLink(name, "/sites/$name/usage", { days }) : undefined;
  const single = days === undefined;
  const { language } = useUi();
  const dates = new Intl.DateTimeFormat(language, { timeZone: "UTC", dateStyle: "medium" });
  const stamp = new Intl.DateTimeFormat(language, {
    timeZone: "UTC",
    dateStyle: "medium",
    timeStyle: "short",
  });
  const time = (at: number) => stamp.format(at) + " UTC";
  const measured = items.flatMap(({ name, organization, report }) =>
    report
      ? report.meters.map((meter) => {
          const change = recordedChange(report, meter);
          const rank = order === "change" ? change : meter[order].quantity;
          return { name, organization, report, meter, change, rank };
        })
      : [],
  );
  const inventory = items.flatMap(({ name, report }) =>
    report
      ? Array.from(
          Map.groupBy(report.previewStorage, (row) => row.previewId),
          ([previewId, samples]) => ({ name, previewId, samples }),
        )
      : [],
  );
  const previews = items.flatMap(({ name, report }) =>
    report
      ? Array.from(
          Map.groupBy(report.previewChecks, (row) => row.previewId),
          ([previewId, checks]) => ({
            name,
            previewId,
            checks,
            range: dates.formatRange(Math.max(report.since, report.latest), report.readAt),
          }),
        )
      : [],
  );
  const groups = Map.groupBy(measured, ({ meter }) => meter.meter);
  const empty = Map.groupBy(
    items.filter(({ report }) => !report?.meters.length),
    ({ report }) => (report ? "missing" : "unverified"),
  );
  return (
    <>
      <WorkflowAllowance items={items} days={days} time={time} />
      <FileAllowance items={items} days={days} time={time} />
      <MailAllowance items={items} days={days} time={time} />
      <Allowance meter="search" items={items} days={days} time={time} />
      <Allowance meter="audio" items={items} days={days} time={time} />
      <div>
        <h2>{text.live}</h2>
        <p className="text-muted-foreground">{text.scope}</p>
        <p className="text-muted-foreground">{text.preview}</p>
      </div>
      {Array.from(groups, ([id, rows]) => {
        const first = rows[0];
        if (!first) return null;
        const title = text.labels.get(id) ?? first.meter.label;
        const unit = text.units.get(first.meter.unit) ?? first.meter.unit;
        return (
          <Section
            key={id}
            title={title + " (" + unit + ")"}
            description={!single && first.meter.aggregation === "total" ? text.totals : undefined}
          >
            {!single && first.meter.aggregation === "total" && (
              <Totals meters={rows.map(({ meter }) => meter)} sites={items.length} />
            )}
            <Rows label={title}>
              {rows
                .toSorted((a, b) => (b.rank ?? -Infinity) - (a.rank ?? -Infinity))
                .map(({ name, organization, report, meter, change }) => (
                  <Row
                    key={name}
                    title={single ? text.read(time(report.readAt)) : name}
                    link={link(name)}
                    detail={
                      <>
                        {!single && (
                          <p>
                            {organization} · {text.read(time(report.readAt))}
                          </p>
                        )}
                        {report.since > report.previous && <p>{text.starts(time(report.since))}</p>}
                      </>
                    }
                  >
                    <Comparison
                      report={report}
                      meter={meter}
                      change={change}
                      dates={dates}
                      time={time}
                    />
                  </Row>
                ))}
            </Rows>
          </Section>
        );
      })}
      {Array.from(empty, ([reason, sites]) => {
        const title = text[reason];
        const report = sites[0]?.report;
        return (
          <Section key={title} title={title} description={report ? text.empty : text.unavailable}>
            {report && (
              <p>
                {dates.formatRange(report.previous, report.readAt)}
                {single && " · " + text.read(time(report.readAt))}
              </p>
            )}
            {!single && (
              <Rows label={title}>
                {sites.map(({ name, organization }) => (
                  <Row key={name} title={name} link={link(name)} detail={organization} />
                ))}
              </Rows>
            )}
          </Section>
        );
      })}
      {inventory.length > 0 && (
        <Section title={text.previewStorage} description={text.sampled}>
          <Rows label={text.previewStorage}>
            {inventory.map(({ name, previewId, samples }) => (
              <Row
                key={name + ":" + previewId}
                title={single ? previewId : name + " · " + previewId}
              >
                <Facts
                  items={samples.map(({ meter, label, bytes, observedAt }) => [
                    text.labels.get(meter) ?? label,
                    bytes.toLocaleString(language) +
                      " " +
                      (text.units.get("bytes") ?? "bytes") +
                      " · " +
                      time(observedAt),
                  ])}
                />
              </Row>
            ))}
          </Rows>
        </Section>
      )}
      {previews.length > 0 && (
        <Section title={text.previewChecks} description={text.previewPeriod}>
          <Rows label={text.previewChecks}>
            {previews.map(({ name, previewId, checks, range }) => (
              <Row
                key={name + ":" + previewId}
                title={single ? previewId : name + " · " + previewId}
                detail={range}
              >
                <Facts
                  items={checks.map(({ meter, label, total }) => [
                    text.labels.get(meter) ?? label,
                    total.toLocaleString(language),
                  ])}
                />
              </Row>
            ))}
          </Rows>
        </Section>
      )}
      <Section title={text.how}>
        <p>{text.attempts}</p>
        <p>{text.gaps}</p>
        <p>{text.freshness}</p>
        <p>{text.prices}</p>
      </Section>
    </>
  );
}

function Totals({ meters, sites }: { meters: readonly Meter[]; sites: number }) {
  const text = useWords(words);
  const { language } = useUi();
  return (
    <dl aria-label={text.totals} className="flex flex-wrap gap-x-10 gap-y-2 tabular-nums">
      {periods.map((key) => {
        const observations = meters.map((meter) => meter[key]);
        const quantities = observations.flatMap(({ quantity }) =>
          quantity === null ? [] : [BigInt(quantity)],
        );
        const partial =
          quantities.length < sites ||
          observations.some((reading) => reading.coverage === "partial");
        const total = quantities.reduce((sum, quantity) => sum + quantity, 0n);
        return (
          <div key={key}>
            <dt className="text-muted-foreground">{text[key]}</dt>
            <dd>
              {quantities.length ? (
                <>
                  <strong className="text-xl">{total.toLocaleString(language)}</strong>{" "}
                  <Coverage
                    partial={partial}
                    stale={observations.some((reading) => reading.stale)}
                  />
                </>
              ) : (
                text.missing
              )}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

function Coverage({ partial, stale }: { partial: boolean; stale: boolean }) {
  const text = useWords(words);
  return (
    <span className="text-warning">
      {[partial && text.partial, stale && text.stale].filter(Boolean).join(", ")}
    </span>
  );
}

function Comparison({
  report,
  meter,
  change,
  dates,
  time,
}: {
  report: Report;
  meter: Meter;
  change: number | null;
  dates: Intl.DateTimeFormat;
  time: Time;
}) {
  const text = useWords(words);
  const { language } = useUi();
  const ranges = {
    today: dates.format(report.today),
    latest: dates.formatRange(report.latest, report.today - 1),
    previous: dates.formatRange(report.previous, report.latest - 1),
  };
  return (
    <dl className="grid gap-3 tabular-nums md:grid-cols-4">
      {periods.map((key) => (
        <div key={key} className="grid grid-cols-2 gap-2 md:block">
          <dt>
            {text[key]}
            <span className="text-muted-foreground block text-xs">{ranges[key]}</span>
          </dt>
          <dd className="text-end wrap-anywhere md:mt-2 md:text-start">
            <Reading value={meter[key]} time={time} />
          </dd>
        </div>
      ))}
      <div className="grid grid-cols-2 gap-2 md:block">
        <dt>{text.change}</dt>
        <dd className="text-end wrap-anywhere md:mt-6 md:text-start">
          {change === null ? (
            text.noChange
          ) : (
            <>
              <strong className="text-lg">
                {change.toLocaleString(language, { signDisplay: "exceptZero" })}
              </strong>
              {(meter.latest.coverage === "partial" || meter.previous.coverage === "partial") && (
                <p className="text-warning">{text.partial}</p>
              )}
            </>
          )}
        </dd>
      </div>
    </dl>
  );
}

function Reading({ value, time }: { value: Meter["today"]; time: Time }) {
  const text = useWords(words);
  const { language } = useUi();
  const { quantity, peak, coverage, stale, estimate, observedAt } = value;
  if (quantity === null) return text.missing;
  return (
    <>
      <strong className="text-lg">{quantity.toLocaleString(language)}</strong>
      {peak !== null && <p>{text.peak(peak.toLocaleString(language))}</p>}
      <p>
        <Coverage partial={coverage === "partial"} stale={stale} />
      </p>
      <p className="text-muted-foreground">
        {estimate ? text.estimate(estimate.amount + " " + estimate.currency) : text.noEstimate}
      </p>
      {observedAt !== null && (
        <p className="text-muted-foreground text-xs">{text.oldest(time(observedAt))}</p>
      )}
    </>
  );
}
