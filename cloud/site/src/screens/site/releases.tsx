import {
  type Action,
  Button,
  CopyText,
  Empty,
  Facts,
  Failed,
  FormDialog,
  Loading,
  Section,
  SidePanel,
  useForm,
  useFormat,
} from "@repo/ui";
import { Boxes } from "lucide-react";
import { useAction, useQuery } from "pakshi/react";
import { useEffect, useState } from "react";

import { compareReleases, goBack, readReleases } from "../../pages/site";
import { useWords } from "../../words";
import { Row, Rows } from "../frame/rows";
import { orRefuseForm } from "../use-do";
import { RefusedRow } from "./attention";
import { useSite } from "./frame";
import { publisherOf } from "./overview";
import { words } from "./words";

type Release = Awaited<ReturnType<typeof readReleases>>["items"][number];
/** So many files stand in a line. */
const shownFiles = 4;

export function Releases() {
  const { name, live, working, canChange, refused } = useSite();
  const text = useWords(words);
  const { moment } = useFormat();
  const [cursor, setCursor] = useState<string | null>(null);
  const { data, error } = useQuery(readReleases, { name, cursor });
  const isCompared = data?.isCompared ?? true;
  useEffect(() => {
    if (!isCompared) compareReleases({ name, cursor }).catch(console.error);
  }, [isCompared, name, cursor]);
  const [shown, setShown] = useState<Release | null>(null);
  const [target, setTarget] = useState<Release | null>(null);
  const { items, nextCursor = null } = data ?? {};
  const back = (release: Release): Action => ({
    label: text.back,
    about: text.release(release.number),
    isDisabled: working !== null,
    onAction: () => setTarget(release),
  });
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      {refused && canChange && (
        <Section title={text.lastAttempt}>
          <Rows>
            <RefusedRow />
          </Rows>
        </Section>
      )}
      {!items ? (
        error ? (
          <Failed error={error} />
        ) : (
          <Loading />
        )
      ) : items.length ? (
        <Section title={text.releases} description={text.releasesWhy}>
          <Rows label={text.releases}>
            {items.map((release) => (
              <Row
                key={release.id}
                icon={<Boxes />}
                title={text.release(release.number)}
                detail={
                  <>
                    <Story release={release} />
                    <p>{`${publisherOf(release, text)}, ${moment(release.at.getTime())}`}</p>
                  </>
                }
                state={
                  release.number === live?.release && canChange
                    ? { tone: "good", label: text.live }
                    : undefined
                }
                actions={[
                  ...(release.canComeBack && canChange ? [back(release)] : []),
                  {
                    label: text.details,
                    about: text.release(release.number),
                    onAction: () => setShown(release),
                  },
                ]}
              />
            ))}
          </Rows>
          {(cursor !== null || nextCursor !== null) && (
            <div className="flex gap-2 pt-3">
              {cursor !== null && <Button label={text.newest} onAction={() => setCursor(null)} />}
              {nextCursor !== null && (
                <Button label={text.earlier} onAction={() => setCursor(nextCursor)} />
              )}
            </div>
          )}
        </Section>
      ) : (
        <Empty title={text.noReleases}>{text.noReleasesWhy}</Empty>
      )}
      <SidePanel
        title={text.release(shown?.number ?? 0)}
        isOpen={shown !== null}
        onOpenChange={() => setShown(null)}
      >
        {shown && <Details release={shown} />}
      </SidePanel>
      {target && <GoBack to={target} onClose={() => setTarget(null)} />}
    </div>
  );
}

/** What somebody needs to know before visitors get an earlier release again. */
function GoBack({ to, onClose }: { readonly to: Release; readonly onClose: () => void }) {
  const { name, live, address } = useSite();
  const text = useWords(words);
  const { moment } = useFormat();
  const { run } = useAction(goBack);
  const form = useForm({
    saved: {},
    save: async () => {
      const refused = await orRefuseForm(run)({ name, release: to.number });
      return refused ?? onClose();
    },
  });
  return (
    <FormDialog
      form={form}
      title={text.backAsk(to.number)}
      submit={text.backTo(to.number)}
      isWide
      isOpen
      onOpenChange={onClose}
      needsPerson={{ kind: "publish", consequence: text.backWhy }}
    >
      <Facts
        items={[
          [text.address, new URL(address).host],
          [text.live, live && `${text.release(live.release)}, ${live.build.slice(0, 8)}`],
          [
            text.goesBackTo,
            `${text.release(to.number)}, ${to.build.slice(0, 8)}, ${moment(to.at.getTime())}`,
          ],
          [text.dataLabel, text.dataStays],
          [text.ifUnsafe, text.ifUnsafeWhy],
        ]}
      />
    </FormDialog>
  );
}

function Details({ release }: { readonly release: Release }) {
  const { name } = useSite();
  const text = useWords(words);
  const { moment } = useFormat();
  const { number, build, commit, at, files, changed } = release;
  return (
    <div className="grid gap-5">
      <Facts
        items={[
          [text.publishedBy, publisherOf(release, text)],
          [text.publishedAt, moment(at.getTime())],
          [text.build, <Code key="build">{build}</Code>],
          [text.source, commit === null ? text.noSource : <Code key="commit">{commit}</Code>],
        ]}
      />
      {commit !== null && (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-1.5">
          <h3 className="font-semibold">{text.getSource}</h3>
          <CopyText
            text={`npx @pakshi/cli pull ${name} --release ${number}`}
            label={text.copyCommand}
          />
        </div>
      )}
      <div className="grid gap-1.5">
        <h3 className="font-semibold">{text.what}</h3>
        {files.length ? (
          <ul className="grid gap-1">
            {files.map(({ path, change }) => (
              <li key={path} className="flex justify-between gap-3">
                <Code>{path}</Code>
                <span className="text-muted-foreground">{text.changes[change]}</span>
              </li>
            ))}
            {changed !== null && changed > files.length && (
              <li className="text-muted-foreground">{text.more(changed - files.length)}</li>
            )}
          </ul>
        ) : (
          <Story release={release} />
        )}
      </div>
    </div>
  );
}

const Code = ({ children }: { readonly children: string }) => (
  <code className="min-w-0 bg-transparent p-0 wrap-anywhere">{children}</code>
);

/** What is different from the release before, as far as somebody can say. */
function Story({
  release: { number, backTo, changed, files, noStory },
}: {
  readonly release: Release;
}) {
  const text = useWords(words);
  if (backTo !== null) return <p>{text.wentBack(backTo)}</p>;
  if (number === 1) return <p>{text.first}</p>;
  if (changed === null) return <p>{noStory === null ? text.noStoryYet : text.noStory[noStory]}</p>;
  if (!changed) return <p>{text.nothing}</p>;
  const shown = files.slice(0, shownFiles).map(({ path }) => path);
  const rest = changed - shown.length;
  return (
    <p>
      {text.files(changed, shown.join(", "))}
      {rest > 0 && ` ${text.more(rest)}`}
    </p>
  );
}
