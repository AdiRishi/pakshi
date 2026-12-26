import { StaffCallFailed } from "@repo/staff-client";
import { Notice, ProgressBar, TextLink, useFormat, useUi } from "@repo/ui";
import { Link } from "@tanstack/react-router";

import { useWords } from "../i18n/words.ts";
import type { Kept } from "./kept.ts";
import { isShort, useMany, type Work } from "./provider.tsx";
import { words } from "./words.ts";

/** How far the work on many is, above every page, and what became of it. */
export function ManyWorks() {
  const { works } = useMany();
  // Whoever began those still looks at the question.
  const shown = works.filter((one) => one.standing.kind !== "running" || !isShort(one));
  if (!shown.length) return null;
  return (
    <div className="mx-auto grid w-full max-w-7xl gap-3 px-4 pt-5 md:px-8 print:hidden">
      {shown.map((work) => (
        <WorkNotice key={work.id} work={work} />
      ))}
    </div>
  );
}

function WorkNotice({ work }: { work: Work }) {
  const text = useWords(words);
  const { explain } = useUi();
  const { number } = useFormat();
  const { goOn, stop, close } = useMany();
  const { call, label, list, count, done, standing } = work;

  if (standing.kind === "running") {
    const title = text.underWay(label, list);
    return (
      <Notice title={title} actions={[{ label: text.stop, onAction: () => stop(work) }]}>
        <p className="tabular-nums">{text.progress(number(done), number(count))}</p>
        <ProgressBar label={title} done={done} of={count} />
      </Notice>
    );
  }
  if (standing.kind === "stopped") {
    const { why } = standing;
    // Without an answer, nobody knows about the few that were on their way.
    const hadNoAnswer = why === "closed" || why === "elsewhere" || why instanceof StaffCallFailed;
    const says = hadNoAnswer ? text.atLeast : text.progress;
    const reasons = {
      closed: text.windowClosed,
      stopped: text.youStopped,
      code: text.needsCode,
      elsewhere: text.elsewhere,
    };
    return (
      <Notice
        tone={why instanceof Error ? "bad" : "waiting"}
        title={text.hasStopped(label, list)}
        actions={[
          { label: text.goOn, onAction: () => goOn(work) },
          { label: text.leaveRest, onAction: () => close(work) },
        ]}
      >
        {says(number(done), number(count))} {why instanceof Error ? explain(why) : reasons[why]}
      </Notice>
    );
  }
  const { refused } = standing;
  const title = [
    done > 0 && `${text.outcomes[call](done, number(done), label)}.`,
    text.stayed(refused.length, number(refused.length)),
  ];
  return (
    <Notice
      tone="bad"
      title={title.filter(Boolean).join(" ")}
      actions={[{ label: text.close, onAction: () => close(work) }]}
    >
      <ul className="mt-1 grid max-h-60 gap-1 overflow-y-auto">
        {refused.map(({ id, name, message }) => (
          <li key={id}>
            {name === null ? (
              text.unknown
            ) : (
              <TextLink link={linkTo(work, id)}>{name || text.untitled}</TextLink>
            )}
            {text.because(message)}
          </li>
        ))}
      </ul>
    </Notice>
  );
}

const pages = {
  records: "/records/$collection/$id",
  content: "/content/$collection/$id",
} as const;

const linkTo = ({ area, collection }: Kept, id: string) =>
  area === "forms" ? (
    <Link to="/records/$collection" params={{ collection }} search={{ list: "all", open: id }} />
  ) : (
    <Link to={pages[area]} params={{ collection, id }} />
  );
