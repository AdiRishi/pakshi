import {
  type Action,
  ActionMenu,
  CopyText,
  Dialog,
  FormDialog,
  Notice,
  PageTabs,
  TextField,
  TextLink,
  useForm,
} from "@repo/ui";
import { getRouteApi, Link, Outlet } from "@tanstack/react-router";
import { ChevronDown, ExternalLink, KeyRound } from "lucide-react";
import { useAction, useFreshPage } from "pakshi/react";
import { useState } from "react";

import { openOwnerLink } from "../../pages/site";
import { useWords } from "../../words";
import { Outside } from "../anchor";
import { useMe } from "../frame/frame";
import { Page } from "../frame/page";
import { useSitePages } from "../frame/site-pages";
import { words as frameWords } from "../frame/words";
import { State } from "../sites/state";
import { words as listWords } from "../sites/words";
import { orSay } from "../use-do";
import { words } from "./words";

const route = getRouteApi("/_app/sites/$name");
export const useSite = () => route.useLoaderData();

/** What stands above every page of a site: what visitors get, whatever was tried last. */
export function SiteFrame() {
  const site = useSite();
  const {
    name,
    state,
    live,
    address,
    studio,
    canManage,
    canChange,
    working,
    change,
    organization,
  } = site;
  const { hasOrganizations } = useMe();
  const text = useWords(words);
  const { title: allSites } = useWords(listWords);
  // Somebody may deploy from a terminal while this page is open.
  const { isOld } = useFreshPage({ seconds: working === null ? 30 : 1.5 });
  const [link, setLink] = useState<string>();
  const [isAsking, setIsAsking] = useState(false);
  const { run } = useAction(openOwnerLink);
  const isOpen = live !== null && canChange;
  const actions: readonly Action[] = isOpen
    ? [
        {
          label: text.openStudio,
          icon: <ExternalLink aria-hidden />,
          link: <Outside href={studio} />,
        },
        {
          label: text.openSite,
          icon: <ExternalLink aria-hidden />,
          link: <Outside href={address} />,
        },
      ]
    : [];
  const owner: readonly Action[] =
    canManage && live
      ? [
          {
            label: text.becomeOwner,
            icon: <KeyRound aria-hidden />,
            onAction: async () => {
              const { url } = await orSay(run)({ name, email: null });
              window.location.assign(url);
            },
          },
          { label: text.ownerLink, onAction: () => setIsAsking(true) },
        ]
      : [];
  const form = useForm({
    saved: { email: "" },
    required: ["email"],
    save: async ({ email }) => {
      const { url } = await orSay(run)({ name, email });
      setIsAsking(false);
      setLink(url);
    },
  });
  return (
    <Page
      title={name}
      back={{ label: allSites, link: <Link to="/sites" /> }}
      state={<State state={state} />}
      facts={
        <span className="flex flex-wrap gap-x-4">
          <span className="wrap-anywhere">{new URL(address).host}</span>
          {hasOrganizations && (
            <TextLink link={<Link to="/organizations/$id" params={{ id: organization.id }} />}>
              {organization.name}
            </TextLink>
          )}
          {isOld && <output>{text.isOld}</output>}
        </span>
      }
      actions={actions}
      more={[owner]}
      tabs={<PhoneTabs name={name} />}
    >
      {/* On every page, and nowhere a second time. A refusal takes its place as soon as it is known. */}
      <div aria-live="polite" className="empty:absolute">
        {working !== null && (
          <Notice tone="waiting" title={text.running[change ?? "other"]}>
            {working}
          </Notice>
        )}
      </div>
      <Outlet />
      <FormDialog
        form={form}
        title={text.ownerTitle}
        description={text.ownerWhy}
        submit={text.ownerMake}
        isOpen={isAsking}
        onOpenChange={setIsAsking}
        needsPerson={{ kind: "allow", consequence: text.ownerDone }}
      >
        <TextField label={text.ownerEmail} {...form.field("email")} />
      </FormDialog>
      <Dialog
        title={text.ownerDone}
        isOpen={link !== undefined}
        onOpenChange={() => setLink(undefined)}
      >
        <CopyText text={link ?? ""} label={text.copyLink} />
      </Dialog>
    </Page>
  );
}

/** So many pages of a site fit beside each other on a phone. The others are in a menu. */
const mostTabs = 3;

/** The menu of a phone is behind a button, so the pages of the site also stand here. */
function PhoneTabs({ name }: { readonly name: string }) {
  const text = useWords(frameWords);
  const pages = useSitePages(name);
  const others = pages.slice(mostTabs);
  const here = others.find(({ isHere }) => isHere);
  return (
    <div className="flex md:hidden">
      <div className="min-w-0 flex-1">
        <PageTabs label={name} links={pages.slice(0, mostTabs)} />
      </div>
      <div
        className={`mb-4 shrink-0 ${
          here
            ? "text-foreground shadow-[inset_0_-2px_var(--ui-primary)]"
            : "text-muted-foreground shadow-[inset_0_-1px_var(--ui-border)]"
        }`}
      >
        <ActionMenu
          variant="quiet"
          label={here ? `${here.label}, ${text.morePages}` : text.morePages}
          groups={[others.map(({ label, icon, link }) => ({ label, icon, link }))]}
        >
          <span>{here?.label ?? text.morePages}</span>
          <ChevronDown aria-hidden />
        </ActionMenu>
      </div>
    </div>
  );
}
