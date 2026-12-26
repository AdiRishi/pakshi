import { isSameEverywhere } from "@repo/definition";
import { useMutation } from "@tanstack/react-query";
import {
  CalendarClock,
  CalendarSync,
  Ellipsis,
  ExternalLink,
  EyeOff,
  History,
  PanelRight,
  Trash2,
} from "lucide-react";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { api } from "../api.ts";
import { Button, IconButton } from "../components/button.tsx";
import { FormDialog } from "../components/dialog.tsx";
import { Menu, MenuItem, MenuSeparator } from "../components/menu.tsx";
import { toasts } from "../components/toasts.tsx";
import { usePreviewRoom } from "../components/use-width.ts";
import { useExplain } from "../errors.ts";
import { useWords } from "../i18n/words.ts";
import { BackLink } from "../layout/page.tsx";
import { wayOf } from "../lists/way.ts";
import { words } from "../records/words.ts";
import { useSite, type Collection } from "../shell/site.ts";
import { additionsTo } from "../shop/products/additions.tsx";
import { DeleteEntry } from "./delete-entry.tsx";
import { languagesToOffer, type Standing } from "./online.ts";
import { PublishPanel } from "./publish-panel.tsx";
import { RepeatEntry } from "./repeat-entry.tsx";
import { EntryMark } from "./state.tsx";
import type { useDraft } from "./use-draft.ts";
import type { Step, Steps } from "./use-publish.ts";
import { Versions } from "./versions.tsx";

interface EntryHeaderProps {
  collection: Collection;
  entry: { collection: string; id: string };
  title: string;
  /** The one that somebody writes in. */
  language: string;
  standingOf: (language: string) => Standing;
  editing: ReturnType<typeof useDraft>;
  steps: Steps;
  onStep: (step: Step, onDone?: () => void) => void;
  /** Whether it is on a day, so that it can be on others too. */
  canRepeat: boolean;
  isBeside: boolean;
  onBeside: () => void;
}

/** Where the entry stands, and what can happen to it as a whole. */
export function EntryHeader({
  collection,
  entry,
  title,
  language,
  standingOf,
  editing: { draft, state, clash, error, isSaving },
  steps,
  onStep,
  canRepeat,
  isBeside,
  onBeside,
}: EntryHeaderProps) {
  const { t } = useTranslation();
  const { languages } = useSite();
  const hasPreviewRoom = usePreviewRoom();
  const buttons = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState<"versions" | "delete" | "offline" | "schedule" | "repeat">();
  const close = () => setOpen(undefined);
  const { repeat } = useWords(words);
  const { name, label, made, path, can } = collection;

  const preview = usePreview(draft, entry, language);
  const { Actions } = additionsTo(name);
  const published = state?.published.map((one) => one.language) ?? [];
  const isOnline = published.length > 0;
  const isEdited = draft.isUnsaved || !isOnline || Boolean(state?.changed.length);

  const hasNoChoice = languages.length === 1 || isSameEverywhere(collection);
  // A text in another language may be half written, so nobody publishes it without seeing that.
  const isOnlyThis =
    published.includes(language) &&
    published.every((one) => one === language || standingOf(one) !== "changed");
  const ready = hasNoChoice ? languages : isOnlyThis ? [language] : undefined;
  const publishButton = (
    <Button
      variant="primary"
      pending={steps.isPending && steps.variables.kind === "publish"}
      disabled={clash !== null || !isEdited}
      {...(ready && { onClick: () => onStep({ kind: "publish", languages: ready }) })}
    >
      <span className="@2xl:hidden">{t("content.publish")}</span>
      <span className="@max-2xl:hidden">
        {t(isOnline && isEdited ? "content.publishChanges" : "content.publish")}
      </span>
    </Button>
  );
  const panel = {
    state,
    languages: hasNoChoice ? languages : languagesToOffer(collection, languages, language),
    asksLanguages: !hasNoChoice,
    standingOf,
    pending: steps.isPending,
    onStep,
  };

  return (
    <>
      {/* On a phone, only the buttons stay in view. */}
      <header className="lg:border-line lg:bg-paper max-lg:contents lg:sticky lg:top-0 lg:z-20 lg:border-b lg:px-12 lg:py-3">
        <div className="max-lg:contents lg:flex lg:min-h-11 lg:max-w-[46rem] lg:items-center lg:justify-between lg:gap-6">
          <div className="min-w-0 max-lg:px-5 max-lg:pt-3 max-lg:sm:px-8">
            {made === "content" && (
              <BackLink
                to={{
                  to: "/content/$collection",
                  params: { collection: name },
                  search: wayOf(name)?.address ?? {},
                }}
                label={label}
              />
            )}
            <p className="flex flex-wrap items-baseline gap-x-4 text-sm max-lg:min-h-7 max-lg:pt-1">
              <EntryMark state={state} />
              <output className="text-muted-foreground">
                {isSaving
                  ? t("saving.now")
                  : error
                    ? null
                    : draft.isUnsaved
                      ? t("saving.soon")
                      : state && t("saving.done")}
              </output>
            </p>
          </div>
          <div
            ref={buttons}
            className="max-lg:border-line max-lg:bg-paper flex shrink-0 items-center gap-2 max-lg:sticky max-lg:top-(--frame-top) max-lg:z-20 max-lg:border-b max-lg:px-5 max-lg:py-2.5 max-lg:sm:px-8"
          >
            {path !== null &&
              (hasPreviewRoom ? (
                !isBeside && (
                  <Button icon={<PanelRight aria-hidden />} onClick={onBeside}>
                    {t("preview.beside")}
                  </Button>
                )
              ) : (
                <Button
                  icon={<ExternalLink aria-hidden />}
                  pending={preview.isPending}
                  onClick={() => preview.mutate(openTab())}
                >
                  {t("preview.open")}
                </Button>
              ))}
            {can.publish && (
              <div className="@max-2xl:hidden">
                <PublishPanel
                  {...panel}
                  kind="schedule"
                  trigger={
                    <Button icon={<CalendarClock aria-hidden />} disabled={clash !== null}>
                      {t("content.later")}
                    </Button>
                  }
                />
              </div>
            )}
            {can.publish &&
              (ready ? (
                publishButton
              ) : (
                <PublishPanel {...panel} kind="publish" trigger={publishButton} />
              ))}
            <div className={state ? undefined : "@2xl:hidden"}>
              <Menu
                align="end"
                trigger={
                  <IconButton label={t("common.more")}>
                    <Ellipsis aria-hidden />
                  </IconButton>
                }
              >
                {can.publish && (
                  <div className="@2xl:hidden">
                    <MenuItem disabled={clash !== null} onClick={() => setOpen("schedule")}>
                      <CalendarClock aria-hidden />
                      {t("content.later")}
                    </MenuItem>
                  </div>
                )}
                {state && path !== null && hasPreviewRoom && (
                  <MenuItem onClick={() => preview.mutate(openTab())}>
                    <ExternalLink aria-hidden />
                    {t("preview.newTab")}
                  </MenuItem>
                )}
                {state && (
                  <MenuItem onClick={() => setOpen("versions")}>
                    <History aria-hidden />
                    {t("versions.title")}
                  </MenuItem>
                )}
                {state && <Actions id={entry.id} save={() => draft.save({ isForced: true })} />}
                {state && canRepeat && (
                  <MenuItem
                    disabled={clash !== null}
                    onClick={() => {
                      draft
                        .save({ isForced: true })
                        .then((isSaved) => isSaved && setOpen("repeat"))
                        .catch(reportError);
                    }}
                  >
                    <CalendarSync aria-hidden />
                    {repeat}
                  </MenuItem>
                )}
                {isOnline && can.publish && (
                  <MenuItem onClick={() => setOpen("offline")}>
                    <EyeOff aria-hidden />
                    {t("content.takeOffline")}
                  </MenuItem>
                )}
                {state && can.delete && (can.publish || !isOnline) && made === "content" && (
                  <>
                    <MenuSeparator />
                    <MenuItem onClick={() => setOpen("delete")}>
                      <Trash2 aria-hidden />
                      {t("common.delete")}
                    </MenuItem>
                  </>
                )}
              </Menu>
            </div>
          </div>
        </div>
      </header>

      {open === "schedule" && (
        <PublishPanel {...panel} kind="schedule" anchor={buttons} onClose={close} />
      )}
      {open === "repeat" && (
        <RepeatEntry entry={entry} collection={collection} title={title} onClose={close} />
      )}
      {open === "versions" && (
        <Versions
          entry={entry}
          isChanged={isEdited}
          pending={
            steps.isPending && steps.variables.kind === "restore"
              ? steps.variables.number
              : undefined
          }
          onRestore={(number) => onStep({ kind: "restore", number }, close)}
          onClose={close}
        />
      )}
      {open === "offline" && (
        <FormDialog
          title={t("content.offlineTitle")}
          description={t("content.offlineHelp")}
          action={t("content.takeOffline")}
          pending={steps.isPending}
          onClose={close}
          onSubmit={() => onStep({ kind: "unpublish", languages: published }, close)}
        />
      )}
      {open === "delete" && state && (
        <DeleteEntry entry={{ ...entry, revision: state.revision }} title={title} onClose={close} />
      )}
    </>
  );
}

/** Shows the draft in a tab of its own. */
function usePreview(
  draft: EntryHeaderProps["editing"]["draft"],
  entry: EntryHeaderProps["entry"],
  language: string,
) {
  const { t } = useTranslation();
  const explain = useExplain();
  return useMutation({
    mutationFn: async (tab: Window | null) => {
      try {
        // The page itself says why it couldn't be saved.
        if (!(await draft.save({ isForced: true }))) {
          tab?.close();
          return;
        }
        const { url } = await api.call("content.preview", { ...entry, language });
        if (tab) tab.location.href = url;
      } catch (problem) {
        tab?.close();
        throw problem;
      }
    },
    onError: (problem) =>
      toasts.add({
        type: "error",
        title: t("preview.unfinished"),
        description: explain(problem),
      }),
  });
}

/** It has to open while the person's press still counts, and gets its address later. */
function openTab() {
  const tab = window.open("", "_blank");
  if (tab) tab.opener = null;
  return tab;
}
