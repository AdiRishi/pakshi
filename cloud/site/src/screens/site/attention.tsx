import { type Action, CopyText, Loading, Section, type Tone, useFormat } from "@repo/ui";
import { Link } from "@tanstack/react-router";
import {
  ArrowRightLeft,
  Boxes,
  CreditCard,
  Globe,
  History,
  KeyRound,
  RefreshCw,
  Wrench,
} from "lucide-react";
import { useAction } from "pakshi/react";
import type { ComponentProps, ReactElement, ReactNode } from "react";

import { bringInLine, keepLive } from "../../pages/installation";
import { keepCurrent, keepInOrganization, openOwnerLink, rewindSite } from "../../pages/site";
import { sayTrouble } from "../../projects/trouble";
import { useWords } from "../../words";
import { Row, Rows } from "../frame/rows";
import { orSay, SaysNo } from "../use-do";
import { useSite } from "./frame";
import { useRollBack } from "./roll-back";
import { useSecrets } from "./use-secrets";
import { words } from "./words";

/** Everything that waits for somebody, each with what it means and what to do about it. */
export function Attention() {
  const site = useSite();
  const text = useWords(words);
  const items = useItems();
  const rollBack = useRollBack();
  const hasRefused = site.refused !== null && site.canChange;
  return (
    <>
      {/* It stays while it is empty, or nobody hears of a problem that comes. */}
      <div aria-live="polite" className="empty:absolute">
        {(hasRefused || items.length > 0) && (
          <Section title={text.attention}>
            <Rows label={text.attention}>
              {hasRefused && <RefusedRow onRollBack={rollBack.open} />}
              {items.map(({ key, ...item }) => (
                <Row key={key} {...item} />
              ))}
            </Rows>
          </Section>
        )}
      </div>
      {rollBack.dialog}
    </>
  );
}

type Item = ComponentProps<typeof Row> & { readonly key: string };

function useItems(): readonly Item[] {
  const site = useSite();
  const { name, canManage, isAdministrator, live, offer, rewind, canChange, upgrade } = site;
  const text = useWords(words);
  const { momentInside } = useFormat();
  const inside = (date: Date) => momentInside(date.getTime());
  const keeping = useAction(keepInOrganization);
  const keepingLive = useAction(keepLive);
  const making = useAction(bringInLine);
  const rewinding = useAction(rewindSite);
  const owning = useAction(openOwnerLink);
  const params = { name };
  const allow = (
    label: string,
    question: string,
    consequence: string,
    onAction: () => Promise<void>,
  ): Action => ({
    label,
    onAction,
    asks: { kind: "publish", question, consequence, confirm: label },
  });
  const item = (
    key: string,
    icon: ReactNode,
    title: string,
    detail: ReactNode,
    tone: Tone,
    actions: readonly Action[] = [],
  ): Item => ({
    key,
    icon,
    title,
    detail,
    state: { tone, label: tone === "bad" ? text.broken : text.waits },
    actions,
  });
  const see = (label: string, link: ReactElement): Action => ({ label, link });
  return [
    site.trouble !== null &&
      item(
        "trouble",
        <Wrench />,
        text.trouble,
        isAdministrator ? sayTrouble(site.trouble, text) : text.troubleFor,
        "bad",
        isAdministrator && site.working === null
          ? [
              allow(text.keepLive, text.keepLiveAsk(name), text.keepLiveWhy, async () => {
                const answer = await keepingLive.run({ name });
                if (answer.ok) return;
                throw new SaysNo(
                  answer.code === "runtime_differs" ? text.runtimeDiffers : answer.message,
                );
              }),
              allow(text.makeAgain, text.makeAgainAsk(name), text.makeAgainWhy, () =>
                orSay(making.run)({ name }),
              ),
            ]
          : [],
      ),
    site.stoppedDomain !== null &&
      canChange &&
      item(
        "stopped",
        <Globe />,
        text.stopped(site.stoppedDomain),
        text.stoppedWhy(new URL(site.address).host),
        "bad",
        [see(text.toDomains, <Link to="/sites/$name/domains" params={params} />)],
      ),
    site.restoring &&
      canChange && {
        ...item("restoring", <History />, text.restoring, text.restoringWhy, "waiting"),
        children: <CopyText text="npx pakshi restore <folder>" label={text.copyCommand} />,
      },
    site.missingKeys.length > 0 &&
      live !== null &&
      canChange &&
      item(
        "pay",
        <CreditCard />,
        text.cantPay,
        text.cantPayWhy(
          site.missingKeys.map(({ name }) => name).join(", "),
          [...new Set(site.missingKeys.map(({ company }) => company))].join(", "),
        ),
        "waiting",
        [see(text.setThem, <Link to="/sites/$name/secrets" params={params} />)],
      ),
    site.needsOwner &&
      canChange &&
      item(
        "owner",
        <KeyRound />,
        text.needsOwner,
        canManage ? text.needsOwnerWhy : text.needsOwnerFor,
        "waiting",
        canManage
          ? [
              {
                label: text.becomeOwner,
                onAction: async () => {
                  const { url } = await orSay(owning.run)({ name, email: null });
                  window.location.assign(url);
                },
              },
            ]
          : [],
      ),
    ...site.waitingDomains.map((domain) =>
      canChange
        ? item(
            `domain ${domain}`,
            <Globe />,
            text.domainWaits(domain),
            text.domainWaitsWhy,
            "waiting",
            [see(text.toDomains, <Link to="/sites/$name/domains" params={params} />)],
          )
        : false,
    ),
    offer !== null && {
      ...item(
        "offer",
        <ArrowRightLeft />,
        text.offered(offer.organization),
        text.offeredWhy(offer.organization, site.organization.name),
        "waiting",
        canManage
          ? [
              {
                label: text.keepIt,
                onAction: async () => {
                  await orSay(keeping.run)({ name, offerId: offer.id });
                },
              },
            ]
          : [],
      ),
      state: { tone: "neutral", label: text.waitsForThem } as const,
    },
    upgrade !== null &&
      live !== null &&
      item(
        "upgrade",
        <RefreshCw />,
        text.upgrade(upgrade.version),
        `${text.upgradeWhy} ${upgrade.why ?? ""}`,
        "waiting",
      ),
    rewind !== null &&
      !rewind.doneAt &&
      site.working === null &&
      item(
        "rewind",
        <History />,
        text.rewindWaits,
        text.rewindWaitsWhy(inside(rewind.to)),
        "waiting",
      ),
    rewind?.doneAt != null &&
      rewind.problem !== null &&
      isRecent(rewind.doneAt) &&
      item(
        "rewind",
        <History />,
        text.rewindFailed,
        `${text.rewindFailedWhy(inside(rewind.to))} ${rewind.problem}`,
        "bad",
      ),
    rewind?.doneAt != null &&
      rewind.undo !== null &&
      isRecent(rewind.doneAt) && {
        ...item(
          "rewind",
          <History />,
          text.rewound,
          text.rewoundWhy(inside(rewind.doneAt), inside(rewind.to)),
          "waiting",
          canManage ? [undoOf(rewind.undo)] : [],
        ),
        state: undefined,
      },
  ].filter((one) => one !== false);

  function undoOf(to: Date): Action {
    return {
      label: text.undoRewind,
      onAction: async () => {
        await orSay(rewinding.run)({ name, to });
      },
      asks: {
        kind: "delete",
        question: text.undoRewindAsk,
        consequence: text.undoRewindWhy,
        confirm: text.undoRewind,
      },
    };
  }
}

/** After a day, only the history has it. */
const isRecent = (done: Date) => done.getTime() > Date.now() - 24 * 60 * 60 * 1000;

/** The last build that couldn't go online: why, what visitors get meanwhile, and the ways on. */
export function RefusedRow({
  onRollBack,
}: {
  /** The page has the dialog, because this line can go while somebody reads it. */
  readonly onRollBack: ReturnType<typeof useRollBack>["open"];
}) {
  const { name, live, refused, working } = useSite();
  const text = useWords(words);
  const secrets = useSecrets();
  const keeping = useAction(keepCurrent);
  if (!refused) return null;
  const { build, reason, release } = refused;
  const missing =
    secrets && "missing" in secrets
      ? secrets.missing.flatMap(({ company, name }) => (company === null ? [name] : []))
      : [];
  const isWaiting = missing.length > 0;
  const what = release === null ? text.buildOf(build.slice(0, 8)) : text.release(release);
  const still = live ? text.stillGet(live.release) : text.stillNothing;
  return (
    <Row
      icon={<Boxes />}
      title={
        isWaiting
          ? text.waitsFor(what, missing.join(", "))
          : release === null
            ? text.notPublished(what)
            : text.notRolledBack(release)
      }
      detail={isWaiting ? `${still} ${text.goesOnItself}` : still}
      state={
        isWaiting ? { tone: "waiting", label: text.waits } : { tone: "bad", label: text.refused }
      }
      actions={[
        ...(isWaiting
          ? [
              {
                label: text.addSecrets(missing.length),
                link: <Link to="/sites/$name/secrets" params={{ name }} />,
              },
            ]
          : release !== null
            ? [
                {
                  label: text.tryAgain,
                  isDisabled: working !== null,
                  onAction: () => onRollBack({ number: release, build }),
                },
              ]
            : []),
        {
          label: live ? text.keepRelease(live.release) : text.dontPublish,
          isDisabled: working !== null,
          onAction: async () => {
            await orSay(keeping.run)({ name, build });
          },
        },
      ]}
    >
      {secrets === undefined ? (
        <Loading lines={1} />
      ) : (
        !isWaiting && (
          <p className="bg-muted rounded-ui p-3 wrap-anywhere whitespace-pre-wrap">{reason}</p>
        )
      )}
    </Row>
  );
}
