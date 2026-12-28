import {
  type Action,
  CopyText,
  Dialog,
  FormDialog,
  PageTabs,
  TextField,
  TextLink,
  useForm,
} from "@repo/ui";
import { getRouteApi, Link, Outlet, useLocation } from "@tanstack/react-router";
import { ExternalLink, KeyRound } from "lucide-react";
import { useAction, useFreshPage } from "pakshi/react";
import { useEffect, useRef, useState } from "react";

import { openOwnerLink } from "../../pages/site";
import { useWords } from "../../words";
import { Outside } from "../anchor";
import { useMe } from "../frame/frame";
import { Page } from "../frame/page";
import { useSitePages } from "../frame/site-pages";
import { State } from "../sites/state";
import { words as listWords } from "../sites/words";
import { orSay } from "../use-do";
import { words } from "./words";

const route = getRouteApi("/_app/sites/$name");
export const useSite = () => route.useLoaderData();

/** What stands above every page of a site: what visitors get, whatever was tried last. */
export function SiteFrame() {
  const site = useSite();
  const { name, state, live, address, studio, isLead, canChange, working, team } = site;
  const { hasTeams } = useMe();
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
    isLead && live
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
          {hasTeams && (
            <TextLink link={<Link to="/teams/$id" params={{ id: team.id }} />}>
              {team.name}
            </TextLink>
          )}
          {isOld && <output>{text.isOld}</output>}
        </span>
      }
      actions={actions}
      more={[owner]}
      tabs={<PhoneTabs name={name} />}
    >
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

/** The menu of a phone is behind a button, so the pages of the site also stand here. */
function PhoneTabs({ name }: { readonly name: string }) {
  const { pathname } = useLocation();
  const tabs = useRef<HTMLDivElement>(null);
  useEffect(() => {
    tabs.current
      ?.querySelector("[aria-current=page]")
      ?.scrollIntoView({ inline: "center", block: "nearest" });
  }, [pathname]);
  return (
    <div ref={tabs} className="md:hidden">
      <PageTabs label={name} links={useSitePages(name)} />
    </div>
  );
}
