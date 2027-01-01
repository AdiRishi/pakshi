import {
  FormDialog,
  LongTextField,
  Notice,
  Section,
  SelectField,
  toast,
  useForm,
  useFormat,
} from "@repo/ui";
import { getRouteApi, Link } from "@tanstack/react-router";
import { ArrowRightLeft, CirclePause, LogOut, Mail, Trash2, UserPlus } from "lucide-react";
import { useAction } from "pakshi/react";
import { useState } from "react";

import { renewSiteKey } from "../../pages/settings";
import { moveToOrganization, startDeletion, takeSiteOffline } from "../../pages/site";
import { useWords } from "../../words";
import { useMe } from "../frame/frame";
import { Row, Rows } from "../frame/rows";
import { words as firstOwnerWords } from "../people/first-owner-words";
import { orRefuseForm, orSay } from "../use-do";
import { EmailLimit } from "./email-limit";
import { useSite } from "./frame";
import { words } from "./settings-words";
import { words as siteWords } from "./words";

const route = getRouteApi("/_app/sites/$name/settings");

export function Settings() {
  const { state, canManage, permissions, canChange, live, deletedBy } = useSite();
  const { otherOrganizations } = route.useLoaderData();
  const text = useWords(words);
  const site = useWords(siteWords);
  if (state === "deleted")
    return <Notice title={site.deletedNow(deletedBy)}>{text.afterItIsBack}</Notice>;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <Section title={text.general}>
        <Rows>
          <Emails />
          {canManage && canChange && otherOrganizations.length > 0 && <Move />}
          {canManage && canChange && live && <FirstOwner />}
          {permissions.includes("site.renewKey") && canChange && live && <SignOutAll />}
        </Rows>
      </Section>
      {canChange &&
        (permissions.includes("site.availability") || permissions.includes("site.delete")) && (
          <Section title={text.ending}>
            <Rows>
              {permissions.includes("site.availability") && <GoOffline />}
              {permissions.includes("site.delete") && <Delete />}
            </Rows>
          </Section>
        )}
    </div>
  );
}

function Emails() {
  const { name, isAdministrator } = useSite();
  const {
    emails: { own, forAll },
  } = route.useLoaderData();
  const text = useWords(words);
  const { number } = useFormat();
  const [isOpen, setIsOpen] = useState(false);
  const most = own ?? forAll;
  return (
    <>
      <Row
        icon={<Mail />}
        title={text.emails}
        detail={text.emailsWhy(number(most), number(2 * most))}
        actions={
          isAdministrator ? [{ label: text.changeEmails, onAction: () => setIsOpen(true) }] : []
        }
      />
      <EmailLimit
        name={name}
        own={own}
        forAll={forAll}
        title={text.emails}
        isOpen={isOpen}
        onOpenChange={setIsOpen}
      />
    </>
  );
}

function FirstOwner() {
  const { name, organization } = useSite();
  const { firstOwner, settingsWhy, recovery } = useWords(firstOwnerWords);
  return (
    <Row
      icon={<UserPlus />}
      title={firstOwner}
      detail={settingsWhy}
      actions={[
        {
          label: recovery,
          link: (
            <Link to="/organizations/$id/recovery/$name" params={{ id: organization.id, name }} />
          ),
        },
      ]}
      link={<Link to="/organizations/$id/studio/$name" params={{ id: organization.id, name }} />}
    />
  );
}

function SignOutAll() {
  const { name } = useSite();
  const text = useWords(words);
  const { run } = useAction(renewSiteKey);
  return (
    <Row
      icon={<LogOut />}
      title={text.signOutAll}
      detail={text.signOutAllWhy}
      actions={[
        {
          label: text.signOutIt,
          onAction: async () => {
            await orSay(run)({ name });
            toast.success(text.signedOut);
          },
          asks: {
            kind: "allow",
            question: text.signOutAllAsk,
            consequence: text.signOutAllWhy,
            confirm: text.signOutAll,
          },
        },
      ]}
    />
  );
}

function Move() {
  const { name, organization: from } = useSite();
  const { hasOrganizations } = useMe();
  const { otherOrganizations: organizations } = route.useLoaderData();
  const text = useWords(words);
  const { run } = useAction(moveToOrganization);
  const [isOpen, setIsOpen] = useState(false);
  const form = useForm<{ organization: string | null }>({
    saved: { organization: null },
    required: ["organization"],
    save: async ({ organization }) => {
      const { hasMoved, organization: to } = await orSay(run)({
        name,
        organization: organization ?? "",
      });
      toast.success(hasMoved ? text.moved(to) : text.movesLater(to));
      setIsOpen(false);
    },
  });
  const chosen = organizations.find(({ name }) => name === form.values.organization);
  const needsAccepting = chosen !== undefined && !chosen.isLed;
  return (
    <>
      <Row
        icon={<ArrowRightLeft />}
        title={text.move}
        detail={hasOrganizations ? text.moveShort(from.name) : undefined}
        actions={[{ label: text.moveChoose, onAction: () => setIsOpen(true) }]}
      />
      <FormDialog
        form={form}
        title={text.move}
        submit={needsAccepting ? text.offerIt(chosen.name) : text.moveIt}
        isOpen={isOpen}
        onOpenChange={setIsOpen}
        needsPerson={{
          kind: "allow",
          consequence: needsAccepting ? text.offerWhy(chosen.name) : text.moveNow,
        }}
      >
        <SelectField
          label={text.moveTo}
          choices={organizations.map(({ name }) => ({ value: name, label: name }))}
          {...form.field("organization")}
        />
      </FormDialog>
    </>
  );
}

/** Before its first release, there is nothing to take offline. Then this only stops deployments. */
function GoOffline() {
  const { name, live } = useSite();
  const text = useWords(words);
  const say = live ? text.offline : text.pause;
  const { run } = useAction(takeSiteOffline);
  const [isOpen, setIsOpen] = useState(false);
  const form = useForm({
    saved: { why: "" },
    save: async ({ why }) => orRefuseForm(run)({ name, why: why.trim() || null }),
  });
  return (
    <>
      <Row
        icon={<CirclePause />}
        title={say.title}
        detail={say.why}
        actions={[{ label: say.start, onAction: () => setIsOpen(true) }]}
      />
      <FormDialog
        form={form}
        title={say.title}
        submit={say.doIt}
        done={say.done}
        isOpen={isOpen}
        onOpenChange={setIsOpen}
        needsPerson={{ kind: "delete", consequence: say.why }}
      >
        <LongTextField label={text.stopReason} rows={3} {...form.field("why")} />
      </FormDialog>
    </>
  );
}

function Delete() {
  const { name } = useSite();
  const text = useWords(words);
  const { run } = useAction(startDeletion);
  return (
    <Row
      icon={<Trash2 />}
      title={text.delete}
      detail={text.deleteWhy}
      actions={[
        {
          label: text.deleteIt,
          onAction: async () => {
            await orSay(run)({ name });
          },
          asks: {
            kind: "delete",
            question: text.deleteAsk(name),
            consequence: text.deleteWhy,
            confirm: text.delete,
          },
        },
      ]}
    />
  );
}
