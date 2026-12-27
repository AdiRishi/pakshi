import type { ProjectGrant } from "@repo/cloud-contract";
import { Button, Empty, Facts, Notice, RadioField } from "@repo/ui";
import { getRouteApi, Link } from "@tanstack/react-router";
import { useAction } from "pakshi/react";
import { type ReactNode, useState } from "react";

import { connect, connectProject, type openProjectConnection } from "../../pages/frame";
import { useWords } from "../../words";
import { useMe } from "../frame/frame";
import { Page } from "../frame/page";
import { words as frameWords } from "../frame/words";
import { orSay } from "../use-do";
import { words } from "./words";

const route = getRouteApi("/_app/connect");

export function Connect() {
  const text = useWords(words);
  const { request, computer } = route.useSearch();
  const asked = route.useLoaderData();
  if (!request)
    return (
      <Page title={text.incomplete}>
        <Empty title={text.incompleteWhy} />
      </Page>
    );
  return asked ? (
    <ForOneSite request={request} computer={computer} {...asked} />
  ) : (
    <ForAccount request={request} computer={computer} />
  );
}

export function NoSite() {
  const text = useWords(words);
  const { toSites } = useWords(frameWords);
  const { project = "" } = route.useSearch();
  const { email } = useMe();
  return (
    <Page title={text.noSite}>
      <Empty
        title={text.noSiteWhy(project, email)}
        action={{ label: toSites, link: <Link to="/sites" /> }}
      >
        {text.noSiteHelp}
      </Empty>
    </Page>
  );
}

interface Asked {
  readonly request: string;
  readonly computer: string;
}

interface ForOneSiteProps extends Asked {
  readonly target: Awaited<ReturnType<typeof openProjectConnection>>;
  /** Whether a computer of this name can already do everything that this person can. */
  readonly hasAccountLogin: boolean;
}

function ForOneSite({ request, computer, target, hasAccountLogin }: ForOneSiteProps) {
  const text = useWords(words);
  const { email } = useMe();
  const { run, value: code } = useAction(connectProject);
  const [access, setAccess] = useState<ProjectGrant["access"]>("preview");
  const { team, ...site } = target;
  if (code)
    return (
      <Code computer={computer} code={code}>
        <p>{text.codeFor[access](computer, site.project)}</p>
        <p>{text.siteCodeWhy}</p>
      </Code>
    );
  return (
    <Page title={text.connectSite(computer, site.project)}>
      <div className="grid max-w-prose gap-5">
        <Facts
          items={[
            [text.site, site.project],
            [text.team, team],
            [text.signedInAs, email],
          ]}
        />
        <RadioField
          label={text.access}
          value={access}
          onChange={(next) => {
            if (next) setAccess(next);
          }}
          choices={(["preview", "production"] as const).map((value) => ({
            value,
            label: text.accesses[value],
            hint: text.accessHints[value],
          }))}
        />
        <p>{text.never}</p>
        {hasAccountLogin ? (
          <Notice
            tone="waiting"
            title={text.alsoAccount(computer)}
            actions={[{ label: text.toComputers, link: <Link to="/account" /> }]}
          >
            {text.alsoAccountWhy}
          </Notice>
        ) : (
          <Notice title={text.onlyLogin}>{text.onlyLoginWhy}</Notice>
        )}
        <p className="text-muted-foreground">{text.onlyYours}</p>
        <Answers onAllow={() => orSay(run)({ request, computer, ...site, access })} />
      </div>
    </Page>
  );
}

function ForAccount({ request, computer }: Asked) {
  const text = useWords(words);
  const { email } = useMe();
  const { run, value: code } = useAction(connect);
  if (code)
    return (
      <Code computer={computer} code={code}>
        <p>{text.codeWhy}</p>
      </Code>
    );
  return (
    <Page title={text.connect(computer)}>
      <div className="grid max-w-prose gap-4">
        <p>{text.connectAs(email)}</p>
        <ul className="grid list-disc gap-1.5 ps-5">
          {text.can.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
        <p>{text.ratherOneSite}</p>
        <p className="text-muted-foreground">{text.onlyYou}</p>
        <Answers onAllow={() => orSay(run)({ request, computer })} />
      </div>
    </Page>
  );
}

function Answers({ onAllow }: { readonly onAllow: () => Promise<string> }) {
  const text = useWords(words);
  return (
    <div className="flex flex-wrap gap-2">
      <Button
        label={text.allow}
        variant="solid"
        onAction={async () => {
          await onAllow();
        }}
      />
      <Button label={text.no} link={<Link to="/sites" />} />
    </div>
  );
}

interface CodeProps {
  readonly computer: string;
  readonly code: string;
  readonly children: ReactNode;
}

function Code({ computer, code, children }: CodeProps) {
  const text = useWords(words);
  return (
    <Page title={text.code(computer)}>
      <p className="font-mono text-2xl font-semibold tracking-widest">
        {/* The button that had the focus is gone. */}
        <output ref={focus} tabIndex={-1}>
          {code}
        </output>
      </p>
      <div className="grid max-w-prose gap-3">{children}</div>
    </Page>
  );
}

const focus = (element: HTMLElement | null) => element?.focus();
