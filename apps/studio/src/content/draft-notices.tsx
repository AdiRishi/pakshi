import { Notice, SidePanel } from "@repo/ui";

import { useExplain } from "../errors.ts";
import { Clashes } from "../saving/clashes.tsx";
import type { Collection } from "../shell/site.ts";
import { Differences, useKeyName, useSharingFields } from "./differences.tsx";
import { fieldAt } from "./parted.ts";
import type { OpenEntry } from "./use-entry.ts";
import { useEditorWords } from "./use-list-words.ts";
import { useStepText } from "./use-step-text.ts";

interface DraftNoticesProps {
  collection: Collection;
  open: OpenEntry;
  onSeeNews: () => void;
}

/** What a colleague did meanwhile, and what is in the way of saving. */
export function DraftNotices({
  collection: { name, can },
  open: { draft, step, news, error },
  onSeeNews,
}: DraftNoticesProps) {
  const text = useEditorWords(name);
  const explain = useExplain();
  const sayStep = useStepText(name);
  return (
    <>
      {step && (
        <Notice
          title={sayStep(step)}
          actions={[{ label: text.gotIt, onAction: draft.dismissStep }]}
        >
          {null}
        </Notice>
      )}
      {news && (
        <Notice
          tone="waiting"
          title={text.news(news.by ?? text.byCode)}
          actions={[{ label: text.seeNews, onAction: onSeeNews }]}
        >
          {can.publish ? text.newsWhy : null}
        </Notice>
      )}
      {error && (
        <Notice
          tone="bad"
          title={text.failed}
          actions={[
            {
              label: text.retry,
              onAction: async () => {
                await draft.save();
              },
            },
          ]}
        >
          {explain(error)} {text.failedWhy}
        </Notice>
      )}
    </>
  );
}

interface DraftProps {
  collection: Collection;
  open: OpenEntry;
}

/** What a colleague and this person both changed, to choose one of the two. */
export function DraftClashes({
  collection: { fields },
  open: { draft, saved, edits, clash, titles },
}: DraftProps) {
  const nameOfKey = useKeyName(fields);
  const sharing = useSharingFields();
  if (!clash) return null;
  return (
    <Clashes
      by={clash.by}
      clashes={clash.keys.map((key) => ({
        key,
        label: nameOfKey(key),
        field: fieldAt(fields, key) ?? sharing,
      }))}
      mine={edits}
      theirs={saved}
      titles={titles}
      onChoose={draft.choose}
    />
  );
}

/** What a colleague changed. Closing it counts as having looked. */
export function News({
  collection: { name, fields, can },
  open: { draft, news, complete, nowSeen, titles },
  onClose,
}: DraftProps & { onClose: () => void }) {
  const text = useEditorWords(name);
  if (!news) return null;
  const { by, before } = news;
  return (
    <SidePanel
      isOpen
      isWide
      onOpenChange={() => {
        draft.look();
        onClose();
      }}
      title={text.newsTitle(by ?? text.byCode)}
      description={text.newsLook}
    >
      <Differences
        fields={fields}
        before={complete(before)}
        now={nowSeen}
        titles={titles}
        beforeName={text.before}
        onPutBack={can.change ? (key) => draft.putBack(key, before) : undefined}
      />
    </SidePanel>
  );
}
