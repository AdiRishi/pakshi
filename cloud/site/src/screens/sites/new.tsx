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
  const { sitesDomain, place, organizations } = route.useLoaderData();
  const { run } = useAction(createSite);
  const navigate = useNavigate();
  const form = useForm({
    saved: {
      name: "",
      visitors: place,
      organization: organizations.length === 1 ? (organizations[0]?.id ?? null) : null,
    },
    required: ["name", "visitors", "organization"],
    save: async ({ name, visitors, organization }) => {
      // `required` has asked for both.
      if (visitors === null || organization === null) return undefined;
      const made = await run({ name: name.trim(), visitors, organization });
      if (!made.ok) return refusedForm(made);
      // The form still counts as one with changes.
      await navigate({
        to: "/organizations/$id",
        params: { id: organization },
        ignoreBlocker: true,
      });
      return undefined;
    },
  });
  if (!organizations.length) return <Navigate to="/sites" replace />;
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
          {organizations.length > 1 && (
            <SelectField
              label={text.organization}
              choices={organizations.map(({ id, name }) => ({ value: id, label: name }))}
              {...form.field("organization")}
            />
          )}
        </Form>
      </div>
    </Page>
  );
}
