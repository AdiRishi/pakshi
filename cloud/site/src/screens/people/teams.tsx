import { FormDialog, LinkList, TextField, useForm } from "@repo/ui";
import { getRouteApi, Link } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { useAction } from "pakshi/react";
import { useState } from "react";

import { newTeam } from "../../pages/people";
import { useWords } from "../../words";
import { useMe } from "../frame/frame";
import { Page } from "../frame/page";
import { orRefuseForm } from "../use-do";
import { PeopleTabs } from "./tabs";
import { words } from "./words";

const route = getRouteApi("/_app/people/teams");

const TeamList = ({
  teams,
}: {
  readonly teams: readonly {
    readonly id: string;
    readonly name: string;
    readonly about?: string;
  }[];
}) => (
  <LinkList
    label={useWords(words).teams}
    rows={teams.map(({ id, name, about }) => ({
      id,
      label: name,
      link: <Link to="/teams/$id" params={{ id }} />,
      ...(about !== undefined && { detail: about }),
    }))}
  />
);

/** All teams, for an administrator. */
export function AllTeams() {
  const text = useWords(words);
  const teams = route.useLoaderData();
  const [isMaking, setIsMaking] = useState(false);
  const { run } = useAction(newTeam);
  const form = useForm({
    saved: { name: "" },
    required: ["name"],
    save: async ({ name }) => orRefuseForm(run)({ name: name.trim() }),
  });
  return (
    <Page
      title={text.people}
      facts={text.teamsWhy}
      tabs={<PeopleTabs />}
      mainAction={{
        label: text.newTeam,
        icon: <Plus aria-hidden />,
        onAction: () => setIsMaking(true),
      }}
    >
      <TeamList
        teams={teams.map(({ id, name, people, sites }) => ({
          id,
          name,
          about: `${text.members(people)}, ${text.sites(sites)}`,
        }))}
      />
      <FormDialog
        form={form}
        title={text.newTeam}
        submit={text.teamMade}
        isOpen={isMaking}
        onOpenChange={setIsMaking}
      >
        <TextField label={text.teamName} maxLength={60} {...form.field("name")} />
      </FormDialog>
    </Page>
  );
}

/** Those that somebody is in. */
export function OwnTeams() {
  const text = useWords(words);
  const { teams } = useMe();
  return (
    <Page title={text.teams}>
      <TeamList teams={teams} />
    </Page>
  );
}
