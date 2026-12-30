import type { ProjectGrant } from "@repo/cloud-contract";
import { Button, CopyButton, Empty, Facts, Notice, RadioField, Section, TextLink } from "@repo/ui";
import { getRouteApi, Link } from "@tanstack/react-router";
import { Check, Minus } from "lucide-react";
import { useAction } from "pakshi/react";
import { type ReactElement, type ReactNode, useState } from "react";

import { connect, connectProject, type openProjectConnection } from "../../pages/frame";
import { useWords } from "../../words";
import { useMe } from "../frame/frame";
import { Page } from "../frame/page";
import { words as frameWords } from "../frame/words";
import { tasks } from "../people/permission-words";
import { orSay } from "../use-do";
import { WithSiteCommand } from "./site-command";
import { words } from "./words";

const route = getRouteApi("/_app/connect");

export function Connect() {
  const text = useWords(words);
  const { toSites } = useWords(frameWords);
  const { request, computer } = route.useSearch();
  const asked = route.useLoaderData();
  if (!request)
    return (
      <Page title={text.incomplete}>
        <Empty title={text.incompleteWhy} action={{ label: toSites, link: <Link to="/sites" /> }}>
          {text.incompleteHelp}
        </Empty>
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
  const labels = useWords(tasks);
  const [choice, setChoice] = useState<ProjectGrant["access"]>("preview");
  const { organization, site, canRead, options } = target;
  const selected = options.find(({ access }) => access === choice) ?? options[0];
  if (!selected) return <NoSite />;
  const { access, permissions } = selected;
  const link = canRead ? <Link to="/sites/$name" params={{ name: site.project }} /> : null;
  if (code)
    return (
      <Code
        computer={computer}
        code={code}
        where={text.typeThere}
        then={text.afterwards[access](site.project)}
        next={
          link
            ? { label: text.toSite(site.project), link }
            : { label: text.toSites, link: <Link to="/sites" /> }
        }
      />
    );
  return (
    <Page title={text.connectSite(computer, site.project)} facts={text.onlyYours}>
      <Column>
        <Section title={text.asked}>
          <Facts
            items={[
              [text.computer, computer],
              [
                text.site,
                link ? (
                  <TextLink key="site" link={link}>
                    {site.project}
                  </TextLink>
                ) : (
                  site.project
                ),
              ],
              [text.organization, organization],
              [text.signedInAs, email],
            ]}
          />
        </Section>
        <Section title={text.access}>
          <RadioField
            label={text.accessWhy}
            value={access}
            onChange={(next) => {
              if (next) setChoice(next);
            }}
            choices={options.map(({ access: value }) => ({
              value,
              label: text.accesses[value],
              hint: text.accessHints[value],
            }))}
          />
          <Abilities
            can={permissions.map((permission) => labels[permission].label)}
            cannot={text.never[access]}
          >
            {access === "production" && !canRead && <p>{text.needsStatus}</p>}
            {access === "production" && (
              <div className="grid gap-1.5">
                <h3>{text.codeRisk}</h3>
                <p>{text.codeRiskWhy}</p>
              </div>
            )}
          </Abilities>
        </Section>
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
        <Answers
          label={text.allowTo[access]}
          onAllow={() => orSay(run)({ request, computer, ...site, access })}
        />
      </Column>
    </Page>
  );
}

function ForAccount({ request, computer }: Asked) {
  const text = useWords(words);
  const { email } = useMe();
  const { run, value: code } = useAction(connect);
  if (code)
    return (
      <Code
        computer={computer}
        code={code}
        where={text.typeInTerminal}
        then={text.afterwardsAll}
        next={{ label: text.toSites, link: <Link to="/sites" /> }}
      />
    );
  return (
    <Page title={text.connect(computer)} facts={text.onlyYou}>
      <Column>
        <Section title={text.asked}>
          <Facts
            items={[
              [text.computer, computer],
              [text.site, text.allSites],
              [text.signedInAs, email],
            ]}
          />
        </Section>
        <Section title={text.access} description={text.asYou}>
          <Abilities can={text.can} cannot={[]} />
        </Section>
        <Notice title={text.ratherOneSite}>
          <WithSiteCommand>{text.ratherOneSiteWhy}</WithSiteCommand>
        </Notice>
        <Answers label={text.allow} onAllow={() => orSay(run)({ request, computer })} />
      </Column>
    </Page>
  );
}

const Column = ({ children }: { readonly children: ReactNode }) => (
  <div className="grid max-w-2xl grid-cols-[minmax(0,1fr)] gap-4">{children}</div>
);

/** What a login lets a computer do, and what it never does. */
function Abilities({
  can,
  cannot,
  children,
}: {
  readonly can: readonly string[];
  readonly cannot: readonly string[];
  /** What follows from it, beside what the login itself may do. */
  readonly children?: ReactNode;
}) {
  const text = useWords(words);
  const list = (title: string, icon: ReactNode, lines: readonly string[]) =>
    lines.length > 0 && (
      <div className="grid gap-1.5">
        <h3>{title}</h3>
        <ul className="grid gap-1.5">
          {lines.map((line) => (
            <li key={line} className="flex gap-2 [&>svg]:mt-0.5 [&>svg]:size-4 [&>svg]:shrink-0">
              {icon}
              {line}
            </li>
          ))}
        </ul>
      </div>
    );
  return (
    <div className="border-border grid gap-4 border-t pt-3" aria-live="polite">
      {list(text.itCan, <Check aria-hidden className="text-success" />, can)}
      {list(text.itCannot, <Minus aria-hidden className="text-muted-foreground" />, cannot)}
      {children}
    </div>
  );
}

function Answers({
  label,
  onAllow,
}: {
  readonly label: string;
  readonly onAllow: () => Promise<string>;
}) {
  const text = useWords(words);
  return (
    <div className="flex flex-wrap gap-2">
      <Button
        label={label}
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
  /** Where the command waits for it. */
  readonly where: string;
  /** What the computer can do from then on. */
  readonly then: string;
  readonly next: { readonly label: string; readonly link: ReactElement };
}

function Code({ computer, code, where, then, next }: CodeProps) {
  const text = useWords(words);
  return (
    <Page title={text.code(computer)} facts={text.codeFacts}>
      <Column>
        <Section title={text.yourCode}>
          <div className="bg-muted rounded-ui flex items-center justify-between gap-2 py-2 ps-4 pe-2">
            <p className="font-mono text-2xl font-semibold tracking-widest">
              {/* The button that had the focus is gone. */}
              <output ref={focus} tabIndex={-1} className="outline-none">
                {code}
              </output>
            </p>
            <CopyButton text={code} label={text.copyCode} />
          </div>
          <ol className="grid list-decimal gap-1.5 ps-5">
            <li>{where}</li>
            <li>{then}</li>
            <li>{text.endIt}</li>
          </ol>
        </Section>
        <div className="flex flex-wrap gap-2">
          <Button {...next} />
          <Button label={text.toComputers} link={<Link to="/account" />} />
        </div>
      </Column>
    </Page>
  );
}

const focus = (element: HTMLElement | null) => element?.focus();
