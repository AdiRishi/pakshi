import {
  countsOpen,
  emailMeters,
  type EmailMeter,
  workflowMeters,
  type WorkflowMeter,
  isWorkflowMeter,
} from "@repo/cloud-contract/limits";
import type { SearchEdit, SearchReport } from "@repo/cloud-projects";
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
  useForm,
  useFormat,
} from "@repo/ui";
import { useAction } from "pakshi/react";
import { useState } from "react";

import {
  type AllowanceMeter as Meter,
  applyAllowances,
  readAllowances,
  reviewAllowances,
} from "../../pages/allowances";
import { useWords } from "../../words";
import { refusedForm } from "../use-do";
import { ConfirmLimits } from "./confirm-limits";
import { audioWords, mailWords, searchWords } from "./search-words";
import { storageWords } from "./storage-words";
import { workflowWords } from "./workflow-words";

type Current = Awaited<ReturnType<typeof readAllowances>> & { meter: Meter };
type Review = Extract<Awaited<ReturnType<typeof reviewAllowances>>, { ok: true }>["value"] & {
  meter: Meter;
};
type Target = { kind: "defaults" | "undo" } | { kind: "exception" | "inherit"; projectId: string };

const utc = (at: number) => dayOf(at, "UTC") + " 00:00 UTC";

function useLabels(meter: Meter) {
  const search = useWords(searchWords);
  const mail = useWords(mailWords);
  const audio = useWords(audioWords);
  const workflows = useWords(workflowWords);
  const storage = useWords(storageWords);
  if (meter === "storage") return { ...search, ...storage };
  if (meter === "audio") return { ...search, ...audio };
  if (isWorkflowMeter(meter))
    return {
      ...search,
      ...workflows,
      title: workflows[meter],
      confirm: workflows.confirm + " · " + workflows[meter],
      help: countsOpen(meter) ? workflows.openHelp : workflows.minuteHelp,
    };
  return meter !== "search"
    ? { ...search, ...mail, title: mail[meter], confirm: mail.confirm + " · " + mail[meter] }
    : search;
}

function useLimits({ names, meter }: Pick<Current, "names" | "meter">) {
  const text = useLabels(meter);
  const { number } = useFormat();
  const storage = useWords(storageWords);
  const nameOf = (id: string) => names.find((one) => one.id === id)?.name ?? id;
  const limit = (value: number | null) => (value === null ? text.observe : text.cap(number(value)));
  const count = ({ used, reserved, refused, limit: allowed }: SearchReport["installation"]) =>
    [
      text.count(number(used), limit(allowed), number(refused)),
      reserved !== undefined && storage.reserved(number(reserved)),
    ]
      .filter(Boolean)
      .join(" · ");
  const defaults = ({
    site,
    organization,
    installation,
    previews,
  }: Pick<SearchReport["policy"], "site" | "organization" | "installation" | "previews">) =>
    [
      [text.site, limit(site)],
      ...(meter === "storage" ? [[storage.previews, limit(previews ?? null)] as const] : []),
      [text.organization, limit(organization)],
      [text.installation, limit(installation)],
    ] as const;
  const exception = ({
    projectId,
    limit: allowed,
    previews,
    expires,
  }: SearchReport["policy"]["exceptions"][number]) =>
    [
      nameOf(projectId),
      limit(allowed),
      previews !== undefined && storage.previews + " · " + limit(previews),
      expires !== null && text.until(dayOf(expires, "UTC")),
    ]
      .filter(Boolean)
      .join(" · ");
  function describe(edit: SearchEdit) {
    switch (edit.kind) {
      case "defaults":
        return defaults(edit)
          .map(([scope, value]) => scope + " · " + value)
          .join(", ");
      case "exception":
        return exception(edit);
      case "inherit":
        return nameOf(edit.projectId) + " · " + text.inherit;
      case "undo":
        return text.undo;
    }
  }
  return { text, storage, limit, count, defaults, exception, nameOf, describe };
}

function Pools<Meter extends EmailMeter | WorkflowMeter>({
  choices,
  text,
}: {
  choices: readonly [Meter, ...Meter[]];
  text: Record<Meter, string> & { title: string; description: string; purpose: string };
}) {
  const [meter, select] = useState<Meter>(choices[0]);
  return (
    <Section title={text.title} description={text.description}>
      <SelectField
        label={text.purpose}
        value={meter}
        choices={choices.map((value) => ({ value, label: text[value] }))}
        onChange={(value) => {
          if (value) select(value);
        }}
      />
      <AllowanceSettings key={meter} meter={meter} />
    </Section>
  );
}

export function WorkflowAllowances() {
  return <Pools choices={workflowMeters} text={useWords(workflowWords)} />;
}

export function MailAllowances() {
  return <Pools choices={emailMeters} text={useWords(mailWords)} />;
}

export function AllowanceSettings({ meter = "search" }: { meter?: Meter }) {
  const text = useLabels(meter);
  const [current, setCurrent] = useState<Current>();
  const [failed, setFailed] = useState(false);
  async function refresh() {
    try {
      const result = await readAllowances({ meter });
      setCurrent({ ...result, meter });
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }
  return (
    <Section
      title={text.title}
      description={
        meter === "search" || meter === "audio" || meter === "storage"
          ? text.description
          : text.help
      }
      action={{ label: current || failed ? text.refresh : text.load, onAction: refresh }}
    >
      {failed && <Notice tone="bad">{text.failed}</Notice>}
      {current && <Limits current={current} refresh={refresh} />}
    </Section>
  );
}

function Limits({ current, refresh }: { current: Current; refresh: () => Promise<void> }) {
  const { text, storage, limit, count, describe } = useLimits(current);
  const mail = useWords(mailWords);
  const { number, momentInside } = useFormat();
  const workflows = useWords(workflowWords);
  const [selected, select] = useState<string | null>(null);
  const [history, showHistory] = useState(false);
  const [target, edit] = useState<Target>();
  const { policy, sites, names, installation, revision } = current;
  const entry = sites.find((one) => one.projectId === selected) ?? sites[0];
  const own = policy.exceptions.find((one) => one.projectId === entry?.projectId);
  const limiting =
    entry && entry.remaining !== null
      ? [
          entry.combined && mail.recipients,
          entry.site.remaining === entry.remaining && text.siteLimit,
          entry.organization.remaining === entry.remaining && text.organizationLimit,
          installation.remaining === entry.remaining && text.installationLimit,
        ]
          .filter(Boolean)
          .join(", ")
      : null;
  return (
    <>
      <Facts
        items={[
          [text.current, text.revision(revision)],
          [text.installation, count(installation)],
          [text.organization, limit(policy.organization)],
          [text.defaultSite, limit(policy.site)],
          [storage.previews, current.meter === "storage" && limit(policy.previews ?? null)],
          [
            text.reset,
            current.meter !== "storage" &&
              (isWorkflowMeter(current.meter)
                ? current.until
                  ? momentInside(current.until)
                  : false
                : utc(current.until)),
          ],
        ]}
      />
      {isWorkflowMeter(current.meter) && countsOpen(current.meter) && <p>{workflows.noReset}</p>}
      {current.meter === "storage" && sites.some(({ site }) => site.pending) && (
        <Notice tone="waiting">{storage.partial}</Notice>
      )}
      <div className="flex flex-wrap gap-2">
        <Button label={text.defaults} onAction={() => edit({ kind: "defaults" })} />
        {revision > 0 && <Button label={text.undo} onAction={() => edit({ kind: "undo" })} />}
      </div>
      {entry && (
        <>
          <SelectField
            label={text.choose}
            value={entry.projectId}
            onChange={select}
            choices={names.map(({ id, name, organization }) => ({
              value: id,
              label: organization ? name + " · " + organization : name,
            }))}
          />
          <Facts
            items={[
              [
                text.used,
                entry.site.pending
                  ? current.meter === "storage"
                    ? storage.pending
                    : mail.pending
                  : count(entry.site),
              ],
              [storage.previews, entry.previews && count(entry.previews)],
              [text.pool, count(entry.organization)],
              [
                mail.siteReset,
                current.meter !== "search" &&
                  current.meter !== "audio" &&
                  !isWorkflowMeter(current.meter) &&
                  current.meter !== "storage" &&
                  !entry.site.pending &&
                  (current.meter === "recipients"
                    ? utc(current.until)
                    : entry.site.used && entry.site.until
                      ? momentInside(entry.site.until)
                      : mail.first),
              ],
              [text.remaining, entry.remaining === null ? text.observe : number(entry.remaining)],
              [text.limiting, limiting],
              [
                text.own,
                own &&
                  (own.expires === null ? limit(own.limit) : text.until(dayOf(own.expires, "UTC"))),
              ],
            ]}
          />
          <div className="flex flex-wrap gap-2">
            <Button
              label={text.exception}
              onAction={() => edit({ kind: "exception", projectId: entry.projectId })}
            />
            {own && (
              <Button
                label={text.inherit}
                onAction={() => edit({ kind: "inherit", projectId: entry.projectId })}
              />
            )}
          </div>
        </>
      )}
      {current.history.length > 0 && (
        <Disclosure title={text.history} isOpen={history} onOpenChange={showHistory}>
          <ol className="divide-border divide-y wrap-anywhere">
            {current.history.map((change) => (
              <li className="py-2" key={change.revision}>
                <p>
                  {text.revision(change.revision)} ·{" "}
                  {current.actors.find((actor) => actor.id === change.accountId)?.email ??
                    change.accountId}{" "}
                  · {momentInside(change.at)}
                </p>
                <p>{change.reason}</p>
                <p className="text-muted-foreground">{describe(change.edit)}</p>
              </li>
            ))}
          </ol>
        </Disclosure>
      )}
      {target && (
        <EditLimits
          current={current}
          target={target}
          close={() => edit(undefined)}
          refresh={refresh}
        />
      )}
    </>
  );
}

function EditLimits({
  current,
  target,
  close,
  refresh,
}: {
  current: Current;
  target: Target;
  close: () => void;
  refresh: () => Promise<void>;
}) {
  const { text, storage, nameOf } = useLimits(current);
  const review = useAction(reviewAllowances);
  const [proposal, setProposal] = useState<Review>();
  const { policy, revision } = current;
  const projectId = "projectId" in target ? target.projectId : null;
  const own = policy.exceptions.find((one) => one.projectId === projectId);
  const form = useForm({
    saved: {
      installation: policy.installation,
      organization: policy.organization,
      site: own ? own.limit : policy.site,
      previews: (own ? own.previews : policy.previews) ?? null,
      expires: own?.expires ? dayOf(own.expires, "UTC") : null,
      reason: "",
    },
    required: ["reason"],
    save: async (values) => {
      const answer = await review.run({
        ...values,
        kind: target.kind,
        meter: current.meter,
        revision,
        projectId,
      });
      if (!answer.ok) return refusedForm(answer);
      setProposal({ ...answer.value, meter: current.meter });
    },
  });
  if (proposal) return <ApplyLimits proposal={proposal} close={close} refresh={refresh} />;
  return (
    <FormDialog
      isOpen
      form={form}
      title={text[target.kind] + (projectId ? " · " + nameOf(projectId) : "")}
      onOpenChange={close}
      submit={text.review}
    >
      {target.kind === "undo" && <p>{text.undoHelp}</p>}
      {target.kind === "defaults" && (
        <>
          <p>{text.help}</p>
          <NumberField label={text.installationLimit} min={0} {...form.field("installation")} />
          <NumberField label={text.organizationLimit} min={0} {...form.field("organization")} />
          <NumberField label={text.defaultSite} min={0} {...form.field("site")} />
        </>
      )}
      {target.kind === "exception" && (
        <>
          <p>{text.help}</p>
          <NumberField label={text.siteLimit} min={0} hint={text.shared} {...form.field("site")} />
          <DateField label={text.expires} hint={text.permanent} {...form.field("expires")} />
        </>
      )}
      {current.meter === "storage" &&
        (target.kind === "defaults" || target.kind === "exception") && (
          <NumberField label={storage.previews} min={0} {...form.field("previews")} />
        )}
      <TextField label={text.reason} maxLength={500} {...form.field("reason")} />
    </FormDialog>
  );
}

function ApplyLimits({
  proposal,
  close,
  refresh,
}: {
  proposal: Review;
  close: () => void;
  refresh: () => Promise<void>;
}) {
  const { text, storage, defaults, exception, nameOf } = useLimits(proposal);
  const workflows = useWords(workflowWords);
  const mail = useWords(mailWords);
  const { run } = useAction(applyAllowances);
  const full = proposal.sites
    .filter((site) => site.previews?.remaining === 0)
    .map((site) => nameOf(site.projectId));
  const stopped = proposal.sites
    .filter((site) => site.remaining === 0)
    .map((site) => nameOf(site.projectId));
  return (
    <ConfirmLimits
      title={text.confirm}
      consequence={text.consequence}
      apply={() => run({ meter: proposal.meter, token: proposal.token })}
      close={close}
      refresh={refresh}
    >
      <Facts
        items={[
          [text.proposed, text.revision(proposal.revision + 1)],
          ...defaults(proposal.policy),
          [text.exceptions, proposal.policy.exceptions.map(exception).join(", ") || text.none],
          [text.reason, proposal.reason],
          [text.local(stopped.length), stopped.join(", ") || text.none],
          [
            storage.fullPreviews(full.length),
            proposal.meter === "storage" && (full.join(", ") || text.none),
          ],
        ]}
      />
      {isWorkflowMeter(proposal.meter) && countsOpen(proposal.meter) && <p>{workflows.noReset}</p>}
      {proposal.sites.some(({ site }) => site.pending) && (
        <Notice tone="waiting">
          {proposal.meter === "storage" ? storage.partial : mail.pending}
        </Notice>
      )}
      {(stopped.length > 0 || full.length > 0) && <Notice tone="waiting">{text.fallback}</Notice>}
    </ConfirmLimits>
  );
}
