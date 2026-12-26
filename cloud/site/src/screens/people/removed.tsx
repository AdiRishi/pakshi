import {
  type Column,
  DataTable,
  FormDialog,
  Mark,
  Notice,
  openView,
  TextField,
  TextLink,
  useForm,
  useFormat,
} from "@repo/ui";
import { getRouteApi, Link } from "@tanstack/react-router";
import { UserMinus } from "lucide-react";
import { useAction } from "pakshi/react";
import { useState } from "react";

import { type openPeople, removeByAddress } from "../../pages/people";
import { useWords } from "../../words";
import { Page } from "../frame/page";
import { orRefuseForm } from "../use-do";
import { useOpenPoints } from "./open-points";
import { PeopleTabs } from "./tabs";
import { words } from "./words";

const route = getRouteApi("/_app/people/removed");
type Removed = Awaited<ReturnType<typeof openPeople>>["removed"]["people"][number];
const everybody = { id: "all", name: "", view: {} };

export function RemovedPeople() {
  const text = useWords(words);
  const describeOpen = useOpenPoints();
  const { momentInside } = useFormat();
  const {
    removed: { people, ownerless },
  } = route.useLoaderData();
  const columns: readonly Column<Removed>[] = [
    {
      name: "when",
      label: text.removedWhen,
      onPhone: "below",
      cell: ({ by, at }) => text.removedBy(by, momentInside(at.getTime())),
    },
    {
      name: "state",
      label: text.state,
      onPhone: "below",
      isText: true,
      cell: ({ open }) =>
        open ? (
          <Mark tone="waiting">{`${text.stillOpen}: ${describeOpen(open).join(". ")}`}</Mark>
        ) : (
          <Mark tone="good">{text.allDone}</Mark>
        ),
    },
  ];
  const [isRemoving, setIsRemoving] = useState(false);
  const { run } = useAction(removeByAddress);
  const form = useForm<{ email: string }>({
    saved: { email: "" },
    required: ["email"],
    save: async ({ email }) => orRefuseForm(run)({ email: email.trim() }),
  });
  return (
    <Page
      title={text.people}
      actions={[
        {
          label: text.removeAddress,
          icon: <UserMinus aria-hidden />,
          onAction: () => setIsRemoving(true),
        },
      ]}
      tabs={<PeopleTabs />}
    >
      {ownerless.length > 0 && (
        <Notice tone="waiting" title={text.ownerless}>
          <p>{text.ownerlessWhy}</p>
          <p className="flex flex-wrap gap-x-3">
            {ownerless.map((name) => (
              <TextLink key={name} link={<Link to="/sites/$name" params={{ name }} />}>
                {name}
              </TextLink>
            ))}
          </p>
        </Notice>
      )}
      <DataTable
        label={text.removed}
        rows={people}
        title={{
          name: "name",
          label: text.name,
          textOf: ({ name, email }) => name ?? email,
          linkTo: ({ id }) => <Link to="/people/$id" params={{ id }} />,
        }}
        columns={columns}
        view={openView(everybody)}
        onView={() => {}}
        views={[everybody]}
        empty={{ title: text.noneRemoved, text: text.noneRemovedWhy }}
      />
      <FormDialog
        form={form}
        title={text.removeAddress}
        submit={text.removeAddress}
        done={text.removed}
        isOpen={isRemoving}
        onOpenChange={setIsRemoving}
        needsPerson={{ kind: "delete", consequence: text.removeAddressWhy }}
      >
        <TextField label={text.address} type="email" {...form.field("email")} />
      </FormDialog>
    </Page>
  );
}
