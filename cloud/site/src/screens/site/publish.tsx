import { Facts, FormDialog, Notice, PasswordField, useForm, useFormat } from "@repo/ui";
import { useAction } from "pakshi/react";
import { useState } from "react";

import { openSite, planPreview, publishPreview } from "../../pages/site";
import { useWords } from "../../words";
import { refusedForm, SaysNo } from "../use-do";
import { useSite } from "./frame";
import { words } from "./preview-words";
import { SavedDataNotice, type Plan } from "./saved-data-notice";
import { words as settingsWords } from "./settings-words";

type Site = Awaited<ReturnType<typeof openSite>>;
export type Preview = Site["previews"][number];

/** Enough of a build's name to tell it from the others. */
export const shortBuild = ({ build }: Pick<Preview, "build">) => build.slice(0, 8);

interface Review {
  readonly site: Site;
  readonly preview: Preview;
  readonly plan: Plan;
}

/**
 * Asks before visitors get a build. What is live is read once, right then. The list that it is for goes on
 * refreshing, so the dialog belongs to the page and not to a line, which can go while somebody reads.
 */
export function usePublish() {
  const { name, permissions } = useSite();
  const text = useWords(words);
  const [review, setReview] = useState<Review | null>(null);
  return {
    open: async ({ id }: Preview) => {
      const [site, plan] = await Promise.all([openSite({ name }), planPreview({ name, id })]);
      const chosen = site.previews.find((one) => one.id === id);
      if (!chosen) throw new SaysNo(text.gone);
      if (site.working !== null) throw new SaysNo(text.busy(name));
      // Without the plan, nobody could say which secrets are missing.
      if ("problem" in plan) throw new SaysNo(text.notChecked(plan.problem));
      if (
        plan.missing.some(({ company }) => company === null) &&
        !site.permissions.includes("secrets.set")
      )
        throw new SaysNo(text.needsSetter);
      setReview({ site, preview: chosen, plan });
    },
    dialog: permissions.includes("releases.publish") && review && (
      <PublishReview {...review} onClose={() => setReview(null)} />
    ),
  };
}

/** What visitors get and lose, and the secrets without which the build can't go online. */
function PublishReview({
  site: { name, live, address },
  preview,
  plan,
  onClose,
}: Review & { readonly onClose: () => void }) {
  const text = useWords(words);
  const { readers } = useWords(settingsWords);
  const { momentInside } = useFormat();
  const { run } = useAction(publishPreview);
  const { id, createdAt, newerThanPreview: newer } = preview;
  const short = shortBuild(preview);
  const host = new URL(address).host;
  const required = plan.missing.filter(({ company }) => company === null);
  const payments = plan.missing.filter(({ company }) => company !== null);
  const form = useForm<Record<string, string>>({
    saved: Object.fromEntries(required.map(({ name }) => [name, ""])),
    required: required.map(({ name }) => name),
    save: async (values) => {
      const published = await run({
        name,
        id,
        replaces: live?.release ?? null,
        secrets: required.map(({ name, reader }) => ({ name, reader, value: values[name] ?? "" })),
      });
      return published.ok ? onClose() : refusedForm(published);
    },
  });
  return (
    <FormDialog
      form={form}
      title={text.publishAsk(short, name)}
      submit={required.length ? text.publishWith(required.length) : text.publish}
      isWide
      isOpen
      onOpenChange={onClose}
      needsPerson={{
        kind: "publish",
        consequence: live ? text.publishNext(live.release) : text.publishFirst,
      }}
    >
      <Facts
        items={[
          [text.goesTo, host],
          [
            text.nowLive,
            live ? text.releaseIs(live.release, live.build.slice(0, 8)) : text.nothing,
          ],
          [text.thisBuild, `${short}, ${text.made(momentInside(createdAt.getTime()))}`],
          [text.staysBehind, text.staysBehindWhat],
        ]}
      />
      {newer && (
        <Notice tone="waiting" title={text.newerWhy(newer.release, newer.by)}>
          {text.publishOlder}
        </Notice>
      )}
      {live && <SavedDataNotice plan={plan} />}
      {payments.length > 0 && (
        <Notice tone="waiting" title={text.noPayments}>
          {text.noPaymentsWhy(payments.map(({ name }) => name).join(", "))}
        </Notice>
      )}
      {required.length > 0 && (
        <div className="grid gap-3">
          <div>
            <h3 className="font-semibold">{text.needs(required.length)}</h3>
            <p className="text-muted-foreground">{text.needsWhy}</p>
          </div>
          {required.map(({ name, reader }) => (
            <PasswordField
              key={name}
              label={name}
              hint={readers[reader]}
              autoComplete="new-password"
              {...form.field(name)}
            />
          ))}
        </div>
      )}
    </FormDialog>
  );
}
