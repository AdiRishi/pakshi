import {
  Button,
  CheckField,
  CopyButton,
  Facts,
  FormDialog,
  Notice,
  RadioField,
  Section,
  TextField,
  toast,
  useForm,
  useFormat,
} from "@repo/ui";
import { useRouter } from "@tanstack/react-router";
import { useAction } from "pakshi/react";
import { useState } from "react";

import { changeRecovery, type openRecovery } from "../../pages/succession";
import { useWords } from "../../words";
import { Page } from "../frame/page";
import { refusedForm } from "../use-do";
import { words } from "./recovery-words";

type Data = Awaited<ReturnType<typeof openRecovery>>;
type Decision = Parameters<typeof changeRecovery>[0];
type Choice = Decision["choice"];
type Link = { url: string; expiresAt: number };

export function Recovery({ data }: { data: Data }) {
  const text = useWords(words);
  const router = useRouter();
  const { momentInside } = useFormat();
  const [choice, setChoice] = useState<Choice>();
  const [link, setLink] = useState<Link>();
  const { claim, operator } = data;
  const choose = (next: Choice) => (
    <Button
      label={text[next]}
      variant={next === "request" || next === "finish" ? "solid" : "outline"}
      onAction={() => {
        setLink(undefined);
        setChoice(next);
      }}
    />
  );
  const invitation = claim?.invitation;
  const delivery = claim?.delivery;
  const active = claim && !["frozen", "completed"].includes(claim.state);
  const open = active && !["changed", "opening"].includes(claim.state);
  return (
    <Page
      title={text.title(data.name)}
      actions={[{ label: text.refresh, onAction: () => router.invalidate() }]}
    >
      <div className="grid max-w-2xl gap-4 wrap-anywhere">
        {!claim &&
          (operator ? (
            <Notice>{text.noRequest}</Notice>
          ) : (
            <Section title={text.request} description={text.exception}>
              <p>{text.process}</p>
              <div>{choose("request")}</div>
            </Section>
          ))}
        {link && (
          <Notice title={text.private} tone="waiting">
            <p>{text.link(momentInside(link.expiresAt))}</p>
            <div data-agent-secret>
              {link.url} <CopyButton text={link.url} label={text.private} />
            </div>
          </Notice>
        )}
        {claim && (
          <Section title={text.request} description={text.warning}>
            <Facts
              items={[
                [text.case, claim.id],
                [text.by, claim.by],
                [text.email, claim.email],
                [text.displaced, claim.displaced ?? text.empty],
                [text.reason, claim.reason],
                [
                  text.deadline,
                  claim.deadline ? momentInside(claim.deadline.getTime()) : text.opening,
                ],
                ...(invitation ? [[text.expiry, momentInside(invitation.expiresAt)] as const] : []),
                ...(delivery
                  ? [
                      [
                        text.delivery,
                        delivery === "private"
                          ? text.private
                          : delivery === "queued"
                            ? text.queued
                            : delivery === "failed"
                              ? text.failed
                              : text.unknown,
                      ] as const,
                    ]
                  : []),
              ]}
            />
            <Notice
              tone="waiting"
              title={
                claim.state === "frozen"
                  ? text.frozen
                  : claim.state === "completed"
                    ? text.completed
                    : claim.state === "changed"
                      ? text.changed
                      : claim.state === "finishing"
                        ? text.finishing
                        : invitation?.accepted
                          ? text.accepted
                          : invitation
                            ? text.pending
                            : text.waiting
              }
            >
              {claim.failed ? text.failures(claim.failed) : text.unknown}
            </Notice>
            {operator && open && <p>{text.review}</p>}
            {claim.review && (
              <p>
                {claim.review.email} · {claim.review.reference}
              </p>
            )}
            {active && (
              <div className="flex flex-wrap gap-2">
                {open && operator && claim.canReview && (
                  <>
                    {choose("invite")}
                    {choose("handoff")}
                  </>
                )}
                {open && claim.requester && !operator && invitation?.accepted && choose("finish")}
                {choose("object")}
                {(operator || claim.requester) && choose("cancel")}
              </div>
            )}
          </Section>
        )}
      </div>
      {choice && (
        <Review
          key={choice}
          data={data}
          choice={choice}
          close={() => setChoice(undefined)}
          handOver={setLink}
        />
      )}
    </Page>
  );
}

interface Fields {
  email: string;
  displaced: string;
  reason: string;
  method: "contact" | "records" | null;
  evidence: string;
  verified: boolean;
}
function Review({
  data,
  choice,
  close,
  handOver,
}: {
  data: Data;
  choice: Choice;
  close: () => void;
  handOver: (link: Link) => void;
}) {
  const text = useWords(words);
  const { run } = useAction(changeRecovery);
  const [decision, setDecision] = useState<Decision>();
  const { claim, name, projectId, ownership, operator } = data;
  const asking = choice === "request";
  const reviewing = choice === "invite" || choice === "handoff";
  async function submit(input: Decision) {
    const result = await run(input);
    if (!result.ok) return refusedForm(result);
    if (result.value.sent) setDecision(input);
    else {
      if ("url" in result.value && result.value.url)
        handOver({ url: result.value.url, expiresAt: result.value.expiresAt });
      if (choice === "finish") toast.success(text.finished);
      if (choice === "cancel") toast.success(text.cancelled);
      close();
    }
    return undefined;
  }
  const form = useForm<Fields>({
    saved: { email: "", displaced: "", reason: "", method: null, evidence: "", verified: false },
    required: asking
      ? ["email", "reason", "verified"]
      : reviewing
        ? ["method", "evidence", "verified"]
        : [],
    save: async (values) =>
      submit({
        name,
        projectId,
        ownership,
        operator,
        choice,
        claim: claim?.id ?? null,
        invitation: claim?.invitation?.id ?? null,
        ...values,
        email: values.email || null,
        displaced: values.displaced || null,
        reason: values.reason || null,
        evidence: values.evidence || null,
        code: null,
      }),
  });
  const code = useForm({
    saved: { code: "" },
    required: ["code"],
    save: async (values) => decision && submit({ ...decision, ...values }),
  });
  if (decision)
    return (
      <FormDialog
        key="code"
        title={text[choice]}
        description={text.otp}
        form={code}
        submit={text[choice]}
        isOpen
        onOpenChange={close}
      >
        <TextField label={text.code} autoComplete="one-time-code" {...code.field("code")} />
      </FormDialog>
    );
  return (
    <FormDialog
      title={text[choice]}
      description={
        reviewing
          ? text.review
          : choice === "object"
            ? text.stop
            : choice === "cancel"
              ? text.end
              : text.warning
      }
      isOpen
      onOpenChange={close}
      form={form}
      submit={choice === "object" ? text.object : text.send}
    >
      {asking && (
        <>
          <TextField label={text.email} type="email" {...form.field("email")} />
          <TextField
            label={text.displaced}
            type="email"
            hint={text.vacancy}
            {...form.field("displaced")}
          />
          <TextField label={text.reason} {...form.field("reason")} />
        </>
      )}
      {reviewing && (
        <>
          <RadioField
            label={text.method}
            choices={[
              { value: "contact", label: text.contact },
              { value: "records", label: text.records },
            ]}
            {...form.field("method")}
          />
          <TextField label={text.evidence} {...form.field("evidence")} />
        </>
      )}
      {(reviewing || asking) && (
        <CheckField
          label={
            asking
              ? text.verifiedRequest
              : choice === "handoff"
                ? text.confirm + " " + text.verified
                : text.confirm
          }
          {...form.field("verified")}
        />
      )}
    </FormDialog>
  );
}
