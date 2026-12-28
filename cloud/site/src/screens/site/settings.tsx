import { mostEmailsADay } from "@repo/cloud-contract/limits";
import {
  Button,
  CopyText,
  Dialog,
  Facts,
  FormDialog,
  LongTextField,
  Loading,
  Mark,
  MomentField,
  Notice,
  NumberField,
  PasswordField,
  RadioField,
  Section,
  SelectField,
  TextField,
  toast,
  useForm,
  useFormat,
} from "@repo/ui";
import { getRouteApi } from "@tanstack/react-router";
import { useAction } from "pakshi/react";
import { useEffect, useState } from "react";

import {
  connectSiteDomain,
  forgetSecret,
  limitEmails,
  addDeployKey,
  type openSettings,
  readSecrets,
  removeSiteDomain,
  renewSiteKey,
  saveSecret,
  stopKey,
} from "../../pages/settings";
import { moveToTeam, rewindSite, startDeletion, takeSiteOffline } from "../../pages/site";
import { useWords } from "../../words";
import { useMe } from "../frame/frame";
import { Line, Lines } from "../frame/lines";
import { orRefuseForm, orSay } from "../use-do";
import { useSite } from "./frame";
import { words } from "./settings-words";
import { words as siteWords } from "./words";

const route = getRouteApi("/_app/sites/$name/settings");

export function Settings() {
  const { name, isLead, isAdministrator, state, live, deletedBy } = useSite();
  const { otherTeams } = route.useLoaderData();
  const text = useWords(words);
  const site = useWords(siteWords);
  const canChange = state !== "offline" && state !== "paused" && state !== "deleted";
  if (state === "deleted")
    return <Notice title={site.deletedNow(deletedBy)}>{text.afterItIsBack}</Notice>;
  return (
    <div className="grid max-w-3xl gap-4">
      <Domains canChange={isLead && canChange} />
      <Secrets canChange={canChange} />
      <Keys canChange={isLead} />
      <Emails canChange={isAdministrator} />
      <Section title={text.data} description={text.dataWhy}>
        {isLead && live && canChange ? (
          <div className="flex flex-wrap gap-2">
            <Rewind />
            <SignOutAll />
          </div>
        ) : (
          <p className="text-muted-foreground">
            {!isLead ? text.onlyLeads : live ? text.afterItIsOnline : text.noRecordsYet}
          </p>
        )}
        {isLead && live && (
          <div className="grid max-w-xl gap-1.5">
            <p>
              <span className="font-semibold">{text.backup}.</span> {text.backupWhy}
            </p>
            <CopyText text={`npx pakshi backup ../${name}-backup`} label={text.copyCommand} />
          </div>
        )}
      </Section>
      {isLead && canChange && (
        <>
          {otherTeams.length > 0 && (
            <Section title={text.move} description={text.moveWhy}>
              <Move teams={otherTeams} />
            </Section>
          )}
          <GoOffline />
          <Section title={text.delete} description={text.deleteWhy}>
            <Delete />
          </Section>
        </>
      )}
    </div>
  );
}

function Domains({ canChange }: { readonly canChange: boolean }) {
  const { name, ownAddress } = useSite();
  const { domains: found } = route.useLoaderData();
  const text = useWords(words);
  const [isAdding, setIsAdding] = useState(false);
  const connecting = useAction(connectSiteDomain);
  const removing = useAction(removeSiteDomain);
  const form = useForm({
    saved: { hostname: "" },
    required: ["hostname"],
    save: async ({ hostname }) =>
      orRefuseForm(connecting.run)({ name, hostname: hostname.trim(), main: false }),
  });
  return (
    <div id="domains" className="scroll-mt-(--frame-top)">
      <Section
        title={text.domains}
        description={text.domainsWhy(new URL(ownAddress).host)}
        action={
          canChange ? { label: text.addDomain, onAction: () => setIsAdding(true) } : undefined
        }
      >
        {"problem" in found ? (
          <Notice tone="bad">{found.problem}</Notice>
        ) : (
          found.domains.length > 0 && (
            <Lines>
              {found.domains.map(({ hostname, main, state, problem, records }) => (
                <Line
                  key={hostname}
                  title={hostname}
                  detail={
                    <>
                      <Mark tone={state === "ready" ? "good" : "waiting"}>
                        {text.states[state]}
                      </Mark>
                      {main && `, ${text.main.toLowerCase()}`}
                      {problem !== null && <p className="wrap-anywhere">{problem}</p>}
                    </>
                  }
                  actions={
                    canChange
                      ? [
                          {
                            label: state === "ready" && !main ? text.makeMain : text.lookAgain,
                            about: hostname,
                            onAction: async () => {
                              const isMain = state === "ready" && !main;
                              await orSay(connecting.run)({ name, hostname, main: isMain });
                              toast.success(text.lookedAgain);
                            },
                          },
                          {
                            label: text.removeDomain,
                            about: hostname,
                            onAction: async () => {
                              await orSay(removing.run)({ name, hostname });
                            },
                            asks: {
                              kind: "delete",
                              question: text.removeDomainAsk(hostname),
                              consequence: text.removeDomainWhy,
                              confirm: text.removeDomain,
                            },
                          },
                        ]
                      : []
                  }
                >
                  {state !== "ready" && (
                    <div className="grid gap-3">
                      <p>{text.records}</p>
                      {records.map(({ type, name: recordName, value }) => (
                        <Facts
                          key={type}
                          items={[
                            [text.recordType, type],
                            [
                              text.recordName,
                              <CopyText
                                key="name"
                                text={recordName}
                                label={text.copy(recordName)}
                              />,
                            ],
                            [
                              text.recordValue,
                              <CopyText key="value" text={value} label={text.copy(value)} />,
                            ],
                          ]}
                        />
                      ))}
                    </div>
                  )}
                </Line>
              ))}
            </Lines>
          )
        )}
        <FormDialog
          form={form}
          title={text.addDomain}
          submit={text.addDomain}
          done={text.domainAdded}
          isOpen={isAdding}
          onOpenChange={setIsAdding}
        >
          <TextField
            label={text.domain}
            hint={text.domainHint}
            autoComplete="off"
            {...form.field("hostname")}
          />
        </FormDialog>
      </Section>
    </div>
  );
}

interface Wanted {
  /** `null` for one whose name somebody still types. */
  readonly name: string | null;
  readonly reader: "site" | "runtime";
}

function Secrets({ canChange }: { readonly canChange: boolean }) {
  const { name, refused } = useSite();
  const text = useWords(words);
  const [data, setData] = useState<Awaited<ReturnType<typeof readSecrets>>>();
  const [changes, setChanges] = useState(0);
  // Cloudflare is asked for them, and only so often. `useQuery` would ask with each refresh of the page.
  useEffect(() => {
    let isOver = false;
    readSecrets({ name }).then(
      (found) => !isOver && setData(found),
      () => !isOver && setData({ problem: text.secretsNotRead }),
    );
    return () => {
      isOver = true;
    };
  }, [name, refused?.build, changes, text]);
  const deleting = useAction(forgetSecret);
  const [wanted, setWanted] = useState<Wanted | null>(null);
  const isFound = data && !("problem" in data);
  const missing = isFound ? data.missing : [];
  const groups = [
    {
      title: text.required,
      why: text.requiredWhy,
      items: missing.filter(({ company }) => company === null),
    },
    {
      title: text.forPaying,
      why: text.forPayingWhy,
      items: missing.filter(({ company }) => company !== null),
    },
  ].filter(({ items }) => items.length);
  return (
    <div id="secrets" className="scroll-mt-(--frame-top)">
      <Section
        title={text.secrets}
        description={text.secretsWhy}
        action={
          canChange
            ? { label: text.newSecret, onAction: () => setWanted({ name: null, reader: "site" }) }
            : undefined
        }
      >
        {!data && <Loading lines={2} />}
        {data && "problem" in data && <Notice tone="bad">{data.problem}</Notice>}
        {canChange &&
          groups.map(({ title, why, items }) => (
            <Notice
              key={title}
              tone="waiting"
              title={title}
              actions={items.map((item) => ({
                label: `${text.set} ${item.name}`,
                onAction: () => setWanted(item),
              }))}
            >
              {why}
            </Notice>
          ))}
        {isFound &&
          (data.saved.length ? (
            <Lines>
              {data.saved.map((secret) => (
                <Line
                  key={secret.name}
                  title={secret.name}
                  detail={text.readers[secret.reader]}
                  actions={
                    canChange
                      ? [
                          {
                            label: text.replace,
                            about: secret.name,
                            onAction: () => setWanted(secret),
                          },
                          {
                            label: text.deleteSecret,
                            about: secret.name,
                            onAction: async () => {
                              await orSay(deleting.run)({ name, secret: secret.name });
                              setChanges((count) => count + 1);
                            },
                            asks: {
                              kind: "delete",
                              question: text.deleteSecretAsk(secret.name),
                              consequence: text.deleteSecretWhy,
                              confirm: text.deleteSecret,
                            },
                          },
                        ]
                      : []
                  }
                />
              ))}
            </Lines>
          ) : (
            <p className="text-muted-foreground">{text.noSecrets}</p>
          ))}
        {wanted && (
          <SetSecret
            key={wanted.name}
            wanted={wanted}
            onClose={() => {
              setWanted(null);
              setChanges((count) => count + 1);
            }}
          />
        )}
      </Section>
    </div>
  );
}

function SetSecret({ wanted, onClose }: { readonly wanted: Wanted; readonly onClose: () => void }) {
  const { name: site } = useSite();
  const text = useWords(words);
  const { run } = useAction(saveSecret);
  const form = useForm<{ name: string; value: string; reader: "site" | "runtime" | null }>({
    saved: { name: wanted.name ?? "", value: "", reader: wanted.reader },
    required: ["name", "value", "reader"],
    save: async ({ name, value, reader }) =>
      orRefuseForm(run)({
        name: site,
        secrets: [{ name: name.trim(), value, reader: reader ?? "site" }],
      }),
  });
  return (
    <FormDialog
      form={form}
      title={wanted.name ?? text.newSecret}
      submit={text.saveSecret}
      done={text.secretSaved}
      isOpen
      onOpenChange={onClose}
    >
      {wanted.name === null && (
        <>
          <TextField
            label={text.secretName}
            hint={text.secretNameHint}
            autoComplete="off"
            {...form.field("name")}
          />
          <RadioField
            label={text.reader}
            choices={(["site", "runtime"] as const).map((value) => ({
              value,
              label: text.readers[value],
            }))}
            {...form.field("reader")}
          />
        </>
      )}
      <PasswordField
        label={text.secretValue}
        autoComplete="new-password"
        {...form.field("value")}
      />
    </FormDialog>
  );
}

function Keys({ canChange }: { readonly canChange: boolean }) {
  const { address } = useMe();
  const { name } = useSite();
  const { keys } = route.useLoaderData();
  const text = useWords(words);
  const { momentInside } = useFormat();
  const making = useAction(addDeployKey);
  const ending = useAction(stopKey);
  const [isMaking, setIsMaking] = useState(false);
  const [made, setMade] = useState<string>();
  const form = useForm({
    saved: { keyName: "" },
    required: ["keyName"],
    save: async ({ keyName }) => {
      setMade(await orSay(making.run)({ name, keyName }));
      setIsMaking(false);
    },
  });
  return (
    <Section
      title={text.keys}
      description={text.keysWhy}
      action={canChange ? { label: text.newKey, onAction: () => setIsMaking(true) } : undefined}
    >
      {keys.length ? (
        <Lines>
          {keys.map(({ id, name: keyName, madeBy, usedAt }) => (
            <Line
              key={id}
              title={keyName}
              detail={
                madeBy === null
                  ? text.keyDead
                  : text.madeBy(madeBy, usedAt && momentInside(usedAt.getTime()))
              }
              actions={
                canChange
                  ? [
                      {
                        label: text.endKey,
                        about: keyName,
                        onAction: async () => {
                          await orSay(ending.run)({ name, id });
                        },
                        asks: {
                          kind: "delete",
                          question: text.endKeyAsk(keyName),
                          consequence: text.endKeyWhy,
                          confirm: text.endKey,
                        },
                      },
                    ]
                  : []
              }
            />
          ))}
        </Lines>
      ) : (
        <p className="text-muted-foreground">{text.noKeys}</p>
      )}
      <FormDialog
        form={form}
        title={text.newKey}
        submit={text.newKey}
        isOpen={isMaking}
        onOpenChange={setIsMaking}
        needsPerson={{ kind: "allow", consequence: text.keysWhy }}
      >
        <TextField label={text.keyFor} hint={text.keyForHint} {...form.field("keyName")} />
      </FormDialog>
      <Dialog
        title={text.keyMade}
        description={text.keyStore(address)}
        isOpen={made !== undefined}
        onOpenChange={() => setMade(undefined)}
      >
        <CopyText text={made ?? ""} label={text.copy(text.keys)} />
      </Dialog>
    </Section>
  );
}

function Emails({ canChange }: { readonly canChange: boolean }) {
  const { name } = useSite();
  const {
    emails: { own, forAll },
  } = route.useLoaderData();
  const text = useWords(words);
  const { number } = useFormat();
  const { run } = useAction(limitEmails);
  const [isOpen, setIsOpen] = useState(false);
  const form = useForm<{ emailsADay: number | null }>({
    saved: { emailsADay: own },
    save: async ({ emailsADay }) => orRefuseForm(run)({ name, emailsADay }),
  });
  const most = own ?? forAll;
  return (
    <div id="emails" className="scroll-mt-(--frame-top)">
      <Section
        title={text.emails}
        description={text.emailsWhy(number(most), number(2 * most))}
        action={
          canChange ? { label: text.changeEmails, onAction: () => setIsOpen(true) } : undefined
        }
      >
        <FormDialog
          form={form}
          title={text.emails}
          submit={text.changeEmails}
          done={text.emailsSaved}
          isOpen={isOpen}
          onOpenChange={setIsOpen}
        >
          <NumberField
            label={text.notices}
            hint={text.noticesHint(number(forAll))}
            min={1}
            max={mostEmailsADay}
            {...form.field("emailsADay")}
          />
        </FormDialog>
      </Section>
    </div>
  );
}

function Rewind() {
  const { name } = useSite();
  const text = useWords(words);
  const { run } = useAction(rewindSite);
  const [isOpen, setIsOpen] = useState(false);
  const form = useForm<{ to: string | null }>({
    saved: { to: null },
    required: ["to"],
    // On the clock of this computer, as the field shows it.
    save: async ({ to }) => orRefuseForm(run)({ name, to: new Date(to ?? "") }),
  });
  return (
    <>
      <Button label={`${text.rewind}…`} onAction={() => setIsOpen(true)} />
      <FormDialog
        form={form}
        title={text.rewindAsk}
        submit={text.rewindYes}
        done={text.rewindStarted}
        isOpen={isOpen}
        onOpenChange={setIsOpen}
        needsPerson={{ kind: "delete", consequence: text.rewindWhy }}
      >
        <MomentField label={text.rewindTo} hint={text.rewindHint} {...form.field("to")} />
      </FormDialog>
    </>
  );
}

function SignOutAll() {
  const { name } = useSite();
  const text = useWords(words);
  const { run } = useAction(renewSiteKey);
  return (
    <Button
      label={`${text.signOutAll}…`}
      onAction={async () => {
        await orSay(run)({ name });
        toast.success(text.signedOut);
      }}
      asks={{
        kind: "allow",
        question: text.signOutAllAsk,
        consequence: text.signOutAllWhy,
        confirm: text.signOutAll,
      }}
    />
  );
}

function Move({
  teams,
}: {
  readonly teams: Awaited<ReturnType<typeof openSettings>>["otherTeams"];
}) {
  const { name } = useSite();
  const text = useWords(words);
  const { run } = useAction(moveToTeam);
  const [isOpen, setIsOpen] = useState(false);
  const form = useForm<{ team: string | null }>({
    saved: { team: null },
    required: ["team"],
    save: async ({ team }) => {
      const { hasMoved, team: to } = await orSay(run)({ name, team: team ?? "" });
      toast.success(hasMoved ? text.moved(to) : text.movesLater(to));
      setIsOpen(false);
    },
  });
  const chosen = teams.find(({ name }) => name === form.values.team);
  const needsAccepting = chosen !== undefined && !chosen.isLed;
  return (
    <div>
      <Button label={`${text.move}…`} onAction={() => setIsOpen(true)} />
      <FormDialog
        form={form}
        title={text.move}
        submit={needsAccepting ? text.offerIt(chosen.name) : text.moveIt}
        isOpen={isOpen}
        onOpenChange={setIsOpen}
        needsPerson={{
          kind: "allow",
          consequence: needsAccepting ? text.offerWhy(chosen.name) : text.moveNow,
        }}
      >
        <SelectField
          label={text.moveTo}
          choices={teams.map(({ name }) => ({ value: name, label: name }))}
          {...form.field("team")}
        />
      </FormDialog>
    </div>
  );
}

/** Before its first release, there is nothing to take offline. Then this only stops deployments. */
function GoOffline() {
  const { name, live } = useSite();
  const text = useWords(words);
  const say = live ? text.offline : text.pause;
  const { run } = useAction(takeSiteOffline);
  const [isOpen, setIsOpen] = useState(false);
  const form = useForm({
    saved: { why: "" },
    save: async ({ why }) => orRefuseForm(run)({ name, why: why.trim() || null }),
  });
  return (
    <Section title={say.title} description={say.why}>
      <div>
        <Button label={`${say.doIt}…`} onAction={() => setIsOpen(true)} />
      </div>
      <FormDialog
        form={form}
        title={say.title}
        submit={say.doIt}
        done={say.done}
        isOpen={isOpen}
        onOpenChange={setIsOpen}
        needsPerson={{ kind: "delete", consequence: say.why }}
      >
        <LongTextField label={text.stopReason} rows={3} {...form.field("why")} />
      </FormDialog>
    </Section>
  );
}

function Delete() {
  const { name } = useSite();
  const text = useWords(words);
  const { run } = useAction(startDeletion);
  return (
    <div>
      <Button
        label={text.delete}
        onAction={async () => {
          await orSay(run)({ name });
        }}
        asks={{
          kind: "delete",
          question: text.deleteAsk(name),
          consequence: text.deleteWhy,
          confirm: text.delete,
        }}
      />
    </div>
  );
}
