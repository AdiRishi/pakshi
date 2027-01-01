import { dayOf } from "@repo/definition/time";
import {
  Button,
  DateField,
  Disclosure,
  Facts,
  FormDialog,
  Notice,
  NumberField,
  Section,
  SelectField,
  TextField,
  useFormat,
  useForm,
  useUi,
} from "@repo/ui";
import { useAction } from "pakshi/react";
import { useState } from "react";

import {
  applyProjectLimits,
  type openProjectCapacity,
  type readProjectLimits,
  reviewProjectLimits,
} from "../../pages/project-limits";
import { useWords } from "../../words";
import { ConfirmLimits } from "../installation/confirm-limits";
import { searchWords } from "../installation/search-words";
import { refusedForm } from "../use-do";
import { projectWords } from "./project-words";
import { words } from "./words";

type Current = Awaited<ReturnType<typeof readProjectLimits>>;
type Site = Current["sites"][number];
type MemberCapacity = Awaited<ReturnType<typeof openProjectCapacity>>;
type Proposal = Extract<Awaited<ReturnType<typeof reviewProjectLimits>>, { ok: true }>["value"];
type Target = { kind: "defaults" | "undo" } | { kind: "exception" | "inherit"; site: Site };
type Panel = { current: Current; refresh: () => Promise<void> };
type Settings = NonNullable<Current["defaults"]>;
const shared = ["sites", "organization", "previews"] as const;
const individual = ["sitePreviews", "previewHour", "deployMinute", "deployHour"] as const;
const all = [...shared, ...individual];
const profiles = ["private", "trial", "defaults"] as const;

function useCapacity() {
  const text = useWords(projectWords);
  const labels = useWords(searchWords);
  const usage = useWords(words);
  const { number } = useFormat();
  const { language } = useUi();
  const stamp = new Intl.DateTimeFormat(language, {
    dateStyle: "medium",
    timeStyle: "medium",
    timeZone: "UTC",
  });
  const time = (at: number) => stamp.format(at) + " UTC";
  const limit = (n: number | null) => (n === null ? labels.observe : number(n));
  const count = ({ used, limit: max, until, warning, remaining }: MemberCapacity["deployHour"]) => (
    <span className="tabular-nums">
      {used === null
        ? text.left(limit(remaining), limit(max))
        : max === null
          ? number(used) + " · " + labels.observe
          : text.used(number(used), number(max))}
      {warning && <strong className="text-warning block">{usage[warning]}</strong>}
      {until !== null && (
        <span className="text-muted-foreground block">{text.reset(time(until))}</span>
      )}
    </span>
  );
  const rows = (site: Pick<MemberCapacity, (typeof individual)[number]>) =>
    individual.map((key) => [text[key], count(site[key])] as const);
  const profile = (value: Current["defaults"]) =>
    value === null
      ? text.existing
      : value.profile === "private"
        ? text.private
        : value.profile === "trial"
          ? text.trial
          : text.custom;
  const describe = (value: Settings | null) =>
    value === null
      ? text.inherit
      : [
          ...(value.profile === "exception" ? [] : [profile(value)]),
          ...all.flatMap((key) =>
            value.profile === "exception" && value[key] === null
              ? []
              : [text[key] + " · " + limit(value[key])],
          ),
          value.expires !== null && labels.until(dayOf(value.expires, "UTC")),
        ]
          .filter(Boolean)
          .join(", ");
  return { text, labels, usage, time, limit, count, rows, profile, describe };
}

export function SiteCapacity({ capacity }: { capacity: MemberCapacity }) {
  const { text, labels, usage, time, limit, rows } = useCapacity();
  const { sitesFull, organizationFull, previewsFull, expires, sitePreviews } = capacity;
  return (
    <Section title={text.title} description={usage.read(time(capacity.checked))}>
      <Facts
        items={[
          [text.organization, limit(capacity.organization)],
          ...rows(capacity),
          [text.previewsLeft, limit(capacity.previewsLeft)],
          [labels.own, expires !== null && labels.until(dayOf(expires, "UTC"))],
        ]}
      />
      {(sitesFull ||
        organizationFull ||
        previewsFull ||
        individual.some((key) => capacity[key].warning)) && (
        <Notice tone="waiting">
          {sitesFull && <p>{text.full}</p>}
          {organizationFull && <p>{text.orgFull}</p>}
          {previewsFull && <p>{text.previewFull}</p>}
          {sitePreviews.used > 0 &&
            sitePreviews.limit !== 0 &&
            (previewsFull || sitePreviews.remaining === 0) && <p>{text.endPreview}</p>}
          {individual.some(
            (key) =>
              capacity[key].remaining === 0 &&
              capacity[key].until !== null &&
              capacity[key].limit !== 0,
          ) && <p>{text.wait}</p>}
          <p>{text.remedy}</p>
        </Notice>
      )}
      <p className="text-muted-foreground">
        {text.held} {text.consequence}
      </p>
    </Section>
  );
}

export function ProjectLimits({ current, refresh }: Panel) {
  const { text, labels, usage, profile, time, count, limit, rows, describe } = useCapacity();
  const { sites, revision, defaults, history } = current;
  const [selected, select] = useState<string | null>(null);
  const [target, edit] = useState<Target>();
  const [expanded, expand] = useState(false);
  const site = sites.find((one) => one.id === selected) ?? sites[0];
  const warnings = sites.filter(
    (one) => one.owned.warning || individual.some((key) => one[key].warning),
  );
  return (
    <Section
      title={text.title}
      description={usage.read(time(current.checked))}
      action={{ label: text.settings, onAction: () => edit({ kind: "defaults" }) }}
    >
      <Facts
        items={[
          [text.profile, profile(defaults) + " · " + labels.revision(revision)],
          [text.sites, count(current.installation)],
          [text.previews, count(current.previews)],
          [text.organization, limit(defaults?.organization ?? null)],
        ]}
      />
      {warnings.length > 0 && (
        <Notice tone="waiting">
          <p>{text.grouped(warnings.length)}</p>
          <p className="wrap-anywhere">{warnings.map((one) => one.name).join(", ")}</p>
        </Notice>
      )}
      {site && (
        <>
          <SelectField
            label={text.choose}
            value={site.id}
            choices={sites.map((one) => ({
              value: one.id,
              label: one.name + " · " + one.organization,
            }))}
            onChange={select}
          />
          <Facts
            items={[
              [text.pool, count(site.owned)],
              ...rows(site),
              [labels.own, site.exception && describe(site.exception)],
            ]}
          />
          <div className="flex flex-wrap gap-2">
            <Button label={text.exception} onAction={() => edit({ kind: "exception", site })} />
            {site.exception && (
              <Button label={text.inherit} onAction={() => edit({ kind: "inherit", site })} />
            )}
          </div>
        </>
      )}
      <p className="text-muted-foreground">{text.held}</p>
      {history.length > 0 && (
        <Disclosure title={labels.history} isOpen={expanded} onOpenChange={expand}>
          <Button label={text.undo} onAction={() => edit({ kind: "undo" })} />
          <ol className="divide-border divide-y wrap-anywhere">
            {history.map((change) => (
              <li key={change.revision} className="py-2">
                <p>
                  {labels.revision(change.revision)} · {change.by} · {time(change.at)}
                </p>
                <p>{change.reason}</p>
                <p className="text-muted-foreground">
                  {sites.find((one) => one.id === change.target)?.name ??
                    (change.target === "installation" ? labels.installation : change.target)}{" "}
                  ·{" "}
                  {change.after === null && change.target === "installation"
                    ? text.existing
                    : describe(change.after)}
                </p>
              </li>
            ))}
          </ol>
        </Disclosure>
      )}
      {target && (
        <Edit current={current} target={target} close={() => edit(undefined)} refresh={refresh} />
      )}
    </Section>
  );
}

function Edit({ current, target, close, refresh }: Panel & { target: Target; close: () => void }) {
  const { text, labels, describe, limit } = useCapacity();
  const review = useAction(reviewProjectLimits);
  const apply = useAction(applyProjectLimits);
  const [proposal, setProposal] = useState<Proposal>();
  const [choice, choose] = useState<(typeof profiles)[number]>("defaults");
  const { kind } = target;
  const isSite = "site" in target;
  const selected = isSite ? target.site.exception : (current.defaults ?? current.profiles.private);
  const form = useForm({
    saved: {
      sites: selected?.sites ?? null,
      organization: selected?.organization ?? null,
      previews: selected?.previews ?? null,
      sitePreviews: selected?.sitePreviews ?? null,
      previewHour: selected?.previewHour ?? null,
      deployMinute: selected?.deployMinute ?? null,
      deployHour: selected?.deployHour ?? null,
      expires:
        selected && "expires" in selected && selected.expires !== null
          ? dayOf(selected.expires, "UTC")
          : null,
      reason: "",
    },
    required: ["reason"],
    save: async (values) => {
      const result = await review.run({
        ...values,
        kind: kind === "defaults" ? choice : kind,
        projectId: isSite ? target.site.id : null,
        revision: current.revision,
      });
      if (!result.ok) return refusedForm(result);
      setProposal(result.value);
    },
  });
  if (proposal) {
    const { sites, previews, installation, after, reason, token } = proposal;
    const owners = [
      ...new Set(sites.filter((one) => one.owned.remaining === 0).map((one) => one.organization)),
    ];
    const stopped = sites.filter(
      (one) =>
        previews.remaining === 0 ||
        one.sitePreviews.remaining === 0 ||
        one.previewHour.remaining === 0,
    );
    const deferred = sites.filter(
      (one) => one.deployMinute.remaining === 0 || one.deployHour.remaining === 0,
    );
    const names = (list: Site[]) => list.map((one) => one.name).join(", ") || labels.none;
    const site = sites.find((one) => one.id === proposal.target);
    return (
      <ConfirmLimits
        title={text.confirm}
        consequence={text.consequence}
        apply={() => apply.run({ token })}
        refresh={refresh}
        close={close}
      >
        <Facts
          items={[
            [labels.proposed, labels.revision(proposal.revision + 1)],
            [
              site?.name ?? labels.installation,
              after === null && !site
                ? describe({ ...current.profiles.private, profile: "private", expires: null })
                : describe(after),
            ],
            ...(site ? individual.map((key) => [text[key], limit(site[key].limit)] as const) : []),
            [labels.reason, reason],
            [text.blockedSites(owners.length), owners.join(", ") || labels.none],
            [text.blockedPreviews(stopped.length), names(stopped)],
            [text.blockedDeploys(deferred.length), names(deferred)],
          ]}
        />
        {installation.remaining === 0 && <Notice tone="waiting">{text.full}</Notice>}
        {previews.remaining === 0 && <Notice tone="waiting">{text.previewFull}</Notice>}
      </ConfirmLimits>
    );
  }
  return (
    <FormDialog
      isOpen
      isWide
      form={form}
      onOpenChange={close}
      title={text[kind] + (isSite ? " · " + target.site.name : "")}
      submit={labels.review}
    >
      {kind === "undo" && <p>{text.undoHelp}</p>}
      {kind === "defaults" && (
        <>
          <SelectField
            label={text.profile}
            choices={profiles.map((value) => ({
              value,
              label: value === "defaults" ? text.custom : text[value],
            }))}
            value={choice}
            onChange={(key) => key && choose(key)}
          />
          <p>{text.profiles}</p>
          {choice === "defaults" ? (
            <p>{text.customHelp}</p>
          ) : (
            <Facts
              items={all.map(
                (key) => [text[key], current.profiles[choice][key] ?? labels.observe] as const,
              )}
            />
          )}
        </>
      )}
      {kind === "exception" && <p>{text.exceptionHelp}</p>}
      {(kind === "exception" || (kind === "defaults" && choice === "defaults")) && (
        <div className="grid gap-3 sm:grid-cols-2">
          {(isSite ? individual : all).map((key) => (
            <NumberField
              key={key}
              label={text[key]}
              min={0}
              max={current.profiles.private[key] ?? undefined}
              {...form.field(key)}
            />
          ))}
          {kind === "exception" && (
            <DateField label={labels.expires} hint={labels.permanent} {...form.field("expires")} />
          )}
        </div>
      )}
      <TextField label={labels.reason} maxLength={500} {...form.field("reason")} />
    </FormDialog>
  );
}
