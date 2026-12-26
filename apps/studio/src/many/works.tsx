import { StaffCallFailed, type ManyResult } from "@repo/staff-client";
import { Notice, ProgressBar, TextLink, useFormat, useUi, type Action } from "@repo/ui";
import { Link } from "@tanstack/react-router";
import { useEffect, useRef } from "react";

import { useWords } from "../i18n/words.ts";
import { useSite } from "../shell/site.ts";
import type { Kept } from "./kept.ts";
import { isShort, undoOf, useMany, useOutcome, type Work } from "./provider.tsx";
import { words } from "./words.ts";

/** How far the work on many is, above every page, and what became of it. */
export function ManyWorks() {
  const { works } = useMany();
  // Whoever began those still looks at the question.
  const shown = works.filter((one) => one.standing.kind !== "running" || !isShort(one));
  return (
    <>
      <Heard works={shown} />
      {shown.length > 0 && (
        <div className="bg-background sticky top-(--frame-top) z-10 mx-auto grid max-h-[60dvh] w-full max-w-7xl gap-3 overflow-y-auto px-4 pt-5 pb-2 md:px-8 print:hidden">
          {shown.map((work) => (
            <WorkNotice key={work.id} work={work} />
          ))}
        </div>
      )}
    </>
  );
}

function useTitle() {
  const text = useWords(words);
  const { number } = useFormat();
  return ({ label, count, list }: Kept) => text.underWay(label, number(count), list);
}

/** The start, every tenth part and the end, for somebody who hears the page. An alert says the rest. */
function Heard({ works }: { works: readonly Work[] }) {
  const text = useWords(words);
  const { language } = useUi();
  const percent = new Intl.NumberFormat(language, { style: "percent" });
  const titleOf = useTitle();
  const outcomeOf = useOutcome();
  const says = (work: Work) => {
    const { standing, done, count } = work;
    if (standing.kind === "running") {
      if (standing.isStopping) return text.stopsSoon;
      return text.percent(titleOf(work), percent.format(Math.floor((done / count) * 10) / 10));
    }
    if (standing.kind === "stopped" && !(standing.why instanceof Error))
      return `${text.hasStopped(titleOf(work))}.`;
    if (standing.kind === "over" && !standing.result.refused.length)
      return `${outcomeOf(work, done)}.`;
    return "";
  };
  return <output className="sr-only">{works.map(says).filter(Boolean).join(" ")}</output>;
}

function WorkNotice({ work }: { work: Work }) {
  const title = useTitle()(work);
  const { standing } = work;
  const box = useRef<HTMLElement>(null);
  const step = standing.kind === "running" && standing.isStopping ? "stopping" : standing.kind;
  const last = useRef(step);
  useEffect(() => {
    if (last.current === step) return;
    last.current = step;
    // The button that somebody pressed here is gone.
    if (document.activeElement === document.body) box.current?.focus({ preventScroll: true });
  }, [step]);
  return (
    <section ref={box} aria-label={title} tabIndex={-1}>
      <Standing work={work} title={title} />
    </section>
  );
}

function Standing({ work, title }: { work: Work; title: string }) {
  const text = useWords(words);
  const { explain } = useUi();
  const { number } = useFormat();
  const { goOn, stop, close } = useMany();
  const { count, done, standing } = work;
  const putAway: Action = { label: text.close, onAction: () => close(work) };

  if (standing.kind === "running") {
    const { isStopping } = standing;
    return (
      <Notice
        title={title}
        actions={isStopping ? [] : [{ label: text.stop, onAction: () => stop(work) }]}
      >
        <p className="tabular-nums">
          {text.progress(number(done), number(count))} {isStopping && text.stopsSoon}
        </p>
        <ProgressBar label={title} done={done} of={count} />
      </Notice>
    );
  }
  if (standing.kind === "refused") {
    return (
      <Notice tone="bad" title={text.notBegun(title)} actions={[putAway]}>
        {standing.message}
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
        title={text.hasStopped(title)}
        actions={[
          { label: text.goOn, onAction: () => goOn(work) },
          { label: text.leaveRest, onAction: () => close(work) },
        ]}
      >
        {says(number(done), number(count))} {why instanceof Error ? explain(why) : reasons[why]}
      </Notice>
    );
  }
  return <Over work={work} result={standing.result} putAway={putAway} />;
}

interface OverProps {
  work: Work;
  result: ManyResult;
  putAway: Action;
}

function Over({ work, result: { refused, added }, putAway }: OverProps) {
  const text = useWords(words);
  const { number } = useFormat();
  const outcomeOf = useOutcome();
  const undo = useUndo(work);
  const { done } = work;
  const halfway = refused.filter(({ isHalfway }) => isHalfway);
  const stayed = refused.length - halfway.length;
  const says = [
    done > 0 && `${outcomeOf(work, done)}.`,
    halfway.length > 0 && text.halfway(halfway.length, number(halfway.length)),
    stayed > 0 && text.stayed(stayed, number(stayed)),
  ];
  return (
    <Notice
      tone={refused.length ? "bad" : "good"}
      title={says.filter(Boolean).join(" ")}
      actions={[...(undo ? [{ label: text.undo, onAction: undo }] : []), putAway]}
    >
      {added > 0 && <p>{text.added(added, number(added))}</p>}
      {refused.length > 0 && (
        <ul className="mt-1 grid max-h-60 gap-1 overflow-y-auto">
          {[...halfway, ...refused.filter(({ isHalfway }) => !isHalfway)].map(
            ({ id, name, message }) => (
              <li key={id}>
                {name === null ? (
                  text.unknown
                ) : (
                  <TextLink link={linkTo(work, id)}>{name || text.untitled}</TextLink>
                )}
                {text.because(message)}
              </li>
            ),
          )}
        </ul>
      )}
    </Notice>
  );
}

/** Brings back what this piece of work has deleted. */
function useUndo(work: Kept) {
  const { begin } = useMany();
  const text = useWords(words);
  const [language] = useSite().languages;
  const call = undoOf(work);
  if (!call) return undefined;
  const { id: doneBy, list, area, collection, done: count } = work;
  const job = { label: text.undo, list, area, collection, count, isForGood: false };
  const input = { collection };
  return async () => {
    if (call === "content.bring_back")
      await begin({
        ...job,
        call,
        input,
        selection: { list: { collection, language }, doneBy },
      });
    else {
      const everything = { search: null, where: {}, orderBy: [] };
      const deleted = { collection, show: "deleted", ...everything };
      await begin({ ...job, call, input, selection: { list: deleted, doneBy } });
    }
  };
}

const linkTo = ({ area, collection }: Kept, id: string) => {
  switch (area) {
    case "payments":
      return <Link to="/payments/$id" params={{ id }} />;
    case "memberships":
      return <Link to="/payments/memberships/$id" params={{ id }} />;
    case "people":
      return <Link to="/people/$id" params={{ id }} />;
    case "forms":
      return (
        <Link
          to="/records/$collection"
          params={{ collection }}
          search={{ list: "all", open: id }}
        />
      );
    case "records":
      return <Link to="/records/$collection/$id" params={{ collection, id }} />;
    case "content":
      return <Link to="/content/$collection/$id" params={{ collection, id }} />;
  }
};
