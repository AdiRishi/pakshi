import { ActionMenu, Button, Section, toast, type Action } from "@repo/ui";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { CircleAlert } from "lucide-react";

import { api } from "../api.ts";
import { useWords } from "../i18n/words.ts";
import { linkToPlace } from "../shell/places.ts";
import { useSite } from "../shell/site.ts";
import { attentionQuery, keyOf, type Item } from "./attention.ts";
import { words } from "./words.ts";

/** What went wrong, with what somebody can do about it. What they can do something about is first. */
export function Problems({ items }: { items: readonly Item[] }) {
  const text = useWords(words);
  const site = useSite();
  const problems = items
    .filter(({ section }) => section === "problem")
    .map((problem) => ({
      problem,
      link: (problem.opens && linkToPlace(problem.opens, site)) ?? undefined,
    }));
  if (!problems.length) return null;
  const canAct = ({ problem, link }: (typeof problems)[number]) =>
    link !== undefined || problem.failedJobs?.canRunAgain === true;
  return (
    <Section title={text.blocked} description={text.blockedWhy}>
      <ul
        aria-label={text.blocked}
        className="divide-border border-border -mx-(--ui-inset) -mb-(--ui-inset) divide-y border-t"
      >
        {problems
          .toSorted((one, other) => Number(canAct(other)) - Number(canAct(one)))
          .map(({ problem, link }) => (
            <Problem key={keyOf(problem)} problem={problem} link={link} />
          ))}
      </ul>
    </Section>
  );
}

interface ProblemProps {
  problem: Item;
  link: ReturnType<typeof linkToPlace>;
}

function Problem({ problem: { title, detail, failedJobs }, link }: ProblemProps) {
  const text = useWords(words);
  const client = useQueryClient();
  const showAgain = () => client.invalidateQueries({ queryKey: attentionQuery.queryKey });

  const actions: Action[] = [];
  if (failedJobs?.canRunAgain) {
    actions.push({
      label: text.tryAgain,
      about: title,
      onAction: async () => {
        try {
          await api.call("jobs.run_again", { ids: failedJobs.ids });
          toast.success(text.triesAgain);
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
          label: text.dismiss,
          asks: {
            kind: "stop",
            question: text.dismissTitle(title),
            consequence: text.dismissWhy,
            confirm: text.dismiss,
          },
          onAction: async () => {
            await api.call("jobs.dismiss", { ids: failedJobs.ids });
            toast.success(text.dismissed);
            await showAgain();
          },
        },
      ]
    : [];
  return (
    <li className="flex flex-wrap items-start gap-x-3 gap-y-2.5 px-(--ui-inset) py-3">
      <CircleAlert aria-hidden className="text-destructive mt-0.5 size-4 shrink-0" />
      <div className="min-w-0 flex-1 basis-56 text-pretty">
        <h3>{title}</h3>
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
