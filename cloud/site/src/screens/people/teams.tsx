import { Empty, FormDialog, LinkList, TextField, useForm } from "@repo/ui";
import { getRouteApi, Link } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { useAction } from "pakshi/react";
import { useState } from "react";

import { newTeam } from "../../pages/people";
import { useWords } from "../../words";
import { useMe } from "../frame/frame";
import { Page } from "../frame/page";
import { orRefuseForm } from "../use-do";
import { words } from "./words";

const route = getRouteApi("/_app/teams/");

/** The teams that somebody is in. An administrator has all of them here, and makes new ones. */
export function Teams() {
  const text = useWords(words);
  const teams = route.useLoaderData();
  const { isAdministrator } = useMe();
  const [isMaking, setIsMaking] = useState(false);
  const { run } = useAction(newTeam);
  const form = useForm({
    saved: { name: "" },
    required: ["name"],
    save: async ({ name }) => orRefuseForm(run)({ name: name.trim() }),
  });
  return (
    <Page
      title={text.teams}
      facts={text.teamsWhy}
      {...(isAdministrator && {
        mainAction: {
          label: text.newTeam,
          icon: <Plus aria-hidden />,
          onAction: () => setIsMaking(true),
        },
      })}
    >
      {teams.length ? (
        <LinkList
          label={text.teams}
          rows={teams.map(({ id, name, role, people, sites, otherLeads }) => ({
            id,
            label: name,
            link: <Link to="/teams/$id" params={{ id }} />,
            detail:
              role === "lead"
                ? text.youLead(otherLeads)
                : `${role === "developer" ? `${text.youDevelop} ` : ""}${
                    otherLeads.length ? text.ledBy(otherLeads) : text.noLead
                  }`,
            end: `${text.members(people)}, ${text.sites(sites)}`,
          }))}
        />
      ) : isAdministrator ? (
        <Empty title={text.firstTeam}>{text.firstTeamWhy}</Empty>
      ) : (
        <Empty title={text.inNoTeam}>{text.inNoTeamWhy}</Empty>
      )}
      <FormDialog
        form={form}
        title={text.newTeam}
        description={text.newTeamWhy}
        submit={text.teamMade}
        isOpen={isMaking}
        onOpenChange={setIsMaking}
      >
        <TextField label={text.teamName} maxLength={60} {...form.field("name")} />
      </FormDialog>
    </Page>
  );
}
