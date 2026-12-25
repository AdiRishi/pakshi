import { palettesFor, type Palette } from "@repo/pages/palette";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { api, ask, type Answer } from "../api.ts";
import { Button, buttonClass } from "../components/button.tsx";
import { controlClass, Field } from "../components/field.tsx";
import { Alert, Loading, LoadFailed } from "../components/states.tsx";
import { toasts } from "../components/toasts.tsx";
import { useExplain } from "../errors.ts";
import { Page, Section } from "../layout/page.tsx";
import { useMe } from "../shell/me.ts";
import { useSite } from "../shell/site.ts";

const coloursQuery = ask("site.read_colours", {});
type Colours = Answer<"site.read_colours">;

export function SettingsPage() {
  const { t } = useTranslation();
  const colours = useQuery(coloursQuery);
  return (
    <Page title={t("settings.title")} width="text">
      <Section title={t("settings.colours")} help={t("settings.coloursHelp")}>
        {colours.data && <ChooseColours saved={colours.data} />}
        {colours.isPending && <Loading rows={2} />}
        {colours.isLoadingError && (
          <LoadFailed error={colours.error} retry={() => colours.refetch()} />
        )}
      </Section>
      <Section
        title={t("settings.emails")}
        help={t("settings.emailsHelp")}
        actions={
          <Link to="/me" className={buttonClass()}>
            {t("settings.yourOwn")}
          </Link>
        }
      >
        <WhoGetsEmails />
      </Section>
    </Page>
  );
}

function ChooseColours({ saved }: { saved: Colours }) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const explain = useExplain();
  const [colours, setColours] = useState(saved);
  const save = useMutation({
    mutationFn: () => api.call("site.save_colours", colours),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: coloursQuery.queryKey });
      toasts.add({ title: t("common.saved") });
    },
  });
  const isChanged = colours.accent !== saved.accent || colours.background !== saved.background;
  const { light } = palettesFor(colours);
  return (
    <div className="grid gap-8 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <form
        noValidate
        className="grid content-start gap-5"
        onSubmit={(event) => {
          event.preventDefault();
          if (!save.isPending) save.mutate();
        }}
      >
        {save.error && <Alert>{explain(save.error)}</Alert>}
        <ColourField
          label={t("settings.accent")}
          value={colours.accent}
          fallback={light.accent}
          onChange={(accent) => setColours({ ...colours, accent })}
        />
        <ColourField
          label={t("settings.background")}
          value={colours.background}
          fallback={light.background}
          onChange={(background) => setColours({ ...colours, background })}
        />
        <div>
          <Button type="submit" variant="primary" pending={save.isPending} disabled={!isChanged}>
            {t("common.save")}
          </Button>
        </div>
      </form>
      <Example palette={light} />
    </div>
  );
}

interface ColourFieldProps {
  label: string;
  value: string | null;
  /** What Pakshi takes if nobody has chosen. */
  fallback: string;
  onChange: (colour: string | null) => void;
}

const isColour = (text: string) => /^#[\da-f]{6}$/iu.test(text);

function ColourField({ label, value, fallback, onChange }: ColourFieldProps) {
  const { t } = useTranslation();
  const [typed, setTyped] = useState<string>();
  const isWrong = typed !== undefined && typed !== "" && !isColour(typed);
  const choose = (colour: string) => {
    setTyped(colour);
    if (colour === "") onChange(null);
    else if (isColour(colour)) onChange(colour);
  };
  return (
    <Field label={label} error={isWrong ? t("settings.colourWrong") : undefined}>
      {(control) => (
        <div className="flex items-center gap-2">
          <input
            type="color"
            aria-label={t("settings.pick", { what: label })}
            value={value ?? fallback}
            onChange={({ target }) => choose(target.value)}
            className="ring-control h-11 w-14 shrink-0 cursor-pointer rounded-lg bg-transparent p-1 ring-1 ring-inset lg:h-9"
          />
          <input
            {...control}
            value={typed ?? value ?? ""}
            placeholder={t("settings.automatic")}
            autoCapitalize="none"
            spellCheck={false}
            onChange={({ target }) => choose(target.value.trim())}
            className={controlClass}
          />
        </div>
      )}
    </Field>
  );
}

/** A small picture of a page that Pakshi adds, in these colours. */
function Example({ palette }: { palette: Palette }) {
  const { t } = useTranslation();
  const { name } = useSite();
  return (
    <figure
      aria-label={t("settings.example")}
      style={{ background: palette.background, color: palette.text }}
      className="ring-line rounded-xl p-6 ring-1"
    >
      <p className="text-sm" style={{ color: palette.muted }}>
        {name}
      </p>
      <p className="mt-3 text-xl font-semibold">{t("settings.exampleTitle")}</p>
      <p className="mt-4 text-sm font-medium">{t("signIn.email")}</p>
      <p
        className="mt-1 h-9 rounded-md border"
        style={{ borderColor: palette.edge, background: palette.background }}
      />
      <p
        className="mt-4 inline-block rounded-md px-4 py-2 font-medium"
        style={{ background: palette.accent, color: palette.onAccent }}
      >
        {t("settings.exampleButton")}
      </p>
    </figure>
  );
}

function WhoGetsEmails() {
  const { t } = useTranslation();
  const me = useMe();
  const team = useQuery(ask("staff.list", {}));
  if (team.isPending) return <Loading rows={2} />;
  if (!team.data) return null;
  const people = team.data.members.filter(({ getsEmails }) => getsEmails);
  if (!people.length) return <p>{t("settings.nobody")}</p>;
  return (
    <ul className="divide-line border-line divide-y border-y">
      {people.map(({ id, name, email }) => (
        <li key={id} className="flex flex-wrap justify-between gap-x-4 py-3">
          <span className="font-medium">
            {name} {id === me.id && <span className="text-muted font-normal">{t("team.you")}</span>}
          </span>
          <span className="text-muted">{email}</span>
        </li>
      ))}
    </ul>
  );
}
