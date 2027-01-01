import { Empty, FormDialog, Section, TextField, useForm, useFormat } from "@repo/ui";
import { getRouteApi, Link } from "@tanstack/react-router";
import { Globe, UserMinus, UserX } from "lucide-react";
import { useAction } from "pakshi/react";
import { useState } from "react";

import { removeByAddress } from "../../pages/people";
import { useWords } from "../../words";
import { useSiteLink } from "../frame/frame";
import { Page } from "../frame/page";
import { Row, Rows } from "../frame/rows";
import { orRefuseForm } from "../use-do";
import { useOpenPoints } from "./open-points";
import { StudioHandover } from "./studio-handover";
import { PeopleTabs } from "./tabs";
import { words } from "./words";

const route = getRouteApi("/_app/people/removed");

export function RemovedPeople() {
  const text = useWords(words);
  const linkTo = useSiteLink();
  const describeOpen = useOpenPoints();
  const { momentInside } = useFormat();
  const {
    removed: { people, ownerless },
  } = route.useLoaderData();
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
      facts={text.removedFacts}
      actions={[
        {
          label: `${text.removeAddress}…`,
          icon: <UserMinus aria-hidden />,
          onAction: () => setIsRemoving(true),
        },
      ]}
      tabs={<PeopleTabs />}
    >
      {ownerless.length > 0 && (
        <Section title={text.ownerless} description={text.ownerlessWhy}>
          <Rows label={text.ownerless}>
            {ownerless.map((name) => (
              <Row
                key={name}
                icon={<Globe />}
                title={name}
                link={linkTo(name)}
                state={{ tone: "waiting", label: text.waits }}
              />
            ))}
          </Rows>
        </Section>
      )}
      {people.length ? (
        <Section title={text.removed}>
          <Rows label={text.removed}>
            {people.map(({ id, name, email, by, at, open }) => (
              <Row
                key={id}
                icon={<UserX />}
                title={name ?? email}
                link={<Link to="/people/$id" params={{ id }} />}
                detail={
                  <>
                    {name !== null && <p>{email}</p>}
                    <p>{text.removedBy(by, momentInside(at.getTime()))}</p>
                    {open && (
                      <p className="text-foreground">
                        {`${text.stillOpen}: ${describeOpen(open).join(", ")}`}
                      </p>
                    )}
                  </>
                }
                state={
                  open
                    ? { tone: "waiting", label: text.underWay }
                    : { tone: "good", label: text.allDone }
                }
              />
            ))}
          </Rows>
        </Section>
      ) : (
        <Empty title={text.noneRemoved}>{text.noneRemovedWhy}</Empty>
      )}
      <FormDialog
        form={form}
        title={text.removeAddress}
        submit={text.removeAddress}
        done={text.removedAddress}
        isOpen={isRemoving}
        onOpenChange={setIsRemoving}
        needsPerson={{ kind: "delete", consequence: text.removeAddressWhy }}
      >
        <StudioHandover />
        <TextField label={text.address} type="email" {...form.field("email")} />
      </FormDialog>
    </Page>
  );
}
