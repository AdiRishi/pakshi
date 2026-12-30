import { Empty, FormDialog, LinkList, TextField, useForm } from "@repo/ui";
import { getRouteApi, Link } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { useAction } from "pakshi/react";
import { useState } from "react";

import { newOrganization } from "../../pages/people";
import { useWords } from "../../words";
import { useMe } from "../frame/frame";
import { Page } from "../frame/page";
import { orRefuseForm } from "../use-do";
import { words } from "./words";

const route = getRouteApi("/_app/organizations/");

/** The organizations that somebody is in. An administrator has all of them here, and makes new ones. */
export function Organizations() {
  const text = useWords(words);
  const organizations = route.useLoaderData();
  const { isAdministrator } = useMe();
  const [isMaking, setIsMaking] = useState(false);
  const { run } = useAction(newOrganization);
  const form = useForm({
    saved: { name: "" },
    required: ["name"],
    save: async ({ name }) => orRefuseForm(run)({ name: name.trim() }),
  });
  return (
    <Page
      title={text.organizations}
      facts={text.organizationsWhy}
      {...(isAdministrator && {
        mainAction: {
          label: text.newOrganization,
          icon: <Plus aria-hidden />,
          onAction: () => setIsMaking(true),
        },
      })}
    >
      {organizations.length ? (
        <LinkList
          label={text.organizations}
          rows={organizations.map(({ id, name, role, people, sites, otherOwners }) => ({
            id,
            label: name,
            link: <Link to="/organizations/$id" params={{ id }} />,
            detail:
              role === "owner"
                ? text.youOwn(otherOwners)
                : `${role === "member" ? `${text.youAreMember} ` : ""}${
                    otherOwners.length ? text.ownedBy(otherOwners) : text.noOwner
                  }`,
            end: `${text.members(people)}, ${text.sites(sites)}`,
          }))}
        />
      ) : isAdministrator ? (
        <Empty title={text.firstOrganization}>{text.firstOrganizationWhy}</Empty>
      ) : (
        <Empty title={text.inNoOrganization}>{text.inNoOrganizationWhy}</Empty>
      )}
      <FormDialog
        form={form}
        title={text.newOrganization}
        description={text.newOrganizationWhy}
        submit={text.organizationMade}
        isOpen={isMaking}
        onOpenChange={setIsMaking}
      >
        <TextField label={text.organizationName} maxLength={60} {...form.field("name")} />
      </FormDialog>
    </Page>
  );
}
