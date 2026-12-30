import {
  Button,
  CopyButton,
  CopyText,
  Dialog,
  Disclosure,
  Empty,
  Notice,
  Section,
  SidePanel,
  TextLink,
  toast,
  useFormat,
} from "@repo/ui";
import { Link } from "@tanstack/react-router";
import { ExternalLink, Eye } from "lucide-react";
import { useAction } from "pakshi/react";
import { useState } from "react";

import { openPreviewLink, readPreviewEmails, stopPreview } from "../../pages/site";
import { useWords } from "../../words";
import { Outside } from "../anchor";
import { useMe } from "../frame/frame";
import { Row, Rows } from "../frame/rows";
import { orSay } from "../use-do";
import { useSite } from "./frame";
import { words } from "./preview-words";
import { type Preview, shortBuild, usePublish } from "./publish";

export function Previews() {
  const { name, previews, canChange, permissions } = useSite();
  const text = useWords(words);
  if (!canChange) return <Empty title={text.stopped}>{text.stoppedWhy}</Empty>;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <PreviewList key={name} title={text.title} />
      {permissions.includes("previews.create") ? (
        <Section title={previews.length ? text.another : text.none} description={text.noneWhy}>
          <CopyText text="npx pakshi preview" label={text.copyCommand} />
        </Section>
      ) : (
        !previews.length && <Empty title={text.none} />
      )}
    </div>
  );
}

/** Builds to look at before anybody publishes one. */
export function PreviewList({ title, most }: { readonly title: string; readonly most?: number }) {
  const { name, previews } = useSite();
  const text = useWords(words);
  const [leaving, setLeaving] = useState<readonly Preview[]>([]);
  const publishing = usePublish();
  const shown = previews.slice(0, most);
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
      {shown.length > 0 && (
        <Section
          title={title}
          {...(most === undefined && { description: text.why })}
          action={
            shown.length < previews.length
              ? {
                  label: text.all(previews.length),
                  link: <Link to="/sites/$name/previews" params={{ name }} />,
                }
              : undefined
          }
        >
          <Rows label={title}>
            {shown.map((preview) => (
              <Review
                key={preview.id}
                preview={preview}
                onPublish={() => publishing.open(preview)}
                onLeaving={() => setLeaving((before) => [...before, preview])}
              />
            ))}
          </Rows>
        </Section>
      )}
      {publishing.dialog}
    </>
  );
}

function Review({
  preview,
  onPublish,
  onLeaving,
}: {
  readonly preview: Preview;
  readonly onPublish: () => Promise<void>;
  /** It has ended, and its link may still work. */
  readonly onLeaving: () => void;
}) {
  const { name, refused, working, permissions } = useSite();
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
  const isRefused = refused?.build === build && !preview.isLive;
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
    <Row
      icon={<Eye />}
      title={text.build(short)}
      detail={
        <>
          <p>{text.dates(made, momentInside(until.getTime()))}</p>
          {newer && !preview.isLive && <p>{text.newerWhy(newer.release, newer.by)}</p>}
        </>
      }
      state={
        preview.isLive
          ? { tone: "good", label: text.live }
          : isRefused
            ? { tone: "bad", label: text.refused }
            : { tone: "neutral", label: text.toReview }
      }
      {...(permissions.includes("previews.end") && {
        more: {
          label: text.more(about),
          groups: [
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
          ],
        },
      })}
    >
      <div className="grid grid-cols-[minmax(0,1fr)] gap-3 md:ps-11">
        <div className="flex items-center gap-1">
          <span className="min-w-0 overflow-clip text-ellipsis whitespace-nowrap [overflow-clip-margin:4px]">
            <TextLink link={<Outside href={address} />}>{new URL(address).host}</TextLink>
          </span>
          <CopyButton text={address} label={text.copyLink} />
        </div>
        <div className="flex flex-wrap justify-between gap-2">
          <div className="flex flex-wrap gap-2">
            <Button
              label={text.open}
              about={about}
              icon={<ExternalLink aria-hidden />}
              link={<Outside href={address} />}
            />
            {permissions.includes("previews.review") && (
              <Button label={text.studio} about={about} onAction={() => setOpen("studio")} />
            )}
            {permissions.includes("previews.inbox") && (
              <Button
                label={text.inbox}
                about={about}
                onAction={async () => {
                  await readEmails([]);
                  setOpen("inbox");
                }}
              />
            )}
          </div>
          {!preview.isLive && permissions.includes("releases.publish") && (
            <Button
              label={text.publish}
              about={about}
              variant="solid"
              isDisabled={working !== null}
              onAction={onPublish}
            />
          )}
        </div>
      </div>
      {permissions.includes("previews.review") && (
        <Dialog
          title={text.studioOf(short)}
          description={text.studioWhy}
          isOpen={open === "studio"}
          onOpenChange={close}
        >
          <Studio preview={preview} onOpened={close} />
        </Dialog>
      )}
      {permissions.includes("previews.inbox") && (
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
      )}
    </Row>
  );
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
