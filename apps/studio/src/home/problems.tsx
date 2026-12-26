import { Notice, toast, type Action } from "@repo/ui";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { api } from "../api.ts";
import { useWords } from "../i18n/words.ts";
import { linkToPlace } from "../shell/places.ts";
import { useSite } from "../shell/site.ts";
import { attentionQuery, keyOf, type Item } from "./attention.ts";
import { words } from "./words.ts";

/** What went wrong, with what somebody can do about it. */
export function Problems({ items }: { items: readonly Item[] }) {
  const problems = items.filter(({ section }) => section === "problem");
  if (!problems.length) return null;
  return (
    <div className="grid gap-3 lg:col-start-1">
      {problems.map((problem) => (
        <Problem key={keyOf(problem)} problem={problem} />
      ))}
    </div>
  );
}

function Problem({ problem }: { problem: Item }) {
  const text = useWords(words);
  const site = useSite();
  const client = useQueryClient();
  const { title, detail, failedJobs } = problem;
  const link = problem.opens && linkToPlace(problem.opens, site);
  const showAgain = () => client.invalidateQueries({ queryKey: attentionQuery.queryKey });

  const actions: Action[] = [];
  if (link) actions.push({ label: text.see, about: title, link: <Link {...link} /> });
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
  if (failedJobs) {
    actions.push({
      label: text.dismiss,
      about: title,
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
    });
  }
  return (
    <Notice tone="bad" title={title} actions={actions}>
      {detail}
      {failedJobs?.request && ` ${text.number(failedJobs.request)}`}
    </Notice>
  );
}
