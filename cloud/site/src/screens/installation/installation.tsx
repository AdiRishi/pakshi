import { mostEmailsADay } from "@repo/cloud-contract/limits";
import {
  type Action,
  Button,
  Facts,
  FormDialog,
  LinkList,
  Mark,
  NumberField,
  Section,
  SelectField,
  toast,
  useForm,
  useFormat,
} from "@repo/ui";
import { getRouteApi, Link } from "@tanstack/react-router";
import { GitCompareArrows, Globe, History, Package, ShieldCheck, Wrench } from "lucide-react";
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
import { sayTrouble } from "../../projects/trouble";
import { useWords } from "../../words";
import { useMe } from "../frame/frame";
import { Page } from "../frame/page";
import { Row, Rows } from "../frame/rows";
import { words as peopleWords } from "../people/words";
import { words as siteWords } from "../site/words";
import { orRefuseForm, orSay } from "../use-do";
import { words } from "./words";

const route = getRouteApi("/_app/installation");
type Version = Awaited<ReturnType<typeof openInstallation>>["versions"][number];

export function Installation() {
  const text = useWords(words);
  const { sitesDomain, emailsFrom, signInWith, domains } = route.useLoaderData();
  const { items, count } = useAttention();
  const steps = useOpenSteps();
  const ways: readonly string[] = signInWith;
  return (
    <Page
      title={text.title}
      state={
        count > 0 ? (
          <Mark tone="waiting">{text.needYou(count)}</Mark>
        ) : steps.length > 0 ? (
          <Mark tone="waiting">{text.stepsLeft(steps.length)}</Mark>
        ) : (
          <Mark tone="good">{text.allWell}</Mark>
        )
      }
      aside={
        <Section title={text.about}>
          <Facts
            items={[
              [text.addresses, `*.${sitesDomain}`],
              [text.emails, emailsFrom],
              [text.whoSignsIn, text.domains(domains)],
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
      {items}
      <FirstSteps />
      <Versions />
      <Sending />
      <Compare />
    </Page>
  );
}

/** What waits for an administrator, and how much that is. */
function useAttention() {
  const site = useWords(siteWords);
  const text = useWords(words);
  const { momentInside } = useFormat();
  const { restores, versions, troubled } = route.useLoaderData();
  const telling = useAction(tellAll);
  const giving = useAction(giveVersion);
  const untold = restores.filter(({ toldAt }) => toldAt === null);
  const stopped = versions.filter(({ isForAll, isStopped }) => isForAll && isStopped);
  const count = untold.length + stopped.length + troubled.length;
  const waits = { tone: "waiting", label: text.waits } as const;
  const items = count > 0 && (
    <Section title={text.attention}>
      <Rows label={text.attention}>
        {untold.map(({ id, from, until }) => (
          <Row
            key={id}
            icon={<History />}
            title={text.restores}
            detail={
              from
                ? text.restoredFrom(momentInside(from.getTime()), momentInside(until.getTime()))
                : text.restoredWithout(momentInside(until.getTime()))
            }
            state={waits}
            actions={[
              {
                label: text.tellAll,
                onAction: async () => {
                  const { told } = await orSay(telling.run)({ id });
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
          />
        ))}
        {stopped.map(({ id, name, refusedBy, problem }) => (
          <Row
            key={id}
            icon={<Package />}
            title={text.versionStopped(name)}
            detail={
              <>
                <p>{text.versionStoppedWhy}</p>
                {refusedBy !== null && <p>{text.refusedBy(refusedBy)}</p>}
                {problem !== null && <p>{problem}</p>}
              </>
            }
            state={{ tone: "bad", label: text.stopped }}
            actions={[
              {
                label: text.giveAgain,
                about: name,
                onAction: async () => {
                  await orSay(giving.run)({ id });
                },
                asks: {
                  kind: "publish",
                  question: text.giveAsk(name),
                  consequence: text.giveWhy,
                  confirm: text.giveAgain,
                },
              },
            ]}
          />
        ))}
        {troubled.map(({ name, trouble }) => (
          <Row
            key={name}
            icon={<Wrench />}
            title={name}
            link={<Link to="/sites/$name" params={{ name }} />}
            detail={sayTrouble(trouble, site)}
            state={{ tone: "bad", label: text.stuck }}
          />
        ))}
      </Rows>
    </Section>
  );
  return { items, count };
}

/** What a new installation still needs from somebody. */
function useOpenSteps(): readonly ("people" | "site")[] {
  const { administrators, sites } = route.useLoaderData();
  return [
    ...(administrators > 1 ? [] : (["people"] as const)),
    ...(sites > 0 ? [] : (["site"] as const)),
  ];
}

/** The way from a new installation to one that works. The records say how far it is. */
function FirstSteps() {
  const text = useWords(words);
  const { versions } = route.useLoaderData();
  const people = useWords(peopleWords);
  const { organizations } = useMe();
  const steps = useOpenSteps();
  if (!steps.length) return null;
  const hasPeople = !steps.includes("people");
  const hasSite = !steps.includes("site");
  const done = { tone: "good", label: text.done } as const;
  const open = { tone: "waiting", label: text.nextStep } as const;
  const hasVersion = versions.length > 0;
  return (
    <Section title={text.first} description={text.firstWhy}>
      <Rows label={text.first}>
        <Row
          icon={<Package />}
          title={text.firstVersion}
          detail={hasVersion ? text.firstVersionDone : text.noVersions}
          state={hasVersion ? done : { tone: "neutral", label: text.onItsWay }}
        />
        <Row
          icon={<ShieldCheck />}
          title={text.firstPeople}
          detail={text.firstPeopleWhy}
          state={hasPeople ? done : open}
          actions={hasPeople ? [] : [{ label: text.toPeople, link: <Link to="/people" /> }]}
        />
        <Row
          icon={<Globe />}
          title={text.firstSite}
          detail={organizations.length ? text.firstSiteWhy : people.firstOrganization}
          state={hasSite ? done : open}
          actions={
            hasSite
              ? []
              : organizations.length
                ? [{ label: text.toNewSite, link: <Link to="/sites/new" /> }]
                : [{ label: people.toOrganizations, link: <Link to="/organizations" /> }]
          }
        />
      </Rows>
    </Section>
  );
}

function Versions() {
  const text = useWords(words);
  const { versions } = route.useLoaderData();
  return (
    <Section title={text.versions} description={text.versionsWhy}>
      {versions.length ? (
        <Rows label={text.versions}>
          {versions.map((version) => (
            <VersionRow key={version.id} version={version} />
          ))}
        </Rows>
      ) : (
        <p className="text-muted-foreground">{text.noVersions}</p>
      )}
    </Section>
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
      description={text.sendingWhy}
      action={{ label: text.changeSending, onAction: () => setIsOpen(true) }}
    >
      <Facts
        items={[
          [text.notices, text.inADay(number(sending.forAll))],
          [text.letters, text.inADay(number(2 * sending.forAll))],
        ]}
      />
      {sending.sites.length > 0 && (
        <LinkList
          label={text.ownSending}
          rows={sending.sites.map(({ name, emailsADay }) => ({
            id: name,
            label: name,
            detail: text.inADay(number(emailsADay)),
            link: <Link to="/sites/$name/settings" params={{ name }} />,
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
          label={text.noticesADay}
          hint={text.noticesHint}
          min={1}
          max={mostEmailsADay}
          {...form.field("emailsADay")}
        />
      </FormDialog>
    </Section>
  );
}

function VersionRow({ version }: { readonly version: Version }) {
  const { id, name, storedAt, isForAll, isOlder, isStopped, waiting, problem } = version;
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
  const state = isStopped
    ? ({ tone: "bad", label: text.stopped } as const)
    : isForAll
      ? waiting
        ? ({ tone: "waiting", label: text.goesOut } as const)
        : ({ tone: "good", label: text.forAll } as const)
      : undefined;
  return (
    <>
      <Row
        icon={<Package />}
        title={name}
        detail={
          <>
            <p>
              {[
                text.published(momentInside(storedAt.getTime())),
                text.withIt(version.withIt),
                ...(waiting ? [text.waiting(waiting)] : []),
                ...(version.skipped ? [text.skipped(version.skipped)] : []),
              ].join(", ")}
            </p>
            {/* What stopped the one for all stands under what needs somebody. */}
            {!isForAll && version.refusedBy !== null && <p>{text.refusedBy(version.refusedBy)}</p>}
            {!isForAll && problem !== null && <p>{problem}</p>}
          </>
        }
        state={state}
        actions={
          isForAll
            ? []
            : [
                ...(online.length > 0
                  ? [{ label: text.tryIt, about: name, onAction: () => setIsTrying(true) }]
                  : []),
                give,
              ]
        }
      />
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
    </>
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
        <Rows label={text.records}>
          {found.map((one) => {
            const { title, detail, name } = describe(one);
            const adopted =
              one.kind === "unknown" && one.name !== null && one.projectId !== null
                ? { name: one.name, id: one.projectId }
                : null;
            return (
              <Row
                key={JSON.stringify(one)}
                icon={<GitCompareArrows />}
                title={title}
                link={name === null ? undefined : <Link to="/sites/$name" params={{ name }} />}
                detail={detail}
                actions={[
                  ...(one.kind === "runtime" && !one.working
                    ? [
                        {
                          label: site.makeAgain,
                          about: one.name,
                          asks: {
                            kind: "publish" as const,
                            question: site.makeAgainAsk(one.name),
                            consequence: site.makeAgainWhy,
                            confirm: site.makeAgain,
                          },
                          onAction: async () => {
                            await orSay(making.run)({ name: one.name });
                            await compare();
                          },
                        },
                      ]
                    : []),
                  ...(adopted
                    ? [{ label: text.adopt, about: title, onAction: () => setAdopting(adopted) }]
                    : []),
                ]}
              />
            );
          })}
        </Rows>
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
  const { organizations } = useMe();
  const { run } = useAction(adoptSite);
  const form = useForm<{ organization: string | null }>({
    saved: { organization: organizations.length === 1 ? (organizations[0]?.id ?? null) : null },
    required: ["organization"],
    save: async ({ organization }) =>
      orRefuseForm(run)({ ...found, organization: organization ?? "" }),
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
        label={text.organization}
        choices={organizations.map(({ id, name }) => ({ value: id, label: name }))}
        {...form.field("organization")}
      />
    </FormDialog>
  );
}
