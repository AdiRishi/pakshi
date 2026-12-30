import { type Action, ActionMenu, Notice, PageTabs, type Place, TextLink } from "@repo/ui";
import { getRouteApi, Link, Outlet } from "@tanstack/react-router";
import { ChevronDown, ExternalLink } from "lucide-react";
import { useFreshPage } from "pakshi/react";

import { useWords } from "../../words";
import { Outside } from "../anchor";
import { useMe } from "../frame/frame";
import { NotHere, Page } from "../frame/page";
import { useSitePages } from "../frame/site-pages";
import { words as frameWords } from "../frame/words";
import { State } from "../sites/state";
import { words as listWords } from "../sites/words";
import { words } from "./words";

const route = getRouteApi("/_app/sites/$name");
export const useSite = () => route.useLoaderData();

/** What stands above every page of a site: what visitors get, whatever was tried last. */
export function SiteFrame() {
  const site = useSite();
  const { name, state, live, address, studio, canChange, working, change, organization } = site;
  const { hasOrganizations } = useMe();
  const text = useWords(words);
  const { title: allSites } = useWords(listWords);
  // Somebody may deploy from a terminal while this page is open.
  const { isOld } = useFreshPage({ seconds: working === null ? 30 : 1.5 });
  const pages = useSitePages(site);
  if (!pages.some(({ isHere }) => isHere)) return <NotHere />;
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
      tabs={<PhoneTabs name={name} pages={pages} />}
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
    </Page>
  );
}

/** So many pages of a site fit beside each other on a phone. The others are in a menu. */
const mostTabs = 3;

/** The menu of a phone is behind a button, so the pages of the site also stand here. */
function PhoneTabs({ name, pages }: { readonly name: string; readonly pages: readonly Place[] }) {
  const text = useWords(frameWords);
  const others = pages.slice(mostTabs);
  const here = others.find(({ isHere }) => isHere);
  return (
    <div className="flex md:hidden">
      <div className="min-w-0 flex-1">
        <PageTabs label={name} links={pages.slice(0, mostTabs)} />
      </div>
      {others.length > 0 && (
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
      )}
    </div>
  );
}
