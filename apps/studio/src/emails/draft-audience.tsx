import { StaffRefusal } from "@repo/staff-client";
import { Button, Notice, SelectField, StepForm, useFormat } from "@repo/ui";
import { hashKey, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useRef, useState } from "react";

import { api, type Answer, type Question } from "../api.ts";
import { useWords } from "../i18n/words.ts";
import { RecordFields } from "../records/record-fields.tsx";
import { startsOf, useRecordForm } from "../records/use-record-form.ts";
import { useMe } from "../shell/me.ts";
import { useSite, type Site } from "../shell/site.ts";
import { words } from "./audience-words.ts";
import { words as emailWords } from "./words.ts";

type Audience = NonNullable<Site["audiences"]>[number];
type Approval = Question<"email.send_draft">;
type Counts = Answer<"email.preview_audience">["counts"];
type Delivery =
  | { kind: "sending" | "uncertain"; approval: Approval }
  | { kind: "accepted"; revision: string; communication: string }
  | { kind: "unavailable"; revision: string }
  | { kind: "refused"; revision: string; message: string };

export function useDraftDelivery(revision: string | undefined) {
  const client = useQueryClient();
  const text = useWords(words);
  const email = useWords(emailWords);
  const [delivery, setDelivery] = useState<Delivery>();
  const waiting = delivery?.kind === "uncertain" || delivery?.kind === "sending";
  const result =
    delivery && "revision" in delivery && delivery.revision === revision ? delivery : undefined;

  function preview(request: Question<"email.preview_audience">) {
    setDelivery(undefined);
    return api.call("email.preview_audience", request);
  }

  async function send(approval: Approval) {
    setDelivery({ kind: "sending", approval });
    try {
      const { communication } = await api.call("email.send_draft", approval);
      setDelivery({ kind: "accepted", revision: approval.revision, communication });
    } catch (error) {
      if (!(error instanceof StaffRefusal)) setDelivery({ kind: "uncertain", approval });
      else if (delivery?.kind === "uncertain")
        setDelivery({ kind: "unavailable", revision: approval.revision });
      else setDelivery({ kind: "refused", revision: approval.revision, message: error.message });
      return;
    }
    await client.invalidateQueries({ queryKey: ["email.history"] });
  }

  const history = {
    label: result?.kind === "accepted" ? email.viewSend : email.history,
    link: (
      <Link
        to="/emails/history"
        search={result?.kind === "accepted" ? { communication: result.communication } : {}}
        target="_blank"
        rel="noopener"
      />
    ),
  };
  function notice() {
    if (delivery?.kind === "uncertain")
      return (
        <Notice
          tone="waiting"
          title={text.uncertain}
          actions={[
            {
              label: text.retry,
              asks: {
                kind: "send",
                question: text.retryQuestion,
                consequence: text.retryWhy,
                confirm: text.retry,
              },
              onAction: () => send(delivery.approval),
            },
            history,
          ]}
        >
          {text.recover}
        </Notice>
      );
    if (!result) return null;
    if (result.kind === "refused") return <Notice tone="bad">{result.message}</Notice>;
    return result.kind === "accepted" ? (
      <Notice tone="good" title={text.accepted} actions={[history]}>
        {text.history}
      </Notice>
    ) : (
      <Notice tone="waiting" title={text.unavailable} actions={[history]}>
        {text.check}
      </Notice>
    );
  }

  return {
    actions: waiting || (result && result.kind !== "refused") ? undefined : { preview, send },
    notice: notice(),
    waiting,
    leave: waiting ? { title: text.leave, description: text.leaveWhy } : undefined,
  };
}

export type AudienceActions = ReturnType<typeof useDraftDelivery>["actions"];

interface AudienceProps {
  saved: Answer<"email.save_draft">;
  subject: string;
  captured: boolean;
  actions: NonNullable<AudienceActions>;
}

export function DraftAudience(props: AudienceProps) {
  const { audiences = [] } = useSite();
  const { role, permissions, accessRevision } = useMe();
  const text = useWords(words);
  const [name, setName] = useState<string | null>(null);
  const audience = audiences.find((one) => one.name === name);
  if (!audiences.length) return null;
  return (
    <div className="border-line grid min-w-0 grid-cols-1 gap-3 border-t pt-3">
      <SelectField
        label={text.audience}
        choices={audiences.map(({ name, label }) => ({ value: name, label }))}
        value={audience?.name ?? null}
        onChange={setName}
      />
      {audience && (
        <AudienceForm
          key={hashKey([props.saved, audience, role, permissions, accessRevision])}
          {...props}
          audience={audience}
        />
      )}
    </div>
  );
}

function AudienceForm({
  audience,
  saved,
  subject,
  captured,
  actions,
}: AudienceProps & { audience: Audience }) {
  const text = useWords(words);
  const { number } = useFormat();
  const shown = useRef<HTMLDivElement>(null);
  const [review, setReview] = useState<{ approval: Approval; counts: Counts }>();
  const form = useRecordForm({
    fields: audience.input,
    saved: startsOf(audience.input),
    async send(input) {
      setReview(undefined);
      const request = { ...saved, audience: audience.name, input };
      const { counts, comparison } = await actions.preview(request);
      setReview({ counts, approval: { ...request, comparison } });
    },
  });
  if (review && !form.isSaving && form.hasChanges) setReview(undefined);
  return (
    <>
      <fieldset className="min-w-0" disabled={form.isSaving} onInput={() => setReview(undefined)}>
        <StepForm form={form} submit={text.preview}>
          {Object.keys(audience.input).length > 0 && (
            <RecordFields
              area="audience"
              collection={audience.name}
              fields={audience.input}
              form={form}
              titles={[]}
            />
          )}
        </StepForm>
      </fieldset>
      {review && !form.isSaving && (
        <div ref={shown} className="grid gap-2" aria-live="polite">
          <h3 className="text-base">{text.eligible(review.counts.eligible)}</h3>
          <dl className="text-muted-foreground grid grid-cols-1 gap-x-6 gap-y-1 sm:grid-cols-2">
            {(["duplicate", "missing", "invalid", "excluded"] as const).map((reason) => (
              <div key={reason} className="flex justify-between gap-2">
                <dt>{text[reason]}</dt>
                <dd className="tabular-nums">{number(review.counts[reason])}</dd>
              </div>
            ))}
          </dl>
          {review.counts.eligible > 0 && (
            <Button
              label={text.send}
              asks={{
                kind: "send",
                question: text.question(review.counts.eligible),
                consequence: (captured ? text.simulated : text.consequence)(
                  subject,
                  audience.label,
                ),
                confirm: text.send,
              }}
              onAction={() => {
                // The confirmation dialog can outlive this review if access changes.
                if (shown.current) return actions.send(review.approval);
              }}
            />
          )}
        </div>
      )}
    </>
  );
}
