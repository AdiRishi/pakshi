import { refuseProjectName } from "@repo/cloud-contract/project-name";
import { placeNames } from "@repo/definition/hosting";
import { Form, SelectField, TextField, useForm } from "@repo/ui";
import { getRouteApi, Link, Navigate, useNavigate } from "@tanstack/react-router";
import { useAction } from "pakshi/react";

import { createSite } from "../../pages/sites";
import { useWords } from "../../words";
import { Page } from "../frame/page";
import { refusedForm } from "../use-do";
import { places, words } from "./words";

const route = getRouteApi("/_app/sites/new");

export function NewSite() {
  const text = useWords(words);
  const placeText = useWords(places);
  const { sitesDomain, place, teams } = route.useLoaderData();
  const { run } = useAction(createSite);
  const navigate = useNavigate();
  const form = useForm({
    saved: { name: "", visitors: place, team: teams.length === 1 ? (teams[0]?.id ?? null) : null },
    required: ["name", "visitors", "team"],
    save: async ({ name, visitors, team }) => {
      // `required` has asked for both.
      if (visitors === null || team === null) return undefined;
      const made = await run({ name: name.trim(), visitors, team });
      if (!made.ok) return refusedForm(made);
      // The form still counts as one with changes.
      await navigate({ to: "/sites/$name", params: made.value, ignoreBlocker: true });
      return undefined;
    },
  });
  if (!teams.length) return <Navigate to="/sites" replace />;
  const typed = form.values.name.trim().toLowerCase();
  return (
    <Page
      title={text.new}
      back={{ label: text.title, link: <Link to="/sites" /> }}
      saving={{ isNew: true, submit: text.make, done: text.made }}
    >
      <div className="grid max-w-md gap-5">
        <p className="text-muted-foreground">{text.newWhy}</p>
        <Form form={form}>
          <TextField
            label={text.name}
            hint={
              typed && refuseProjectName(typed) === null
                ? text.nameIs(`${typed}.${sitesDomain}`)
                : text.nameHint(sitesDomain)
            }
            {...form.field("name")}
          />
          <SelectField
            label={text.place}
            hint={text.placeHint}
            choices={placeNames.map((value) => ({ value, label: placeText[value] }))}
            {...form.field("visitors")}
          />
          {teams.length > 1 && (
            <SelectField
              label={text.team}
              choices={teams.map(({ id, name }) => ({ value: id, label: name }))}
              {...form.field("team")}
            />
          )}
        </Form>
      </div>
    </Page>
  );
}
