import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "../components/button.tsx";
import { Dialog, DialogActions } from "../components/dialog.tsx";
import { Segments } from "../components/segments.tsx";
import { ValueChange } from "./changes.tsx";
import { fieldLabel } from "./entries.ts";
import type { EntryEditor } from "./use-entry-editor.ts";

type Side = "mine" | "theirs";

export function ConflictDialog({ editor, locale }: { editor: EntryEditor; locale: string }) {
  if (!editor.conflict) return null;
  return (
    <Resolve
      key={editor.conflict.latest.version}
      editor={editor}
      conflict={editor.conflict}
      locale={locale}
    />
  );
}

interface ResolveProps {
  editor: EntryEditor;
  conflict: NonNullable<EntryEditor["conflict"]>;
  locale: string;
}

function Resolve({ editor, conflict, locale }: ResolveProps) {
  const { t } = useTranslation();
  const { differences, theirs } = conflict;
  const [sides, setSides] = useState<ReadonlyMap<string, Side>>(
    () =>
      new Map(
        differences.map(({ name, changedBy }) => [name, changedBy === "them" ? "theirs" : "mine"]),
      ),
  );

  function merge() {
    const keepMine = new Set(
      [...sides].filter(([, side]) => side === "mine").map(([name]) => name),
    );
    editor.perform({ kind: "merge", keepMine }).catch(() => {
      // The editor reports failures itself and keeps this dialog open.
    });
  }

  return (
    <Dialog
      open
      modal="alert"
      size="large"
      onClose={() => {}}
      title={t("content.conflict.title")}
      description={t("content.conflict.help")}
    >
      <ul className="divide-line mt-4 max-h-[50dvh] divide-y overflow-y-auto overscroll-contain">
        {differences.map(({ name, changedBy }) => {
          const original = editor.original[name];
          const mine = editor.inputs[name];
          const other = theirs[name];
          if (!original || !mine || !other) return null;
          const label = fieldLabel(name, mine.field);
          return (
            <li key={name} className="grid gap-3 py-4">
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                <div>
                  <p className="font-medium">{label}</p>
                  <p className="text-muted">{t(`content.conflict.${changedBy}`)}</p>
                </div>
                <div className="w-52">
                  <Segments
                    label={t("content.conflict.choose", { field: label })}
                    value={sides.get(name) ?? "mine"}
                    onChange={(side) => setSides(new Map(sides).set(name, side))}
                    options={[
                      { value: "mine", label: t("content.conflict.mine") },
                      { value: "theirs", label: t("content.conflict.theirs") },
                    ]}
                  />
                </div>
              </div>
              <dl className="grid gap-x-4 gap-y-1.5 sm:grid-cols-[5rem_minmax(0,1fr)]">
                {changedBy !== "them" && (
                  <>
                    <dt className="text-muted">{t("content.conflict.mine")}</dt>
                    <dd>
                      <ValueChange from={original} to={mine} locale={locale} />
                    </dd>
                  </>
                )}
                {changedBy !== "me" && (
                  <>
                    <dt className="text-muted">{t("content.conflict.theirs")}</dt>
                    <dd>
                      <ValueChange from={original} to={other} locale={locale} />
                    </dd>
                  </>
                )}
              </dl>
            </li>
          );
        })}
      </ul>
      <DialogActions>
        <Button onClick={editor.takeTheirs}>{t("content.conflict.discard")}</Button>
        <Button variant="primary" pending={editor.doing === "merge"} onClick={merge}>
          {t("content.conflict.save")}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
