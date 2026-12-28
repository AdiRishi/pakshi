import { Button, Facts, FormDialog, Notice, PasswordField, useForm, useFormat } from "@repo/ui";
import { useAction } from "pakshi/react";
import { useState } from "react";

import { saveSecret } from "../../pages/settings";
import { openSite, planPreview, publishPreview } from "../../pages/site";
import { useWords } from "../../words";
import { refusedForm, SaysNo } from "../use-do";
import { useSite } from "./frame";
import { words } from "./preview-words";
import { words as settingsWords } from "./settings-words";

type Site = Awaited<ReturnType<typeof openSite>>;
export type Preview = Site["previews"][number];
type Plan = Awaited<ReturnType<typeof planPreview>>;

/** Enough of a build's name to tell it from the others. */
export const shortBuild = ({ build }: Pick<Preview, "build">) => build.slice(0, 8);

interface Review {
  readonly site: Site;
  readonly preview: Preview;
  readonly plan: Plan;
}

export function Publish({ preview, about }: { readonly preview: Preview; readonly about: string }) {
  const { name, working } = useSite();
  const { id } = preview;
  const text = useWords(words);
  const [review, setReview] = useState<Review | null>(null);

  /** Somebody else may have published since this page was read, so the review reads it again. */
  async function open() {
    const [site, plan] = await Promise.all([openSite({ name }), planPreview({ name, id })]);
    const chosen = site.previews.find((one) => one.id === id);
    if (!chosen) throw new SaysNo(text.gone);
    if (site.working !== null) throw new SaysNo(text.busy(name));
    setReview({ site, preview: chosen, plan });
  }
  return (
    <>
      <Button
        label={text.publish}
        about={about}
        variant="solid"
        isDisabled={working !== null}
        onAction={open}
      />
      {review && <PublishReview {...review} onClose={() => setReview(null)} />}
    </>
  );
}

/** What visitors get and lose, and the secrets without which the build can't go online. */
function PublishReview({
  site: { name, live, address, refused },
  preview,
  plan,
  onClose,
}: Review & { readonly onClose: () => void }) {
  const text = useWords(words);
  const { readers } = useWords(settingsWords);
  const { momentInside } = useFormat();
  const saving = useAction(saveSecret);
  const publishing = useAction(publishPreview);
  const { id, build, createdAt, newerThanPreview: newer } = preview;
  const short = shortBuild(preview);
  const host = new URL(address).host;
  const missing = "missing" in plan ? plan.missing : [];
  const required = missing.filter(({ company }) => company === null);
  const payments = missing.filter(({ company }) => company !== null);
  const form = useForm<Record<string, string>>({
    saved: Object.fromEntries(required.map(({ name }) => [name, ""])),
    required: required.map(({ name }) => name),
    save: async (values) => {
      if (required.length) {
        const secrets = required.map(({ name, reader }) => ({
          name,
          reader,
          value: values[name] ?? "",
        }));
        const saved = await saving.run({ name, secrets });
        if (!saved.ok) return refusedForm(saved);
        // This build was refused for want of them, so it goes on by itself now.
        if (refused?.build === build) return undefined;
      }
      const published = await publishing.run({ name, id, replaces: live?.release ?? null });
      return published.ok ? undefined : refusedForm(published);
    },
  });
  return (
    <FormDialog
      form={form}
      title={text.publishAsk(short, name)}
      submit={required.length ? text.publishWith(required.length) : text.publish}
      done={text.publishing(short)}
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
      {live && <LeftBehind plan={plan} />}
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

function LeftBehind({ plan }: { readonly plan: Plan }) {
  const text = useWords(words);
  const { day } = useFormat();
  if ("problem" in plan || !plan.isKnown)
    return <p className="text-muted-foreground">{text.leavesUnknown}</p>;
  const values = plan.values.map(({ place, entries }) => text.inEntries(place, entries));
  if (!values.length && !plan.remarks.length) return null;
  const keptUntil = day(plan.keptUntil.toISOString().slice(0, 10));
  return (
    <Notice tone="waiting" title={text.leavesTitle}>
      {values.length > 0 && <p>{text.leavesBehind(values.join(", "), keptUntil)}</p>}
      {plan.remarks.map((remark) => (
        <p key={remark}>{remark}</p>
      ))}
    </Notice>
  );
}
