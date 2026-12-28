import { Notice, TextLink, toast, useFormat } from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { useMe } from "../shell/me.ts";
import { type Collection, useSiteLanguageName } from "../shell/site.ts";
import type { EntryState } from "./draft.ts";
import { useEditorWords } from "./use-list-words.ts";
import { versionsQuery } from "./use-online.ts";
import type { RunStep, Step } from "./use-publish.ts";

interface PublicationNoticesProps {
  collection: Collection;
  id: string;
  state: EntryState;
  asksLanguage: boolean;
  runStep: RunStep;
  /** What the plan changes in every language that is online, by the names of the fields. */
  planShares: readonly string[];
  onSendBack: () => void;
  onTakeAlong: (plan: NonNullable<EntryState["scheduled"]>) => Promise<void>;
}

export function PublicationNotices({
  collection: { name, can },
  id,
  state: { revision, published, problem, scheduled: plan, offline, review, draftRevision },
  asksLanguage,
  runStep,
  planShares,
  onSendBack,
  onTakeAlong,
}: PublicationNoticesProps) {
  const text = useEditorWords(name);
  const { momentInside } = useFormat();
  const { isLooking } = useMe();
  const languageName = useSiteLanguageName();
  const entry = { collection: name, id };
  const run = (step: Step, message: string) => async () => {
    await runStep(step);
    toast.success(message);
  };
  const drop = run({ kind: "unschedule" }, text.staysDraft);
  const stay = run({ kind: "take_offline_at", at: null }, text.stays);
  const withdraw = run({ kind: "withdraw_review" }, text.isWithdrawn);

  const alsoIn = published
    .map(({ language }) => language)
    .filter((language) => !plan?.languages.includes(language));
  const isOldReview = review?.kind === "asked" && review.revision !== draftRevision;
  const { data: asked } = useQuery({
    ...versionsQuery(entry, revision),
    enabled: isOldReview,
    select: (versions) => versions.find((one) => one.revision === review?.revision)?.number,
  });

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
                    ? [
                        {
                          label: text.takeAlong,
                          onAction: () => onTakeAlong(plan),
                          asks: {
                            kind: "publish",
                            question: text.takeAlongTitle,
                            consequence: text.takeAlongWhy(
                              asksLanguage ? plan.languages.map(languageName) : [],
                              momentInside(plan.at),
                            ),
                            confirm: text.takeAlong,
                          },
                        } as const,
                      ]
                    : []),
                  { label: text.dontPublish, onAction: drop },
                ]
              : []
          }
        >
          {plan.isOld && `${text.oldPlanWhy} `}
          {alsoIn.length > 0 &&
            planShares.length > 0 &&
            `${text.planShares(planShares, alsoIn.map(languageName))} `}
          <TextLink
            link={
              <Link
                to="/content/$collection/$id/history"
                params={entry}
                search={{ language: plan.languages[0], version: "planned" }}
              />
            }
          >
            {text.seePlanned}
          </TextLink>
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
            {isOldReview && (
              <>
                {text.changedSinceAsked}{" "}
                {/* Pakshi keeps what was asked for only once somebody else has gone on with it. */}
                {asked !== undefined && (
                  <TextLink
                    link={
                      <Link
                        to="/content/$collection/$id/history"
                        params={entry}
                        search={{
                          language: review.languages[0],
                          version: "draft",
                          against: asked,
                        }}
                      />
                    }
                  >
                    {text.seeSince}
                  </TextLink>
                )}{" "}
              </>
            )}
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
