import { ActionMenu, Button, Section, toast, useFormat, type Action } from "@repo/ui";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { CircleAlert } from "lucide-react";
import { useState } from "react";

import { api } from "../api.ts";
import { useWords } from "../i18n/words.ts";
import { linkToPlace } from "../shell/places.ts";
import { useSite } from "../shell/site.ts";
import { attentionQuery, keyOf, type Item } from "./attention.ts";
import { words } from "./words.ts";

/** What went wrong, with what somebody can do about it. What they can do something about is first. */
export function Problems({
  items,
  more,
}: {
  items: readonly Item[];
  more: (() => Promise<void>) | undefined;
}) {
  const text = useWords(words);
  const site = useSite();
  const [firstNew, setFirstNew] = useState<number>();
  const focusFirst = (heading: HTMLHeadingElement | null) => {
    if (!heading) return;
    heading.focus();
    setFirstNew(undefined);
  };
  const problems = items.map((problem, index) => ({
    index,
    problem,
    link: (problem.opens && linkToPlace(problem.opens, site)) ?? undefined,
  }));
  if (!problems.length) return null;
  const canAct = ({ problem, link }: (typeof problems)[number]) =>
    link !== undefined || problem.failedJobs?.canRunAgain === true;
  return (
    <Section title={text.blocked}>
      <ul
        aria-label={text.blocked}
        className="divide-border border-border -mx-(--ui-inset) -mb-(--ui-inset) divide-y border-t"
      >
        {problems
          .toSorted((one, other) => Number(canAct(other)) - Number(canAct(one)))
          .map(({ problem, link, index }) => (
            <Problem
              key={keyOf(problem)}
              problem={problem}
              link={link}
              focus={index === firstNew ? focusFirst : undefined}
            />
          ))}
        {more && (
          <li className="px-(--ui-inset) py-3">
            <Button
              label={text.moreFailures}
              onAction={async () => {
                await more();
                setFirstNew(items.length);
              }}
            />
          </li>
        )}
      </ul>
    </Section>
  );
}

interface ProblemProps {
  problem: Item;
  focus: ((element: HTMLHeadingElement | null) => void) | undefined;
  link: ReturnType<typeof linkToPlace>;
}

function Problem({ problem: { title, detail, failedJobs, count }, link, focus }: ProblemProps) {
  const text = useWords(words);
  const client = useQueryClient();
  const showAgain = () => client.invalidateQueries({ queryKey: attentionQuery.queryKey });

  const { number } = useFormat();
  const batch = failedJobs && count !== null && count > 1 ? number(failedJobs.ids.length) : null;
  const dismiss = batch ? text.dismissBatch(batch) : text.dismiss;
  const actions: Action[] = [];
  if (failedJobs?.canRunAgain) {
    actions.push({
      label: batch ? text.retryBatch(batch) : text.tryAgain,
      about: title,
      onAction: async () => {
        try {
          await api.call("jobs.run_again", { ids: failedJobs.ids });
          toast.success(batch ? text.retryingBatch(batch) : text.triesAgain);
        } finally {
          await showAgain();
        }
      },
    });
  }
  if (link) actions.push({ label: text.see, about: title, link: <Link {...link} /> });
  const more: Action[] = failedJobs
    ? [
        {
          label: dismiss,
          asks: {
            kind: "stop",
            question: text.dismissTitle(title),
            consequence: batch ? text.dismissBatchWhy(batch) : text.dismissWhy,
            confirm: dismiss,
          },
          onAction: async () => {
            try {
              await api.call("jobs.dismiss", { ids: failedJobs.ids });
              toast.success(batch ? text.dismissedBatch(batch) : text.dismissed);
            } finally {
              await showAgain();
            }
          },
        },
      ]
    : [];
  return (
    <li className="flex flex-wrap items-start gap-x-3 gap-y-2.5 px-(--ui-inset) py-3">
      <CircleAlert aria-hidden className="text-destructive mt-0.5 size-4 shrink-0" />
      <div className="min-w-0 flex-1 basis-56 text-pretty">
        <h3 tabIndex={-1} ref={focus}>
          {title}
        </h3>
        <p className="text-muted-foreground">
          {detail}
          {failedJobs?.request && ` ${text.number(failedJobs.request)}`}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2 max-md:ps-7">
        {actions.map((action) => (
          <Button key={action.label} {...action} />
        ))}
        <ActionMenu label={text.moreFor(title)} groups={[more]} variant="quiet" />
      </div>
    </li>
  );
}
