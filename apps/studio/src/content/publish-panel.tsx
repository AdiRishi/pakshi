import { Popover } from "@base-ui/react/popover";
import { useState, type ComponentProps } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "../components/button.tsx";
import { Checkbox } from "../components/checkbox.tsx";
import { controlClass, Field } from "../components/field.tsx";
import { popupClass } from "../components/menu.tsx";
import { useZoneNote } from "../fields/edit.tsx";
import { addDays, dayOf, fromLocalInput, toLocalInput } from "../format/clock.ts";
import { formatMoment } from "../format/dates.ts";
import { useNow } from "../format/now.ts";
import { useLanguageName } from "../i18n/index.ts";
import { useClock, useSite } from "../shell/site.ts";
import type { EntryState } from "./draft.ts";
import type { Step } from "./use-publish.ts";

interface PublishPanelProps {
  kind: "publish" | "schedule";
  trigger: ComponentProps<typeof Popover.Trigger>["render"];
  state: EntryState | null;
  /** The language that somebody is writing in. */
  language: string;
  pending: boolean;
  onStep: (step: Step, onDone: () => void) => void;
}

/** Asks what the button can't know: which languages, and when. */
export function PublishPanel(props: PublishPanelProps) {
  const [open, setOpen] = useState(false);
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger render={props.trigger} />
      <Popover.Portal>
        <Popover.Positioner
          align="end"
          sideOffset={6}
          collisionPadding={12}
          className="z-50 outline-none"
        >
          <Popover.Popup className={`${popupClass} w-84 max-w-(--available-width) p-5`}>
            <Questions {...props} onClose={() => setOpen(false)} />
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

function Questions({
  kind,
  state,
  language,
  pending,
  onStep,
  onClose,
}: PublishPanelProps & { onClose: () => void }) {
  const { t } = useTranslation();
  const { languages: all } = useSite();
  const clock = useClock();
  const now = useNow();
  const nameOf = useLanguageName();
  const [languages, setLanguages] = useState<readonly string[]>(() =>
    state?.scheduled && kind === "schedule"
      ? state.scheduled.languages
      : all.filter(
          (one) =>
            one === language || state?.published.some((published) => published.language === one),
        ),
  );
  const [when, setWhen] = useState(() =>
    state?.scheduled
      ? toLocalInput(state.scheduled.at, clock)
      : `${addDays(dayOf(now, clock.timeZone), 1)}T09:00`,
  );
  const [tried, setTried] = useState(false);
  const at = fromLocalInput(when, clock);
  const note = useZoneNote(at);
  const isPast = at === undefined || at <= now;

  return (
    <form
      noValidate
      className="grid gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        event.stopPropagation();
        setTried(true);
        if (pending || !languages.length) return;
        if (kind === "publish") onStep({ kind, languages }, onClose);
        else if (!isPast) onStep({ kind, languages, at }, onClose);
      }}
    >
      <Popover.Title className="text-lg font-semibold">
        {t(kind === "publish" ? "content.publishTitle" : "content.scheduleTitle")}
      </Popover.Title>
      {kind === "schedule" && (
        <Field
          label={t("content.when")}
          help={note}
          error={tried && isPast ? t("content.whenPast") : undefined}
        >
          {(control) => (
            <input
              {...control}
              type="datetime-local"
              value={when}
              onChange={({ target }) => setWhen(target.value)}
              className={controlClass}
            />
          )}
        </Field>
      )}
      {all.length > 1 && (
        <fieldset className="grid gap-2.5">
          <legend className="mb-2 font-medium">{t("content.languages")}</legend>
          {all.map((one) => (
            <Checkbox
              key={one}
              label={nameOf(one)}
              checked={languages.includes(one)}
              invalid={tried && !languages.length}
              onChange={(isOn) =>
                setLanguages(
                  all.filter((other) => (other === one ? isOn : languages.includes(other))),
                )
              }
            />
          ))}
        </fieldset>
      )}
      <Button type="submit" variant="primary" pending={pending}>
        {kind === "publish"
          ? t("content.publish")
          : at === undefined
            ? t("content.schedule")
            : t("content.scheduleFor", { when: formatMoment(at, clock) })}
      </Button>
    </form>
  );
}
