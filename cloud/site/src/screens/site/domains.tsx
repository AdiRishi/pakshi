import {
  type Action,
  CopyButton,
  Empty,
  FormDialog,
  Notice,
  Section,
  TextField,
  toast,
  useForm,
} from "@repo/ui";
import { getRouteApi } from "@tanstack/react-router";
import { Globe } from "lucide-react";
import { useAction } from "pakshi/react";
import { useState } from "react";

import { connectSiteDomain, type openDomains, removeSiteDomain } from "../../pages/settings";
import { useWords } from "../../words";
import { Outside } from "../anchor";
import { Row, Rows } from "../frame/rows";
import { orRefuseForm, orSay } from "../use-do";
import { useSite } from "./frame";
import { words } from "./settings-words";

const route = getRouteApi("/_app/sites/$name/domains");
type Domain = Extract<
  Awaited<ReturnType<typeof openDomains>>,
  { readonly domains: unknown }
>["domains"][number];

export function Domains() {
  const { name, live, permissions, canChange, address, ownAddress } = useSite();
  const found = route.useLoaderData();
  const text = useWords(words);
  const [isAdding, setIsAdding] = useState(false);
  const { run } = useAction(connectSiteDomain);
  const form = useForm({
    saved: { hostname: "" },
    required: ["hostname"],
    save: async ({ hostname }) =>
      orRefuseForm(run)({ name, hostname: hostname.trim(), main: false }),
  });
  if ("problem" in found) return <Notice tone="bad">{found.problem}</Notice>;
  // A domain leads to a release, so the platform refuses one before the first.
  if (!live && !found.domains.length)
    return <Empty title={text.noDomainYet}>{text.noDomainYetWhy(new URL(ownAddress).host)}</Empty>;
  const isOwnMain = address === ownAddress;
  const ownHost = new URL(ownAddress).host;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <Section
        title={text.domains}
        description={text.domainsWhy}
        action={
          permissions.includes("domains.manage") && canChange && live
            ? { label: text.addDomain, onAction: () => setIsAdding(true) }
            : undefined
        }
      >
        <Rows label={text.domains}>
          {found.domains.map((domain) => (
            <DomainRow key={domain.hostname} domain={domain} />
          ))}
          <Row
            icon={<Globe />}
            title={ownHost}
            {...(live && { link: <Outside href={ownAddress} /> })}
            detail={isOwnMain ? text.main : text.ownAddress}
            state={live ? { tone: "good", label: text.states.ready } : undefined}
          />
        </Rows>
      </Section>
      <FormDialog
        form={form}
        title={text.addDomain}
        submit={text.addDomain}
        done={text.domainAdded}
        isOpen={isAdding && permissions.includes("domains.manage") && canChange}
        onOpenChange={setIsAdding}
      >
        <TextField
          label={text.domain}
          hint={text.domainHint}
          autoComplete="off"
          {...form.field("hostname")}
        />
      </FormDialog>
    </div>
  );
}

function DomainRow({ domain }: { readonly domain: Domain }) {
  const { name, permissions, canChange } = useSite();
  const { hostname, main, state, problem, records } = domain;
  const text = useWords(words);
  const connecting = useAction(connectSiteDomain);
  const removing = useAction(removeSiteDomain);
  const isReady = state === "ready";
  const look = (isMain: boolean) => async () => {
    const now = await orSay(connecting.run)({ name, hostname, main: isMain });
    if (!isMain) toast.success(text.states[now.state]);
    else if (now.main) toast.success(text.isMain(hostname));
    else toast.error(text.notMain(hostname, text.states[now.state]));
  };
  const remove: Action = {
    label: text.removeDomain,
    onAction: async () => {
      await orSay(removing.run)({ name, hostname });
    },
    asks: {
      kind: "delete",
      question: text.removeDomainAsk(hostname),
      consequence: text.removeDomainWhy,
      confirm: text.removeDomain,
    },
  };
  const mayChange = permissions.includes("domains.manage") && canChange;
  return (
    <Row
      icon={<Globe />}
      title={hostname}
      {...(isReady && { link: <Outside href={`https://${hostname}`} /> })}
      detail={
        <>
          {main ? text.main : isReady ? text.alsoLeads : text.notYetLeads}
          {problem !== null && <p className="text-foreground">{problem}</p>}
        </>
      }
      state={{ tone: isReady ? "good" : "waiting", label: text.states[state] }}
      actions={
        mayChange && !isReady
          ? [{ label: text.lookAgain, about: hostname, onAction: look(false) }]
          : []
      }
      {...(mayChange && {
        more: {
          label: text.moreFor(hostname),
          groups: [
            isReady && !main ? [{ label: text.makeMain, onAction: look(true) }] : [],
            [remove],
          ],
        },
      })}
    >
      {!isReady && (
        <div className="bg-muted rounded-ui grid gap-3 p-3">
          <p>{text.records}</p>
          <dl className="grid gap-3">
            {records.map(({ type, name: recordName, value }) => (
              <div
                key={type}
                className="grid grid-cols-[4rem_minmax(0,1fr)] gap-x-3 gap-y-1 md:grid-cols-[5rem_minmax(0,1fr)_minmax(0,1fr)]"
              >
                <Part label={text.recordType}>{type}</Part>
                <Part label={text.recordName} copy={recordName} />
                <div className="col-start-2 md:col-start-auto">
                  <Part label={text.recordValue} copy={value} />
                </div>
              </div>
            ))}
          </dl>
        </div>
      )}
    </Row>
  );
}

/** One part of a DNS record. People paste each into a form of its own. */
function Part({
  label,
  copy,
  children = copy,
}: {
  readonly label: string;
  readonly copy?: string;
  readonly children?: string | undefined;
}) {
  const text = useWords(words);
  return (
    <div className="min-w-0">
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className="flex items-center gap-1">
        <code className="min-w-0 bg-transparent p-0 wrap-anywhere">{children}</code>
        {copy !== undefined && <CopyButton text={copy} label={text.copy(copy)} />}
      </dd>
    </div>
  );
}
