import {
  type Action,
  CopyText,
  Dialog,
  FormDialog,
  PageTabs,
  TextField,
  useForm,
  useFormat,
} from "@repo/ui";
import { getRouteApi, Link, Outlet, useRouter } from "@tanstack/react-router";
import { ExternalLink, KeyRound } from "lucide-react";
import { useAction } from "pakshi/react";
import { useEffect, useState } from "react";

import { openOwnerLink } from "../../pages/site";
import { useWords } from "../../words";
import { Outside } from "../anchor";
import { useMe } from "../frame/frame";
import { Page } from "../frame/page";
import { State } from "../sites/state";
import { words as listWords } from "../sites/words";
import { orSay } from "../use-do";
import { words } from "./words";

const route = getRouteApi("/_app/sites/$name");
export const useSite = () => route.useLoaderData();

/** Somebody may deploy from a terminal while this page is open. */
function useFreshSite(isWorking: boolean) {
  const router = useRouter();
  useEffect(() => {
    const look = () => {
      if (document.visibilityState === "visible") router.invalidate().catch(() => {});
    };
    const timer = setInterval(look, isWorking ? 1500 : 30_000);
    // A terminal beside the browser doesn't hide the page, so coming back is only a focus.
    window.addEventListener("focus", look);
    document.addEventListener("visibilitychange", look);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", look);
      document.removeEventListener("visibilitychange", look);
    };
  }, [router, isWorking]);
}

/** What stands above every part of a site. */
export function SiteFrame() {
  const site = useSite();
  const { name, state, live, isSpreading, address, studio, isLead, working, team } = site;
  const { hasTeams } = useMe();
  const text = useWords(words);
  const { title: allSites } = useWords(listWords);
  const { momentInside } = useFormat();
  useFreshSite(working !== null);
  const [link, setLink] = useState<string>();
  const [isAsking, setIsAsking] = useState(false);
  const { run } = useAction(openOwnerLink);
  const isOpen = live !== null && state !== "offline" && state !== "deleted";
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
          {isOpen && (
            <span>{text.onlineSince(live.release, momentInside(live.since.getTime()))}</span>
          )}
          {isOpen && isSpreading && <span>{text.spreading}</span>}
          {hasTeams && <span>{team.name}</span>}
        </span>
      }
      actions={actions}
      more={[owner]}
      tabs={
        <PageTabs
          label={name}
          links={[
            {
              label: text.overview,
              link: <Link to="/sites/$name" params={{ name }} activeOptions={{ exact: true }} />,
            },
            { label: text.releases, link: <Link to="/sites/$name/releases" params={{ name }} /> },
            { label: text.settings, link: <Link to="/sites/$name/settings" params={{ name }} /> },
          ]}
        />
      }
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
