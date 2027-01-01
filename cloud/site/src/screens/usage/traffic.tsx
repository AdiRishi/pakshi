import {
  burstLimits,
  runtimeLimits,
  siteLimits,
  trafficCacheSeconds,
  trafficChoices,
  trafficRuleAt,
  type TrafficMode,
  type TrafficProfile,
  type TrafficRule,
} from "@repo/cloud-contract/traffic";
import { dayOf } from "@repo/definition/time";
import {
  Button,
  DateField,
  FormDialog,
  Notice,
  Section,
  SelectField,
  TextField,
  useForm,
  useFormat,
  useNow,
} from "@repo/ui";
import { useAction } from "pakshi/react";
import { useState, type ReactNode } from "react";

import { type openInstallationUsage, type openSiteUsage, setTraffic } from "../../pages/usage";
import { inLanguages, useWords } from "../../words";
import { searchWords } from "../installation/search-words";
import { orRefuseForm } from "../use-do";

type Installation = Awaited<ReturnType<typeof openInstallationUsage>>;
type Site = Installation["items"][number];
type Reading = NonNullable<Awaited<ReturnType<typeof openSiteUsage>>>["traffic"];

const words = inLanguages({
  en: {
    title: "Traffic and compute",
    thresholds: (live: number, previews: number) =>
      `About ${live} requests per minute per location for a live site and ${previews} across its previews. Studio, sign-in, checkout, callbacks and maintenance have separate capacity.`,
    deployment: "Deployment default",
    inherit: "Use deployment default",
    pilot: "Refuse bursts",
    observe: "Observe bursts",
    paused: "Pause ordinary visits",
    unverified: "Edge traffic limits are unverified.",
    verify:
      "Couldn't verify the Edge bindings. Check the host installation before changing limits.",
    delayed: (seconds: number) =>
      `Edge can take ${seconds} seconds to apply a change. Local counts cannot predict how many requests will be refused.`,
    compute: (cpu: string, requests: string) =>
      `${cpu} ms CPU and ${requests} subrequests per call`,
    site: "Site",
    runtime: "Runtime",
    sampling: "Samples show individual bursts. Check Cloudflare logs for CPU failures.",
    pausedHelp:
      "Ordinary visits return 503. Built-in checkout and recovery, callbacks and Studio keep their own limits.",
    pilotHelp:
      "At capacity, try again in a minute. Check payment status before retrying a payment.",
    pending: `Change pending at Edge. Refresh in ${trafficCacheSeconds} seconds.`,
    live: "Live",
    previews: "Previews",
    refused: "Refused",
    observed: "Observed",
    visitor: "Visitors",
    callback: "Payment notices",
    webhook: "Webhooks",
    checkout: "Checkout",
    recovery: "Account access",
    turnstile: "Turnstile",
    studio: "Studio",
    staff: "Staff requests",
    signIn: "Staff sign-in",
    backup: "Backups",
    operator: "Maintenance",
    change: "Change traffic limits",
    saved: "Traffic settings saved",
    applies: "Site and all its previews",
  },
  fr: {
    title: "Trafic et calcul",
    thresholds: (live, previews) =>
      `Environ ${live} requêtes par minute par centre Cloudflare pour le site et ${previews} pour l’ensemble de ses aperçus. Studio, connexion, paiement, notifications et maintenance ont leurs propres limites.`,
    deployment: "Réglage du déploiement",
    inherit: "Utiliser le réglage du déploiement",
    pilot: "Refuser les pics",
    observe: "Observer les pics",
    paused: "Suspendre les visites ordinaires",
    unverified: "Les limites de trafic d’Edge ne sont pas vérifiées.",
    verify:
      "Impossible de vérifier les liaisons Edge. Vérifiez l’installation avant de modifier les limites.",
    delayed: (seconds) =>
      `Edge peut mettre ${seconds} secondes à appliquer le changement. Les compteurs locaux ne permettent pas de prévoir le nombre de refus.`,
    compute: (cpu, requests) => `${cpu} ms de processeur et ${requests} sous-requêtes par appel`,
    site: "Site",
    runtime: "Runtime",
    sampling:
      "Les relevés indiquent des pics récents. Leur absence ne garantit pas que toutes les requêtes ont abouti.",
    pausedHelp:
      "Les visites ordinaires reçoivent une réponse 503. Le paiement et la récupération intégrés, les notifications et Studio conservent leurs propres limites.",
    pilotHelp:
      "Si la limite est atteinte, réessayez dans une minute. Vérifiez l’état du paiement avant de le relancer.",
    pending: `Modification en attente sur Edge. Actualisez dans ${trafficCacheSeconds} secondes.`,
    live: "En ligne",
    previews: "Aperçus",
    refused: "Refus",
    observed: "Pic observé",
    visitor: "Visiteurs",
    callback: "Notifications de paiement",
    webhook: "Webhooks",
    checkout: "Paiement",
    recovery: "Accès au compte",
    turnstile: "Turnstile",
    studio: "Studio",
    staff: "Requêtes du personnel",
    signIn: "Connexion du personnel",
    backup: "Sauvegardes",
    operator: "Maintenance",
    change: "Modifier les limites de trafic",
    saved: "Limites de trafic enregistrées",
    applies: "Site et tous ses aperçus",
  },
});

function Impact({ mode }: { mode: TrafficMode }) {
  const text = useWords(words);
  const { number } = useFormat();
  const site = mode === "observe" ? siteLimits.observe : siteLimits.pilot;
  const describe = ({ cpuMs, subRequests }: typeof runtimeLimits) =>
    text.compute(number(cpuMs), number(subRequests));
  return (
    <>
      <p>
        <strong>{text[mode]}</strong>
      </p>
      <p>
        {text.site} · {describe(site)}
      </p>
      <p>
        {text.runtime} · {describe(runtimeLimits)}
      </p>
      {mode !== "observe" && <p>{mode === "paused" ? text.pausedHelp : text.pilotHelp}</p>}
    </>
  );
}

export function SiteTraffic({
  traffic,
  children,
  selection,
}: {
  traffic: Reading;
  children?: ReactNode;
  selection?: ReactNode;
}) {
  const text = useWords(words);
  const { momentInside } = useFormat();
  const labels = useWords(searchWords);
  return (
    <Section
      title={text.title}
      description={
        traffic?.mode
          ? text.thresholds(burstLimits.LIVE_BURST, burstLimits.PREVIEW_BURST)
          : text.unverified
      }
    >
      {selection}
      {traffic && (
        <>
          {traffic.mode && (
            <>
              <Impact mode={traffic.mode} />
              {traffic.expires && <p>{labels.until(dayOf(traffic.expires, "UTC"))}</p>}
              {traffic.pending && <Notice tone="waiting">{text.pending}</Notice>}
            </>
          )}
          {(["live", "previews"] as const).map((scope) => {
            const sample = traffic[scope];
            return (
              sample && (
                <p key={scope}>
                  {text[scope]} · {text[sample.kind]} ·{" "}
                  {text[sample.refused ? "refused" : "observed"]} · {momentInside(sample.at)}
                </p>
              )
            );
          })}
          <p className="text-muted-foreground">{text.sampling}</p>
        </>
      )}
      {children}
    </Section>
  );
}

export function InstallationTraffic({ page }: { page: Installation }) {
  const text = useWords(words);
  const labels = useWords(searchWords);
  const { momentInside } = useFormat();
  const now = useNow();
  const [name, select] = useState<string | null>(null);
  const [edit, setEdit] = useState<Review>();
  const site = page.items.find((site) => site.name === name) ?? page.items[0];
  const traffic = site?.traffic;
  const policy = traffic?.policy;
  const { deployment, grant } = page;
  if (!site)
    return <Section title={text.title}>{deployment ? text[deployment] : text.verify}</Section>;
  const review = (rule: TrafficRule | null) => {
    if (deployment && traffic?.mode)
      setEdit({ site, current: traffic.mode, grant, deployment, rule: trafficRuleAt(rule, now) });
  };
  return (
    <SiteTraffic
      traffic={traffic ?? null}
      selection={
        <>
          {!deployment && <Notice tone="waiting">{text.verify}</Notice>}
          {deployment && (
            <p>
              {text.deployment} · {text[deployment]}
            </p>
          )}
          <SelectField
            label={labels.choose}
            value={site.name}
            onChange={select}
            choices={page.items.map(({ name, organization }) => ({
              value: name,
              label: name + " · " + organization,
            }))}
          />
        </>
      }
    >
      {policy && (
        <p className="wrap-anywhere">
          {labels.revision(policy.revision)} · {momentInside(policy.at)} · {site.editor} ·{" "}
          {policy.reason}
        </p>
      )}
      {deployment && traffic?.mode && (
        <>
          <div className="flex flex-wrap gap-2">
            <Button label={text.change} onAction={() => review(policy ?? null)} />
            {policy && <Button label={labels.undo} onAction={() => review(policy.previous)} />}
          </div>
          {edit && <Edit {...edit} close={() => setEdit(undefined)} />}
        </>
      )}
    </SiteTraffic>
  );
}

interface Review {
  site: Site;
  current: TrafficMode;
  grant: string;
  deployment: TrafficProfile;
  rule: TrafficRule;
}

function Edit({ site, current, grant, deployment, rule, close }: Review & { close: () => void }) {
  const text = useWords(words);
  const labels = useWords(searchWords);
  const { run } = useAction(setTraffic);
  const form = useForm<{
    choice: TrafficRule["choice"] | null;
    expires: string | null;
    reason: string;
  }>({
    saved: {
      choice: rule.choice,
      expires: rule.expires === null ? null : dayOf(rule.expires, "UTC"),
      reason: "",
    },
    required: ["choice", "reason"],
    save: async ({ choice, expires, reason }) =>
      orRefuseForm(run)({
        name: site.name,
        grant,
        ownership: site.ownership,
        revision: site.traffic?.policy?.revision ?? 0,
        current,
        deployment,
        choice: choice ?? "inherit",
        expires: choice === "inherit" ? null : expires,
        reason,
      }),
  });
  const { choice } = form.values;
  return (
    <FormDialog
      isOpen
      form={form}
      title={text.change + " · " + site.name}
      onOpenChange={close}
      submit={labels.apply}
      done={text.saved}
      needsPerson={{ kind: "allow", consequence: text.delayed(trafficCacheSeconds) }}
    >
      <SelectField
        label={text.applies}
        choices={trafficChoices.map((value) => ({ value, label: text[value] }))}
        {...form.field("choice")}
      />
      {choice !== "inherit" && (
        <DateField label={labels.expires} hint={labels.permanent} {...form.field("expires")} />
      )}
      <TextField label={labels.reason} maxLength={500} {...form.field("reason")} />
      {choice && <Impact mode={choice === "inherit" ? deployment : choice} />}
    </FormDialog>
  );
}
