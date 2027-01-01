import { minute, momentText } from "@repo/definition/time";
import { Button, Notice, Section, useUi } from "@repo/ui";
import { useAction } from "pakshi/react";

import { type openInstallationUsage, refreshBilling } from "../../pages/usage";
import { inLanguages, useWords } from "../../words";
import { Row, Rows } from "../frame/rows";
import { orSay } from "../use-do";

const words = inLanguages({
  en: {
    account: "Cloudflare account",
    refresh: "Refresh Cloudflare",
    usage: "Account usage",
    cost: "Usage charges",
    fixed: "Fixed fees",
    unknown: "Fixed fees are unknown. Cloudflare excludes them from usage charges.",
    scope:
      "These figures include other workloads on the account. Cloudflare reports only USD usage charges here. Keep them separate from list price estimates.",
    rule: "Estimated shares require matching units and complete site readings. Unassigned charges include other usage and rounding. Pakshi never bills sites.",
    share: "Estimated share",
    preview: "Preview",
    unassigned: "Unassigned",
    stale: "Stale",
    missing: "No readings for the selected period.",
    previous: (range: string) => `Last available readings for ${range} UTC`,
    unavailable: "Cloudflare readings are unavailable. Try refreshing the page.",
    denied: "Access denied. Check Billing Read access and account eligibility.",
    unsupported: "Cloudflare does not support this query for the account.",
    partial: "Cloudflare returned incomplete data.",
    failed: "Cloudflare could not be reached or its response could not be read.",
    empty: "Cloudflare returned no readings. The total is unknown.",
  },
  fr: {
    account: "Compte Cloudflare",
    refresh: "Actualiser Cloudflare",
    usage: "Utilisation du compte",
    cost: "Frais d’utilisation",
    fixed: "Frais fixes",
    unknown: "Les frais fixes sont inconnus. Cloudflare les exclut des frais d’utilisation.",
    scope:
      "Ces chiffres incluent les autres services du compte. Seuls les frais en USD apparaissent ici. Ne les additionnez pas aux estimations au prix catalogue.",
    rule: "Les parts estimées exigent les mêmes unités et des relevés complets. Les frais non attribués incluent les autres usages et les arrondis. Pakshi ne facture pas les sites.",
    share: "Part estimée",
    preview: "Aperçu",
    unassigned: "Non attribué",
    stale: "Ancien",
    missing: "Aucun relevé pour la période sélectionnée.",
    previous: (range) => `Derniers relevés disponibles pour la période ${range} UTC`,
    unavailable: "Les relevés Cloudflare sont indisponibles. Actualisez la page.",
    denied: "Accès refusé. Vérifiez le droit Billing Read et l’éligibilité du compte.",
    unsupported: "Cloudflare ne prend pas en charge cette demande pour ce compte.",
    partial: "Cloudflare a renvoyé des données incomplètes.",
    failed: "La demande à Cloudflare a échoué ou la réponse est illisible.",
    empty: "Cloudflare n’a renvoyé aucun relevé. Le total est inconnu.",
  },
});

export function Billing({
  billing,
  days,
}: {
  billing: NonNullable<Awaited<ReturnType<typeof openInstallationUsage>>["billing"]>;
  days: number;
}) {
  const text = useWords(words);
  const { language } = useUi();
  const refresh = useAction(refreshBilling);
  if (billing === "unavailable") return <Notice tone="waiting">{text.unavailable}</Notice>;
  const { report, names } = billing;
  const dates = new Intl.DateTimeFormat(language, { timeZone: "UTC", dateStyle: "medium" });
  const range = dates.formatRange(report.since, report.until - 1);
  const age = ({
    observedAt,
    ageMs,
    stale,
  }: {
    observedAt: number;
    ageMs: number;
    stale: boolean;
  }) => (
    <>
      {stale && <strong className="text-warning">{text.stale} · </strong>}
      {momentText(observedAt, { locale: language, timeZone: "UTC" })} UTC ·{" "}
      {Math.floor(ageMs / minute)} min
    </>
  );
  return (
    <Section title={text.account} description={text.scope}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="wrap-anywhere">
          {report.account} · {range} UTC
        </p>
        <Button label={text.refresh} onAction={() => orSay(refresh.run)({ days })} />
      </div>
      {(["usage", "cost"] as const).map((kind) => {
        const { status, rows, previous } = report[kind];
        return (
          <div key={kind} className="grid gap-3">
            <h3>{text[kind]}</h3>
            {status !== "complete" && (
              <Notice tone="waiting">{status ? text[status] : text.missing}</Notice>
            )}
            {previous && (
              <p className="font-semibold">
                {text.previous(dates.formatRange(previous.since, previous.until - 1))}
              </p>
            )}
            {!!rows.length && (
              <Rows label={text[kind]}>
                {rows.map((row) => (
                  <Row
                    key={row.metric}
                    title={row.metric}
                    detail={age(row)}
                    end={
                      "quantity" in row
                        ? row.quantity.toLocaleString(language) + " " + row.unit
                        : row.amount + " " + row.currency
                    }
                  >
                    {"amount" in row && (
                      <div className="grid gap-1 wrap-anywhere">
                        {row.allocation?.shares.map((share) => (
                          <p key={share.projectId + ":" + share.previewId}>
                            {names[share.projectId] ?? share.projectId}
                            {share.previewId && ` · ${text.preview} ${share.previewId}`} ·{" "}
                            {share.quantity.toLocaleString(language)} {row.unit} · {text.share}{" "}
                            {share.amount} {row.currency}
                          </p>
                        ))}
                        <p>
                          {text.unassigned} {row.allocation?.unassigned ?? row.amount}{" "}
                          {row.currency}
                        </p>
                      </div>
                    )}
                  </Row>
                ))}
              </Rows>
            )}
          </div>
        );
      })}
      <p className="text-muted-foreground">{text.rule}</p>
      <h3>{text.fixed}</h3>
      {report.fixedFees.length ? (
        <Rows label={text.fixed}>
          {report.fixedFees.map((row) => (
            <Row
              key={row.metric + row.currency}
              title={row.metric}
              detail={age(row)}
              end={row.amount + " " + row.currency}
            />
          ))}
        </Rows>
      ) : (
        <p>{text.unknown}</p>
      )}
    </Section>
  );
}
