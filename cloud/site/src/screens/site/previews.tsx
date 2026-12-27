import {
  ActionMenu,
  askAndRun,
  Button,
  CopyButton,
  CopyText,
  Dialog,
  Disclosure,
  Empty,
  Mark,
  Notice,
  Section,
  SidePanel,
  TextLink,
  toast,
  useFormat,
} from "@repo/ui";
import { ExternalLink } from "lucide-react";
import { useAction } from "pakshi/react";
import { useState } from "react";

import {
  openPreviewLink,
  openSite,
  planPreview,
  publishPreview,
  readPreviewEmails,
  stopPreview,
} from "../../pages/site";
import { useWords } from "../../words";
import { Outside } from "../anchor";
import { useMe } from "../frame/frame";
import { orSay, SaysNo } from "../use-do";
import { useSite } from "./frame";
import { words } from "./preview-words";

type Site = Awaited<ReturnType<typeof openSite>>;
type Preview = Site["previews"][number];
type Plan = Awaited<ReturnType<typeof planPreview>>;

/** Enough of a build's name to tell it from the others. */
const shortBuild = ({ build }: Preview) => build.slice(0, 8);

export function Previews() {
  const { previews, live } = useSite();
  const text = useWords(words);
  const [leaving, setLeaving] = useState<readonly Preview[]>([]);
  return (
    <>
      {/* It stays while it is empty, also without a gap, or nobody hears a warning that comes. */}
      <div className="grid gap-3 empty:absolute" aria-live="polite">
        {leaving.map((preview) => (
          <Notice key={preview.id} tone="waiting" title={text.ended(shortBuild(preview))}>
            <p>{text.leaving}</p>
            <p className="wrap-anywhere">{new URL(preview.address).host}</p>
          </Notice>
        ))}
      </div>
      {(live || previews.length > 0) && (
        <Section title={text.title} description={previews.length ? text.why : text.noneWhy}>
          {previews.length ? (
            <ul className="divide-border divide-y">
              {previews.map((preview) => (
                <li
                  key={preview.id}
                  className="border-border grid grid-cols-[minmax(0,1fr)] gap-3 py-4 first:border-t last:pb-0"
                >
                  <Review
                    preview={preview}
                    onLeaving={() => setLeaving((before) => [...before, preview])}
                  />
                </li>
              ))}
            </ul>
          ) : (
            <CopyText text="npx pakshi preview" label={text.copyCommand} />
          )}
        </Section>
      )}
    </>
  );
}

function Review({
  preview,
  onLeaving,
}: {
  readonly preview: Preview;
  /** It has ended, and its link may still work. */
  readonly onLeaving: () => void;
}) {
  const { name, refused } = useSite();
  const { id, address, createdAt, until, build, newerThanPreview: newer } = preview;
  const text = useWords(words);
  const { momentInside } = useFormat();
  const [open, setOpen] = useState<"studio" | "inbox" | null>(null);
  const [emails, setEmails] = useState<Emails>([]);
  const stopping = useAction(stopPreview);
  const reading = useAction(readPreviewEmails);
  const short = shortBuild(preview);
  const made = momentInside(createdAt.getTime());
  const about = `${text.build(short)}, ${made}`;
  const isRefused = refused?.build === build;
  const close = () => setOpen(null);
  async function readEmails(known: Emails) {
    const { emails: found } = await orSay(reading.run)({ name, id, skip: known.length });
    setEmails([...known, ...found]);
  }
  async function end() {
    const { pending } = await orSay(stopping.run)({ name, id });
    if (pending) onLeaving();
    else toast.success(text.ended(short));
  }
  return (
    <>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-0.5">
        <div className="flex flex-wrap items-center gap-x-3">
          <h3 className="font-semibold">{text.build(short)}</h3>
          {preview.isLive ? (
            <Mark tone="good">{text.live}</Mark>
          ) : (
            isRefused && <Mark tone="bad">{text.refused}</Mark>
          )}
        </div>
        <p className="text-muted-foreground">{text.dates(made, momentInside(until.getTime()))}</p>
        <div className="flex items-center gap-1">
          <span className="min-w-0 overflow-clip text-ellipsis whitespace-nowrap [overflow-clip-margin:4px]">
            <TextLink link={<Outside href={address} />}>{new URL(address).host}</TextLink>
          </span>
          <CopyButton text={address} label={text.copyLink} />
        </div>
        {isRefused && <p>{text.refusedWhy}</p>}
        {newer && !preview.isLive && <p>{text.newerWhy(newer.release, newer.by)}</p>}
      </div>
      <div className="flex flex-wrap justify-between gap-x-6 gap-y-2">
        <div className="flex flex-wrap gap-2">
          <Button
            label={text.open}
            about={about}
            icon={<ExternalLink aria-hidden />}
            link={<Outside href={address} />}
          />
          <Button label={text.studio} about={about} onAction={() => setOpen("studio")} />
          <Button
            label={text.inbox}
            about={about}
            onAction={async () => {
              await readEmails([]);
              setOpen("inbox");
            }}
          />
        </div>
        <div className="flex flex-wrap gap-2">
          {!preview.isLive && <Publish preview={preview} about={about} />}
          <ActionMenu
            label={text.more(about)}
            groups={[
              [
                {
                  label: text.end,
                  asks: {
                    kind: "delete",
                    question: text.endAsk(short),
                    consequence: text.endWhy(name),
                    confirm: text.end,
                  },
                  onAction: end,
                },
              ],
            ]}
          />
        </div>
      </div>
      <Dialog
        title={text.studioOf(short)}
        description={text.studioWhy}
        isOpen={open === "studio"}
        onOpenChange={close}
      >
        <Studio preview={preview} onOpened={close} />
      </Dialog>
      <SidePanel
        title={text.inboxOf(short)}
        description={text.inboxWhy}
        isWide
        isOpen={open === "inbox"}
        onOpenChange={close}
        // They can have sign-in codes in them.
        onClosed={() => setEmails([])}
      >
        <Inbox emails={emails} onLook={() => readEmails(emails)} />
      </SidePanel>
    </>
  );
}

function Publish({ preview, about }: { readonly preview: Preview; readonly about: string }) {
  const { name, working } = useSite();
  const { id } = preview;
  const text = useWords(words);
  const consequencesOf = useConsequences();
  const { run, pending } = useAction(publishPreview);

  /** Somebody else may have published since this page was read, so the question reads it again. */
  async function ask() {
    const [site, plan] = await Promise.all([openSite({ name }), planPreview({ name, id })]);
    const chosen = site.previews.find((one) => one.id === id);
    if (!chosen) throw new SaysNo(text.gone);
    if (site.working !== null) throw new SaysNo(text.busy(name));
    await askAndRun(
      {
        kind: "publish",
        question: text.publishAsk(shortBuild(chosen), name),
        consequence: consequencesOf(site, chosen, plan),
        confirm: text.publish,
      },
      async () => {
        await orSay(run)({ name, id, replaces: site.live?.release ?? null });
      },
    );
  }
  return (
    <Button
      label={text.publish}
      about={about}
      isDisabled={working !== null || pending}
      onAction={ask}
    />
  );
}

/** What visitors get and lose if this preview is published now. */
function useConsequences() {
  const text = useWords(words);
  const { day } = useFormat();
  return ({ live, address }: Site, { newerThanPreview: newer }: Preview, plan: Plan) => {
    if (!live) return `${text.publishFirst(new URL(address).host)} ${text.publishSecrets}`;
    const sentences = [text.publishNext(live.release)];
    if (newer) sentences.push(text.publishOlder(newer.release, newer.by));
    if ("problem" in plan || !plan.isKnown) sentences.push(text.leavesUnknown);
    else {
      if (plan.values.length) {
        const values = plan.values.map(({ place, entries }) => text.inEntries(place, entries));
        const keptUntil = day(plan.keptUntil.toISOString().slice(0, 10));
        sentences.push(text.leavesBehind(values.join(", "), keptUntil));
      }
      sentences.push(...plan.remarks);
    }
    return [...sentences, text.publishSecrets].join(" ");
  };
}

function Studio({
  preview: { id, studio },
  onOpened,
}: {
  readonly preview: Preview;
  readonly onOpened: () => void;
}) {
  const { name } = useSite();
  const { email } = useMe();
  const text = useWords(words);
  const { run } = useAction(openPreviewLink);

  /** The link signs somebody in, so it goes from the answer to the new window and stands nowhere here. */
  async function becomeOwner() {
    // A browser only lets a click open a window, and the answer comes later.
    const opened = window.open("", "_blank");
    if (opened) opened.opener = null;
    try {
      const { url } = await orSay(run)({ name, id });
      (opened ?? window).location.replace(url);
      onOpened();
    } catch (error) {
      opened?.close();
      throw error;
    }
  }
  return (
    <>
      <div className="grid gap-2">
        <p className="wrap-anywhere">{text.studioFirst(email)}</p>
        <p>{text.studioAgain}</p>
      </div>
      <div className="flex flex-wrap justify-end gap-2">
        <Button label={text.signIn} link={<Outside href={studio} />} />
        <Button label={text.becomeOwner} variant="solid" onAction={becomeOwner} />
      </div>
    </>
  );
}

type Emails = Extract<
  Awaited<ReturnType<typeof readPreviewEmails>>,
  { readonly ok: true }
>["value"]["emails"];

function Inbox({
  emails,
  onLook,
}: {
  readonly emails: Emails;
  readonly onLook: () => Promise<void>;
}) {
  const text = useWords(words);
  const newest = emails.at(-1)?.id;
  const [shown, setShown] = useState(newest);
  const [known, setKnown] = useState(newest);
  if (known !== newest) {
    setKnown(newest);
    setShown(newest);
  }
  return (
    <>
      <div>
        <Button label={text.look} onAction={onLook} />
      </div>
      {emails.length ? (
        <ul className="border-border divide-border divide-y border-y">
          {emails.toReversed().map(({ id, to, subject, text: body }) => (
            <li key={id} className="py-2">
              <Disclosure
                title={subject}
                summary={to}
                isOpen={shown === id}
                onOpenChange={(isOpen) => setShown(isOpen ? id : undefined)}
              >
                <p className="text-muted-foreground wrap-anywhere">{text.to(to)}</p>
                <p className="mt-2 wrap-anywhere whitespace-pre-wrap">{body}</p>
              </Disclosure>
            </li>
          ))}
        </ul>
      ) : (
        <Empty title={text.noEmails}>{text.noEmailsWhy}</Empty>
      )}
    </>
  );
}
