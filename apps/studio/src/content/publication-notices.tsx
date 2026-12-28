import { Notice, toast, useFormat } from "@repo/ui";

import { useMe } from "../shell/me.ts";
import { type Collection, useSiteLanguageName } from "../shell/site.ts";
import type { EntryState } from "./draft.ts";
import { useEditorWords } from "./use-list-words.ts";
import type { RunStep, Step } from "./use-publish.ts";

interface PublicationNoticesProps {
  collection: Collection;
  state: EntryState;
  asksLanguage: boolean;
  runStep: RunStep;
  onSendBack: () => void;
  onTakeAlong: (plan: NonNullable<EntryState["scheduled"]>) => Promise<void>;
}

export function PublicationNotices({
  collection: { name, can },
  state: { problem, scheduled: plan, offline, review, draftRevision },
  asksLanguage,
  runStep,
  onSendBack,
  onTakeAlong,
}: PublicationNoticesProps) {
  const text = useEditorWords(name);
  const { momentInside } = useFormat();
  const { isLooking } = useMe();
  const languageName = useSiteLanguageName();
  const run = (step: Step, message: string) => async () => {
    await runStep(step);
    toast.success(message);
  };
  const drop = run({ kind: "unschedule" }, text.staysDraft);
  const stay = run({ kind: "take_offline_at", at: null }, text.stays);
  const withdraw = run({ kind: "withdraw_review" }, text.isWithdrawn);

  return (
    <>
      {problem && (
        <Notice tone="bad" title={text.wasStopped}>
          {problem}
        </Notice>
      )}
      {plan && (
        <Notice
          {...(plan.isOld && { tone: "waiting" })}
          title={(plan.isOld ? text.goesOnlineOld : text.goesOnline)(
            momentInside(plan.at),
            asksLanguage ? plan.languages.map(languageName) : [],
          )}
          actions={
            can.publish
              ? [
                  ...(plan.isOld
                    ? [{ label: text.takeAlong, onAction: () => onTakeAlong(plan) }]
                    : []),
                  { label: text.dontPublish, onAction: drop },
                ]
              : []
          }
        >
          {plan.isOld && text.oldPlanWhy}
        </Notice>
      )}
      {offline && (
        <Notice
          title={text.goesOffline(momentInside(offline.at))}
          actions={can.publish ? [{ label: text.stay, onAction: stay }] : []}
        >
          {null}
        </Notice>
      )}
      {review?.kind === "asked" &&
        (can.publish ? (
          <Notice
            tone="waiting"
            title={text.asks(review.by)}
            actions={[{ label: text.sendBack, onAction: onSendBack }]}
          >
            {review.revision !== draftRevision && `${text.changedSinceAsked} `}
            {asksLanguage ? text.asksIn(review.languages.map(languageName)) : text.asksToPublish}
          </Notice>
        ) : (
          <Notice
            title={text.waits}
            actions={
              // An owner who looks with another role sees what a colleague with it does.
              review.isYours && !isLooking ? [{ label: text.withdraw, onAction: withdraw }] : []
            }
          >
            {text.waitsWhy}
          </Notice>
        ))}
      {review?.kind === "sent_back" && (
        <Notice tone="waiting" title={text.cameBack(review.by)}>
          <span className="whitespace-pre-line">{review.note}</span>
        </Notice>
      )}
    </>
  );
}
