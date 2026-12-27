import { mostEmailsADay } from "@repo/cloud-contract/limits";
import {
  type Action,
  Button,
  Facts,
  FormDialog,
  LinkList,
  Mark,
  Notice,
  NumberField,
  Section,
  SelectField,
  toast,
  useForm,
  useFormat,
} from "@repo/ui";
import { getRouteApi, Link } from "@tanstack/react-router";
import { useAction } from "pakshi/react";
import { useState } from "react";

import type { Difference } from "../../installation/reconcile";
import {
  adoptSite,
  bringInLine,
  compareNow,
  giveVersion,
  limitAllEmails,
  type openInstallation,
  repairAll,
  tellAll,
  tryVersion,
} from "../../pages/installation";
import { useWords } from "../../words";
import { useMe } from "../frame/frame";
import { Lines } from "../frame/lines";
import { Page } from "../frame/page";
import { words as siteWords } from "../site/words";
import { orRefuseForm, orSay } from "../use-do";
import { words } from "./words";

const route = getRouteApi("/_app/installation");
type Version = Awaited<ReturnType<typeof openInstallation>>["versions"][number];

export function Installation() {
  const text = useWords(words);
  const { sites, sitesDomain, emailsFrom, signInWith, versions, troubled, restores } =
    route.useLoaderData();
  const ways: readonly string[] = signInWith;
  return (
    <Page
      title={text.title}
      aside={
        <Section title={text.about}>
          <Facts
            items={[
              [text.sites, String(sites)],
              [text.addresses, `*.${sitesDomain}`],
              [text.emails, emailsFrom],
              [
                text.signIn,
                !ways.includes("google")
                  ? text.withEmail
                  : ways.includes("email")
                    ? text.withGoogle
                    : text.onlyGoogle,
              ],
            ]}
          />
        </Section>
      }
    >
      {restores
        .filter(({ toldAt }) => toldAt === null)
        .map((restore) => (
          <Restore key={restore.id} restore={restore} />
        ))}
      {troubled.length > 0 && (
        <Section title={text.troubled} description={text.troubledWhy}>
          <LinkList
            label={text.troubled}
            rows={troubled.map(({ name, trouble }) => ({
              id: name,
              label: name,
              detail: trouble,
              link: <Link to="/sites/$name" params={{ name }} />,
            }))}
          />
        </Section>
      )}
      <Section title={text.versions} description={text.versionsWhy}>
        {versions.length ? (
          <Lines>
            {versions.map((version) => (
              <VersionLine key={version.id} version={version} />
            ))}
          </Lines>
        ) : (
          <p className="text-muted-foreground">{text.noVersions}</p>
        )}
      </Section>
      <Sending />
      <Compare />
    </Page>
  );
}

/** How many emails each site may send. */
function Sending() {
  const text = useWords(words);
  const { sending } = route.useLoaderData();
  const { number } = useFormat();
  const { run } = useAction(limitAllEmails);
  const [isOpen, setIsOpen] = useState(false);
  const form = useForm<{ emailsADay: number | null }>({
    saved: { emailsADay: sending.forAll },
    required: ["emailsADay"],
    save: async ({ emailsADay }) => orRefuseForm(run)({ emailsADay: emailsADay ?? sending.forAll }),
  });
  return (
    <Section
      title={text.sending}
      description={text.sendingWhy(number(sending.forAll), number(2 * sending.forAll))}
      action={{ label: text.changeSending, onAction: () => setIsOpen(true) }}
    >
      {sending.sites.length > 0 && (
        <LinkList
          label={text.ownSending}
          rows={sending.sites.map(({ name, emailsADay }) => ({
            id: name,
            label: name,
            detail: text.inADay(number(emailsADay)),
            link: <Link to="/sites/$name/settings" params={{ name }} hash="emails" />,
          }))}
        />
      )}
      <FormDialog
        form={form}
        title={text.sending}
        submit={text.changeSending}
        done={text.sendingSaved}
        isOpen={isOpen}
        onOpenChange={setIsOpen}
      >
        <NumberField
          label={text.notices}
          hint={text.noticesHint}
          min={1}
          max={mostEmailsADay}
          {...form.field("emailsADay")}
        />
      </FormDialog>
    </Section>
  );
}

function VersionLine({ version }: { readonly version: Version }) {
  const { id, name, storedAt, isForAll, isOlder, isStopped, problem } = version;
  const text = useWords(words);
  const { online } = route.useLoaderData();
  const { momentInside } = useFormat();
  const giving = useAction(giveVersion);
  const trying = useAction(tryVersion);
  const [isTrying, setIsTrying] = useState(false);
  const label = isOlder ? text.goBack : text.give;
  const give: Action = {
    label,
    about: name,
    onAction: async () => {
      await orSay(giving.run)({ id });
    },
    asks: {
      kind: "publish",
      question: isOlder ? text.goBackAsk(name) : text.giveAsk(name),
      consequence: text.giveWhy,
      confirm: label,
    },
  };
  const form = useForm<{ site: string | null }>({
    saved: { site: null },
    required: ["site"],
    save: async ({ site }) => orRefuseForm(trying.run)({ id, site: site ?? "" }),
  });
  return (
    <li className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 py-3" data-line>
      <div className="min-w-0 flex-1 basis-64">
        <p className="flex flex-wrap items-center gap-x-3 font-medium">
          <span className="wrap-anywhere">{name}</span>
          {isForAll && <Mark tone="good">{text.forAll}</Mark>}
          {isStopped && <Mark tone="bad">{text.stopped}</Mark>}
        </p>
        <p className="text-muted-foreground">
          {[
            text.published(momentInside(storedAt.getTime())),
            text.withIt(version.withIt),
            ...(version.waiting ? [text.waiting(version.waiting)] : []),
            ...(version.skipped ? [text.skipped(version.skipped)] : []),
          ].join(", ")}
        </p>
        {version.refusedBy !== null && <p>{text.refusedBy(version.refusedBy)}</p>}
        {problem !== null && <p className="wrap-anywhere">{problem}</p>}
      </div>
      <div className="flex flex-wrap gap-2">
        {!isForAll && online.length > 0 && (
          <Button label={text.tryIt} about={name} onAction={() => setIsTrying(true)} />
        )}
        {(!isForAll || isStopped) && <Button {...give} />}
      </div>
      <FormDialog
        form={form}
        title={text.tryTitle(name)}
        submit={text.tryIt.replace("…", "")}
        done={text.tryDone}
        isOpen={isTrying}
        onOpenChange={setIsTrying}
        needsPerson={{ kind: "publish", consequence: text.tryWhy }}
      >
        <SelectField
          label={text.trySite}
          choices={online.map((value) => ({ value, label: value }))}
          {...form.field("site")}
        />
      </FormDialog>
    </li>
  );
}

function Restore({
  restore: { id, from, until },
}: {
  readonly restore: Awaited<ReturnType<typeof openInstallation>>["restores"][number];
}) {
  const text = useWords(words);
  const { momentInside } = useFormat();
  const { run } = useAction(tellAll);
  return (
    <Notice
      tone="waiting"
      title={text.restores}
      actions={[
        {
          label: text.tellAll,
          onAction: async () => {
            const { told } = await orSay(run)({ id });
            toast.success(text.told(told));
          },
          asks: {
            kind: "send",
            question: text.tellAllAsk,
            consequence: text.tellAllWhy,
            confirm: text.tellAll,
          },
        },
      ]}
    >
      {from
        ? text.restoredFrom(momentInside(from.getTime()), momentInside(until.getTime()))
        : text.restoredWithout(momentInside(until.getTime()))}
    </Notice>
  );
}

interface Described {
  readonly title: string;
  readonly detail: string;
  /** The site that it is about, if there is a page for it. */
  readonly name: string | null;
}

function Compare() {
  const text = useWords(words);
  const { momentInside } = useFormat();
  const comparing = useAction(compareNow);
  const repairing = useAction(repairAll);
  const making = useAction(bringInLine);
  const site = useWords(siteWords);
  const [adopting, setAdopting] = useState<{ readonly name: string; readonly id: string }>();
  const found = comparing.value?.found;
  const compare = async () => {
    await orSay(comparing.run)();
  };

  const describe = (one: Difference): Described => {
    switch (one.kind) {
      case "problem":
        return { title: one.why, detail: "", name: null };
      case "unknown":
        return {
          title: one.name ?? text.unknown,
          detail: `${text.unknown}. ${text.unknownWhy(one.things.join(", "))}`,
          name: null,
        };
      case "missing":
        return {
          title: one.name,
          detail: `${text.missing}: ${one.things.join(", ")}`,
          name: one.name,
        };
      case "runtime":
        return {
          title: one.name,
          name: one.name,
          detail: one.working ? text.deploymentPending : text.runtimeMismatch,
        };
      case "behind": {
        const now = one.release === null ? text.behindNone : text.behindLive(one.release);
        return {
          title: one.name,
          detail: `${text.behind}. ${now}${one.goesAt ? `, ${momentInside(one.goesAt.getTime())}` : ""}.`,
          name: one.name,
        };
      }
      case "preview":
        return { title: one.name, detail: `${text.preview}. ${text.previewWhy}`, name: one.name };
    }
  };
  const hasBehind = found?.some(({ kind }) => kind === "behind");
  return (
    <Section title={text.records} description={text.recordsWhy}>
      <div className="flex flex-wrap gap-2">
        <Button label={text.compare} onAction={compare} />
        {hasBehind && (
          <Button
            label={text.repairAll}
            onAction={async () => {
              const { done, problems } = await orSay(repairing.run)();
              toast.success(text.repaired(done));
              for (const { name, why } of problems) toast.error(`${name}: ${why}`);
              await compare();
            }}
            asks={{
              kind: "publish",
              question: text.repairAllAsk,
              consequence: text.repairAllWhy,
              confirm: text.repairAll,
            }}
          />
        )}
      </div>
      {found?.length === 0 && <Mark tone="good">{text.agree}</Mark>}
      {found && found.length > 0 && (
        <Lines>
          {found.map((one) => {
            const { title, detail } = describe(one);
            const adopted =
              one.kind === "unknown" && one.name !== null && one.projectId !== null
                ? { name: one.name, id: one.projectId }
                : null;
            return (
              <li
                key={JSON.stringify(one)}
                className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 py-3"
                data-line
              >
                <div className="min-w-0 flex-1 basis-64">
                  <p className="font-medium wrap-anywhere">{title}</p>
                  <p className="text-muted-foreground wrap-anywhere">{detail}</p>
                </div>
                {one.kind === "runtime" && !one.working && (
                  <Button
                    label={site.makeAgain}
                    about={one.name}
                    asks={{
                      kind: "publish",
                      question: site.makeAgainAsk(one.name),
                      consequence: site.makeAgainWhy,
                      confirm: site.makeAgain,
                    }}
                    onAction={async () => {
                      await orSay(making.run)({ name: one.name });
                      await compare();
                    }}
                  />
                )}
                {adopted && (
                  <Button label={text.adopt} about={title} onAction={() => setAdopting(adopted)} />
                )}
              </li>
            );
          })}
        </Lines>
      )}
      {adopting && <Adopt found={adopting} onClose={() => setAdopting(undefined)} />}
    </Section>
  );
}

function Adopt({
  found,
  onClose,
}: {
  readonly found: { readonly name: string; readonly id: string };
  readonly onClose: () => void;
}) {
  const text = useWords(words);
  const { teams } = useMe();
  const { run } = useAction(adoptSite);
  const form = useForm<{ team: string | null }>({
    saved: { team: teams.length === 1 ? (teams[0]?.id ?? null) : null },
    required: ["team"],
    save: async ({ team }) => orRefuseForm(run)({ ...found, team: team ?? "" }),
  });
  return (
    <FormDialog
      form={form}
      title={text.adoptTitle(found.name)}
      submit={text.adopt.replace("…", "")}
      done={text.adoptDone}
      isOpen
      onOpenChange={onClose}
    >
      <SelectField
        label={text.team}
        choices={teams.map(({ id, name }) => ({ value: id, label: name }))}
        {...form.field("team")}
      />
    </FormDialog>
  );
}
