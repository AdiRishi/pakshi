import {
  Disclosure,
  Form,
  RadioField,
  Section,
  TextField,
  TextLink,
  toast,
  useForm,
  useFormat,
} from "@repo/ui";
import { getRouteApi } from "@tanstack/react-router";
import { Fingerprint, Laptop, LogOut, MonitorSmartphone, Trash2 } from "lucide-react";
import { useAction, useNewPasskey } from "pakshi/react";
import { useState } from "react";

import { removePasskey, saveDetails, signOut } from "../../pages/account";
import { chooseLanguage, disconnectComputer } from "../../pages/frame";
import { useWords } from "../../words";
import { Anchor } from "../anchor";
import { LoginCommand, useMe } from "../frame/frame";
import { Page } from "../frame/page";
import { Row, Rows } from "../frame/rows";
import { words as peopleWords } from "../people/words";
import { orRefuseForm, orSay } from "../use-do";
import { useGrantWords } from "./grants";
import { WithSiteCommand } from "./site-command";
import { words } from "./words";

const route = getRouteApi("/_app/account");

export function Account() {
  const text = useWords(words);
  const { roles, roleIn } = useWords(peopleWords);
  const { isAdministrator, organizations } = useMe();
  const role = isAdministrator
    ? roles.administrator
    : organizations
        .map(({ name, canManage }) => roleIn[canManage ? "owner" : "member"](name))
        .join(", ");
  return (
    <Page title={text.title} facts={role || undefined}>
      <div className="grid max-w-3xl grid-cols-[minmax(0,1fr)] gap-4">
        <Details />
        <Computers />
        <Passkeys />
        <Language />
        <Leaving />
      </div>
    </Page>
  );
}

function Details() {
  const { account } = route.useLoaderData();
  const text = useWords(words);
  const { run } = useAction(saveDetails);
  const form = useForm({
    saved: { name: account.name ?? "" },
    save: async ({ name }) => orRefuseForm(run)({ name: name.trim() || null }),
  });
  return (
    <Form form={form}>
      <TextField
        label={text.name}
        hint={text.nameHint}
        autoComplete="name"
        maxLength={200}
        {...form.field("name")}
      />
      <p className="wrap-anywhere">
        {text.signedInWith(account.email)}{" "}
        {/* This is a page of Pakshi, which the router doesn't know. */}
        <TextLink link={<Anchor href="/pakshi/account/email" />}>{text.newAddress}</TextLink>
      </p>
    </Form>
  );
}

function Computers() {
  const text = useWords(words);
  const describe = useGrantWords();
  const { momentInside } = useFormat();
  const { computers, loginDays } = route.useLoaderData();
  const { run } = useAction(disconnectComputer);
  const [isConnecting, setIsConnecting] = useState(false);
  return (
    <Section
      title={text.computers}
      description={computers.length ? text.computersWhy(loginDays) : text.noComputers}
    >
      {computers.length > 0 && (
        <Rows label={text.computers}>
          {computers.map(({ id, computer, grant, usedAt }) => {
            const { label, yours } = describe(grant);
            return (
              <Row
                key={id}
                icon={<Laptop />}
                title={computer}
                detail={
                  <>
                    <p>{yours}</p>
                    <p>{text.lastUsed(momentInside(usedAt.getTime()))}</p>
                  </>
                }
                end={label}
                actions={[
                  {
                    label: text.disconnect,
                    about: `${computer}, ${label}`,
                    onAction: async () => {
                      await orSay(run)({ id });
                    },
                    asks: {
                      kind: "stop",
                      question: text.disconnectAsk(computer),
                      consequence: text.disconnectWhy(yours),
                      confirm: text.disconnect,
                    },
                  },
                ]}
              />
            );
          })}
        </Rows>
      )}
      <Disclosure
        title={text.connectOne}
        isOpen={isConnecting || !computers.length}
        onOpenChange={setIsConnecting}
      >
        <div className="grid grid-cols-[minmax(0,1fr)] gap-3 pt-2">
          <p>{text.connectWhy}</p>
          <LoginCommand label={text.copyCommand} />
          <p className="text-muted-foreground">
            <WithSiteCommand>{text.connectAgent}</WithSiteCommand>
          </p>
        </div>
      </Disclosure>
    </Section>
  );
}

function Passkeys() {
  const {
    account: { passkeys },
  } = route.useLoaderData();
  const text = useWords(words);
  const { momentInside } = useFormat();
  const { isPossible, pending, problem, isDone, add } = useNewPasskey();
  const { run } = useAction(removePasskey);
  if (!isPossible && !passkeys.length) return null;
  return (
    <Section
      title={text.passkeys}
      description={text.passkeysWhy}
      action={
        isPossible ? { label: text.addPasskey, isDisabled: pending, onAction: add } : undefined
      }
    >
      {passkeys.length > 0 && (
        <Rows label={text.passkeys}>
          {passkeys.map(({ id, browser, system, addedAt, elsewhere }) => {
            const name = text.passkeyOn(browser, system);
            return (
              <Row
                key={id}
                icon={<Fingerprint />}
                title={name}
                detail={
                  <>
                    <p>{text.addedAt(momentInside(addedAt.getTime()))}</p>
                    {elsewhere !== null && <p>{text.passkeyElsewhere(elsewhere)}</p>}
                  </>
                }
                actions={[
                  {
                    label: text.deletePasskey,
                    about: name,
                    onAction: async () => {
                      await orSay(run)({ id });
                    },
                    asks: {
                      kind: "delete",
                      question: text.deletePasskeyAsk(name),
                      consequence: text.deletePasskeyWhy,
                      confirm: text.deletePasskey,
                    },
                  },
                ]}
              />
            );
          })}
        </Rows>
      )}
      {isDone && <output>{text.passkeyAdded}</output>}
      {problem !== null && (
        <p role="alert" className="text-destructive">
          {problem}
        </p>
      )}
    </Section>
  );
}

function Language() {
  const text = useWords(words);
  const { language } = useMe();
  const { run } = useAction(chooseLanguage);
  return (
    <Section title={text.language}>
      <RadioField
        label={text.languageWhy}
        value={language}
        onChange={(next) => {
          if (next) orSay(run)({ language: next }).catch(() => toast.error(text.notSaved));
        }}
        choices={(["en", "fr"] as const).map((value) => ({
          value,
          label: text.languages[value],
        }))}
      />
    </Section>
  );
}

function Leaving() {
  const text = useWords(words);
  const { isAdministrator, organizations } = useMe();
  const beforeDeletion = isAdministrator
    ? text.administrator
    : organizations.length
      ? text.leaveFirst
      : null;
  const { run } = useAction(signOut);
  return (
    <Section title={text.leaving}>
      <Rows label={text.leaving}>
        <Row
          icon={<LogOut />}
          title={text.here}
          actions={[
            {
              label: text.signOut,
              onAction: async () => {
                await orSay(run)({ everywhere: false });
              },
            },
          ]}
        />
        <Row
          icon={<MonitorSmartphone />}
          title={text.everywhere}
          detail={text.everywhereWhy}
          actions={[
            {
              label: text.signOutEverywhere,
              onAction: async () => {
                await orSay(run)({ everywhere: true });
              },
            },
          ]}
        />
        <Row
          icon={<Trash2 />}
          title={text.delete}
          detail={beforeDeletion ?? text.deleteWhy}
          actions={
            beforeDeletion
              ? []
              : [{ label: text.toDelete, link: <Anchor href="/pakshi/account/delete" /> }]
          }
        />
      </Rows>
    </Section>
  );
}
