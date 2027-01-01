import {
  Button,
  Dialog,
  Facts,
  Loaded,
  Mark,
  Notice,
  Section,
  Timeline,
  toast,
  type Page as PageOfUi,
} from "@repo/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { Pencil, Plus, ReceiptText } from "lucide-react";
import { useState, type ComponentProps } from "react";

import { useHistoryOf } from "../../activity/use-history.tsx";
import { api, ask } from "../../api.ts";
import { hidesAmounts } from "../../fields/values.ts";
import { useWords } from "../../i18n/words.ts";
import { Paper } from "../../invoices/paper.tsx";
import { useCan } from "../../shell/me.ts";
import { Page } from "../../shell/page.tsx";
import { useSite } from "../../shell/site.ts";
import { refreshIssuers, type Issuer, type IssuerVersion } from "./data.ts";
import { changesBetween, useIssuerFacts } from "./use-issuer-facts.ts";
import { inputOf, valuesOf } from "./values.ts";
import { words } from "./words.ts";

interface OverviewProps {
  issuer: Issuer;
  /** How many there are besides. */
  others: number;
  /** How many invoices wait for their number. */
  waiting: number;
  back: ComponentProps<typeof PageOfUi>["back"];
}

/** One business as its next invoice names it, the numbers that come next, and what it was before. */
export function IssuerOverview({ issuer, others, waiting, back }: OverviewProps) {
  const text = useWords(words);
  const client = useQueryClient();
  const navigate = useNavigate();
  const { shop } = useSite();
  const can = useCan();
  const { id, legalName, isMain, next } = issuer;
  const hidden = hidesAmounts(issuer.collects);
  const { identity, numbers, rest } = useIssuerFacts()(issuer);
  const history = useHistoryOf({ kind: "issuer", collection: null, id, name: legalName });
  return (
    <Page
      title={legalName}
      {...(back && { back })}
      state={<Mark tone="good">{text.issuing}</Mark>}
      facts={isMain ? text.why : text.whyOther}
      actions={
        hidden
          ? []
          : [
              {
                label: text.edit,
                icon: <Pencil aria-hidden />,
                link: <Link to="/settings/invoices/$id/edit" params={{ id }} />,
              },
            ]
      }
      more={[
        [
          ...(can("payments.read") ? [seeInvoices(id, text.seeInvoices)] : []),
          {
            label: text.add,
            icon: <Plus aria-hidden />,
            link: <Link to="/settings/invoices/new" />,
          },
        ],
        history,
        [
          {
            label: text.remove,
            onAction: async () => {
              await api.call("invoices.remove_issuer", { id });
              toast.success(text.removed(legalName));
              await navigate({ to: "/settings/invoices" });
              await refreshIssuers(client);
            },
            asks: {
              kind: "delete",
              question: text.removeTitle(legalName),
              consequence: others > 0 ? text.removeWhy : text.removeLast(shop !== null),
              confirm: text.removeConfirm,
            },
          },
        ],
      ]}
      aside={hidden ? null : <Preview issuer={issuer} />}
    >
      {hidden && <Notice>{text.noAmounts}</Notice>}
      {waiting > 0 && <Notice title={text.beingIssued(waiting)}>{text.beingIssuedWhy}</Notice>}
      <Section title={text.onNew} description={text.onNewWhy}>
        <Facts items={identity} />
      </Section>
      <Section title={text.numbers} description={text.numbersRule}>
        <Facts
          items={[
            [text.nextInvoice, <strong key="invoice">{next.invoice.number}</strong>],
            [text.nextCredit, <strong key="credit">{next.credit_note.number}</strong>],
            ...numbers,
          ]}
        />
      </Section>
      <Section title={text.rules}>
        <Facts items={rest} />
      </Section>
      <Versions id={id} />
    </Page>
  );
}

const seeInvoices = (issuer: string, label: string) => ({
  label,
  icon: <ReceiptText aria-hidden />,
  link: <Link to="/payments/invoices" search={{ filters: { issuer: { choices: [issuer] } } }} />,
});

/** One that issues no more. Its invoices still lead here. */
export function FormerIssuer({
  issuer,
  back,
}: {
  issuer: IssuerVersion;
  back: OverviewProps["back"];
}) {
  const text = useWords(words);
  const can = useCan();
  const { id, legalName } = issuer;
  const { identity } = useIssuerFacts()(issuer);
  const history = useHistoryOf({ kind: "issuer", collection: null, id, name: legalName });
  return (
    <Page
      title={legalName}
      {...(back && { back })}
      state={<Mark>{text.stopped}</Mark>}
      facts={text.stoppedWhy}
      actions={can("payments.read") ? [seeInvoices(id, text.seeInvoices)] : []}
      more={[history]}
    >
      <Section title={text.lastDetails}>
        <Facts items={identity} />
      </Section>
      <Versions id={id} />
    </Page>
  );
}

function Preview({ issuer }: { issuer: Issuer }) {
  const text = useWords(words);
  const { timeZone } = useSite();
  const [isOpen, setIsOpen] = useState(false);
  const query = useQuery(ask("invoices.preview", inputOf(valuesOf(issuer, timeZone))));
  return (
    <Section title={text.preview}>
      <Loaded from={query}>
        {({ html }) => {
          const paper = <Paper html={html} title={text.preview} />;
          return (
            <>
              {paper}
              <div>
                <Button label={text.see} onAction={() => setIsOpen(true)} />
              </div>
              <Dialog isOpen={isOpen} onOpenChange={setIsOpen} title={text.preview} isWide>
                {paper}
              </Dialog>
            </>
          );
        }}
      </Loaded>
    </Section>
  );
}

/** Whether nobody issued in between. A change ends one version and begins the next in the same moment. */
const hasGap = (until: number | null, since: number) => until !== null && since - until > 1_000;

/** Which details counted from when. An invoice has those of the day on which it was issued. */
function Versions({ id }: { id: string }) {
  const text = useWords(words);
  const factsOf = useIssuerFacts();
  const { data: versions = [] } = useQuery(ask("invoices.issuer_history", { id }));
  const all = versions.map((version) => {
    const { identity, numbers, rest } = factsOf(version);
    return { version, facts: [...identity, ...numbers, ...rest] };
  });
  const items = all.flatMap(({ version: { revision, since, until }, facts }, index) => {
    const before = all[index - 1];
    const after = all[index + 1];
    const changes = before ? changesBetween(before.facts, facts) : [];
    const isBack = before !== undefined && hasGap(before.version.until, since);
    const began = {
      id: revision,
      at: since,
      title: before
        ? isBack
          ? text.issuesAgain
          : text.changed(changes.map(({ label }) => label))
        : text.began,
      ...(changes.length > 0 && {
        detail: changes.map(({ label, before: was }) => (
          <span key={label} className="block wrap-anywhere">
            {text.beforeThat(label, was || text.empty)}
          </span>
        )),
      }),
    };
    const isEnd = until !== null && (!after || hasGap(until, after.version.since));
    return isEnd
      ? [began, { id: `${revision} end`, at: until, title: text.stopped }]
      : changes.length || !before || isBack
        ? [began]
        : [];
  });
  if (!items.length) return null;
  return (
    <Section title={text.overTime} description={text.overTimeWhy}>
      <Timeline label={text.overTime} items={items} />
    </Section>
  );
}
