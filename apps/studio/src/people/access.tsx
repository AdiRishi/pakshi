import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { KeyRound } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { api, ask, type Answer } from "../api.ts";
import { Button } from "../components/button.tsx";
import { FormDialog } from "../components/dialog.tsx";
import { Loading, LoadFailed } from "../components/states.tsx";
import { toasts } from "../components/toasts.tsx";
import { useExplain } from "../errors.ts";
import { titleIn } from "../fields/describe.ts";
import { formatMoment } from "../format/dates.ts";
import { Section } from "../layout/page.tsx";
import { useCan } from "../shell/me.ts";
import { useClock, useSite } from "../shell/site.ts";
import { everything, useTitles } from "./data.ts";
import { GiveAccess } from "./give-access.tsx";

type Grant = Answer<"access.list">[number];

interface AccessProps {
  accountId: string;
  name: string;
}

/** What somebody may open on the website, and why. */
export function Access({ accountId, name }: AccessProps) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const clock = useClock();
  const parts = useSite().accounts?.opens ?? [];
  const mayEdit = useCan()("people.edit");
  const canGive = mayEdit && parts.some((part) => part.canGive);
  const [open, setOpen] = useState<
    { kind: "give" } | { kind: "end"; grant: Grant; what: string }
  >();
  const grantsQuery = ask("access.list", { accountId });
  const grants = useQuery(grantsQuery);
  const entries = (grants.data ?? [])
    .filter(({ opens }) => opens !== everything)
    .map(({ collection, opens }) => ({ collection, id: opens }));
  const titles = useTitles(entries);
  const showAgain = () => client.invalidateQueries({ queryKey: grantsQuery.queryKey });

  const labelOf = (collection: string) =>
    parts.find((one) => one.collection === collection)?.label ?? "";
  const whatIs = ({ collection, opens }: Grant) =>
    opens === everything
      ? t("access.everythingIn", { label: labelOf(collection) })
      : `${titleIn(titles, collection, opens) || t("common.untitled")}, ${labelOf(collection)}`;

  return (
    <Section
      title={t("access.title")}
      actions={
        canGive && (
          <Button icon={<KeyRound aria-hidden />} onClick={() => setOpen({ kind: "give" })}>
            {t("access.give")}
          </Button>
        )
      }
    >
      {grants.isPending && <Loading rows={1} />}
      {grants.isLoadingError && <LoadFailed error={grants.error} retry={() => grants.refetch()} />}
      {grants.data?.length === 0 && <p className="text-muted-foreground">{t("access.none")}</p>}
      <ul className="divide-line border-line divide-y border-y empty:hidden">
        {grants.data?.map((grant) => {
          const { collection, opens, because, since, until } = grant;
          const what = whatIs(grant);
          return (
            <li
              key={`${collection} ${opens} ${because} ${since}`}
              className="flex items-center gap-4 py-3"
            >
              <div className="min-w-0 flex-1">
                <p className="font-medium wrap-anywhere">{what}</p>
                <p className="text-muted-foreground text-sm">
                  {[
                    t(`access.because.${because}`),
                    until === null
                      ? t("access.forGood")
                      : t("access.until", { when: formatMoment(until, clock) }),
                  ].join(" ")}
                </p>
              </div>
              {mayEdit && because === "gift" && (
                <Button
                  aria-label={`${t("access.end")}: ${what}`}
                  onClick={() => setOpen({ kind: "end", grant, what })}
                >
                  {t("access.end")}
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      {open?.kind === "give" && (
        <GiveAccess
          accountId={accountId}
          name={name}
          onDone={showAgain}
          onClose={() => setOpen(undefined)}
        />
      )}
      {open?.kind === "end" && (
        <EndAccess
          accountId={accountId}
          grant={open.grant}
          what={open.what}
          onDone={showAgain}
          onClose={() => setOpen(undefined)}
        />
      )}
    </Section>
  );
}

interface EndAccessProps {
  accountId: string;
  grant: Grant;
  what: string;
  onDone: () => Promise<void>;
  onClose: () => void;
}

function EndAccess({ accountId, grant, what, onDone, onClose }: EndAccessProps) {
  const { t } = useTranslation();
  const explain = useExplain();
  const end = useMutation({
    mutationFn: () =>
      api.call("access.end", { accountId, opens: { [grant.collection]: grant.opens } }),
    onSuccess: async () => {
      await onDone();
      toasts.add({ title: t("access.ended") });
      onClose();
    },
  });
  return (
    <FormDialog
      title={t("access.endTitle")}
      description={t(grant.opens === everything ? "access.endAllHelp" : "access.endHelp", {
        what,
      })}
      action={t("access.end")}
      pending={end.isPending}
      problem={end.error ? explain(end.error) : undefined}
      onClose={onClose}
      onSubmit={() => end.mutate()}
    />
  );
}
