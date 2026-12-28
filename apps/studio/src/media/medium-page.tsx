import { StaffRefusal } from "@repo/staff-client";
import {
  Button,
  Failed,
  FocusField,
  Form,
  Loading,
  LongTextField,
  Notice,
  Section,
  TextField,
  toast,
  useForm,
  useFormat,
  type Point,
} from "@repo/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import { ExternalLink, FileText, Replace } from "lucide-react";
import { useState } from "react";

import { useHistoryOf } from "../activity/use-history.tsx";
import { api, type Answer } from "../api.ts";
import { Anchor } from "../components/anchor.tsx";
import { isRecording, Player } from "../fields/player.tsx";
import { formatBytes } from "../format/bytes.ts";
import { useWords } from "../i18n/words.ts";
import { useBackToList } from "../lists/back-to-list.ts";
import { usePageNames } from "../shell/menu.tsx";
import { NotFound } from "../shell/not-found.tsx";
import { Page } from "../shell/page.tsx";
import { useClock, useSite, useSiteLanguageName } from "../shell/site.ts";
import { mediumQuery, refreshLists, refreshMedia } from "./data.ts";
import { useMayChangeMedia } from "./may-change.ts";
import { ReplaceDialog } from "./replace-dialog.tsx";
import { Uses } from "./uses.tsx";
import { words } from "./words.ts";

const route = getRouteApi("/studio/media/$id");
export type Opened = Answer<"media.open">;

export function MediumPage() {
  const { id } = route.useParams();
  const names = usePageNames();
  const query = useQuery(mediumQuery(id));
  if (query.data) return <Medium key={id} opened={query.data} />;
  if (query.error instanceof StaffRefusal && query.error.code === "not_found") return <NotFound />;
  return (
    <Page title={names.media}>
      {query.error ? (
        <Failed
          error={query.error}
          onRetry={async () => {
            await query.refetch();
          }}
        />
      ) : (
        <Loading />
      )}
    </Page>
  );
}

function Medium({ opened }: { opened: Opened }) {
  const { medium, former, uses, hidden, isHeld, isInVersions, canChange } = opened;
  const { id, name, url, width, height, bytes } = medium;
  const text = useWords(words);
  const names = usePageNames();
  const { momentInside, day } = useFormat();
  const { locale } = useClock();
  const { languages } = useSite();
  const languageName = useSiteLanguageName();
  const client = useQueryClient();
  const navigate = useNavigate();
  const { isFromList, goBack, onClick } = useBackToList();
  const mayDelete = useMayChangeMedia();
  const history = useHistoryOf({ kind: "medium", collection: null, id, name });
  const canReplace = canChange && !isHeld;
  const [isReplacing, setIsReplacing] = useState(false);
  const isPicture = width > 0;
  const count = uses.length + hidden;
  const locks = mayDelete
    ? [!canChange && text.needsPublish, isHeld && text.isHeld].filter((why) => why !== false)
    : [];

  const form = useForm<{ name: string; focus: Point } & Record<`alt ${string}`, string>>({
    saved: {
      name,
      focus: medium.focus,
      ...Object.fromEntries(languages.map((one) => [`alt ${one}`, medium.alt[one] ?? ""])),
    },
    required: ["name"],
    save: async ({ name: written, focus, ...alts }) => {
      const alt = Object.fromEntries(
        languages.map((one) => [one, String(alts[`alt ${one}`] ?? "")]),
      );
      await api.call("media.change", { id, name: written, alt, focus });
      await refreshMedia(client);
    },
  });

  async function remove() {
    await api.call("media.delete", { ids: [id] });
    await refreshLists(client);
    toast.success(text.isDeleted(1));
    if (isFromList) goBack();
    else await navigate({ to: "/media", ignoreBlocker: true });
  }
  async function bringBack(wanted: string) {
    try {
      await api.call("media.bring_back", { id, former: wanted });
    } finally {
      await refreshMedia(client);
    }
    toast.success(text.isBack);
  }

  return (
    <Page
      title={name}
      back={{ label: names.media, link: <Link to="/media" onClick={onClick} /> }}
      facts={[
        isPicture && text.facts(width, height),
        formatBytes(bytes, locale),
        text.addedAt(momentInside(medium.addedAt)),
      ]
        .filter(Boolean)
        .join(", ")}
      actions={[
        {
          label: text.open,
          icon: <ExternalLink aria-hidden />,
          link: <Anchor href={url} target="_blank" />,
        },
        ...(canReplace
          ? [
              {
                label: text.replace,
                icon: <Replace aria-hidden />,
                onAction: () => setIsReplacing(true),
              },
            ]
          : []),
      ]}
      more={[
        history,
        mayDelete && !count && !isHeld
          ? [
              {
                label: text.delete,
                onAction: remove,
                asks: {
                  kind: "delete",
                  question: text.deleteTitle(name),
                  consequence: [text.deleteWhy(1), isInVersions && text.deleteVersions]
                    .filter(Boolean)
                    .join(" "),
                  confirm: text.deleteConfirm,
                },
              },
            ]
          : [],
      ]}
      aside={
        <>
          <Form form={form}>
            <TextField {...form.field("name")} label={text.name} isDisabled={!canChange} />
            {isPicture &&
              languages.map((one, at) => (
                <LongTextField
                  key={one}
                  rows={2}
                  {...form.field(`alt ${one}`)}
                  lang={one}
                  label={languages.length > 1 ? text.describeIn(languageName(one)) : text.describe}
                  {...(at === languages.length - 1 && { hint: text.describeWhy })}
                  isDisabled={!canChange}
                />
              ))}
          </Form>
          <Section title={text.access}>
            <p>{text.accessWhy}</p>
          </Section>
          {former.length > 0 && (
            <Section title={text.former(former.length)} description={text.formerWhy}>
              <ul className="grid gap-5">
                {former.map((one) => (
                  <li key={one.id} className="grid justify-items-start gap-2">
                    {one.width > 0 && (
                      <img src={one.url} alt="" className="bg-muted max-h-32 max-w-full" />
                    )}
                    <p className="wrap-anywhere">
                      {one.name}
                      <br />
                      <span className="text-muted-foreground">
                        {text.until(day(new Date(one.until).toISOString().slice(0, 10)))}
                      </span>
                    </p>
                    {canReplace && (
                      <Button
                        label={text.bringBack}
                        about={one.name}
                        onAction={() => bringBack(one.id)}
                        asks={{
                          kind: "publish",
                          question: text.bringBackTitle(one.name),
                          consequence: text.bringBackWhy,
                          confirm: text.bringBack,
                        }}
                      />
                    )}
                  </li>
                ))}
              </ul>
            </Section>
          )}
        </>
      }
    >
      {locks.length > 0 && (
        <Notice>
          {locks.map((why) => (
            <p key={why}>{why}</p>
          ))}
        </Notice>
      )}
      <section aria-label={text.file} className="ui-panel grid grid-cols-[minmax(0,1fr)] gap-5">
        {isPicture ? (
          <FocusField
            {...form.field("focus")}
            url={url}
            label={text.focus}
            hint={text.focusWhy}
            isDisabled={!canChange}
          />
        ) : isRecording(medium) ? (
          <Player file={medium} label={name} />
        ) : (
          <div className="bg-muted flex items-center gap-3 p-4">
            <FileText aria-hidden className="text-muted-foreground size-5 shrink-0" />
            <span className="min-w-0 flex-1 truncate">{name}</span>
          </div>
        )}
      </section>
      <Section
        title={count ? text.uses(count) : text.usedNowhere}
        {...(!isHeld && {
          description:
            count === 0
              ? text.usedNowhereWhy
              : [canReplace && text.changesAll, mayDelete && text.deleteFirst]
                  .filter(Boolean)
                  .join(" "),
        })}
      >
        {hidden > 0 && <p className="text-muted-foreground">{text.hidden(hidden)}</p>}
        {uses.length > 0 && <Uses label={text.uses(count)} uses={uses} />}
      </Section>
      {isReplacing && <ReplaceDialog opened={opened} onClose={() => setIsReplacing(false)} />}
    </Page>
  );
}
