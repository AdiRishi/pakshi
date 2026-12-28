import { ActionMenu, CommandPalette, CopyText, type Place, Shell } from "@repo/ui";
import { getRouteApi, Link, useLocation, useNavigate } from "@tanstack/react-router";
import {
  Activity,
  ChevronsUpDown,
  Globe,
  LogOut,
  Plus,
  Server,
  UserRound,
  Users,
} from "lucide-react";
import { type ReactNode, useEffect, useRef } from "react";

import { readSites } from "../../pages/sites";
import { useWords } from "../../words";
import { Anchor } from "../anchor";
import { words } from "./words";

const app = getRouteApi("/_app");

/** What every page knows about whoever looks. */
export const useMe = () => app.useLoaderData();

export function LoginCommand({ label }: { readonly label: string }) {
  const { address } = useMe();
  return <CopyText text={`PAKSHI_CLOUD=${address} npx pakshi login`} label={label} />;
}

export function Frame({ children }: { readonly children: ReactNode }) {
  const { organization, isAdministrator, hasTeams, teams, waiting, offers } = useMe();
  const text = useWords(words);
  useFocusOnNewPage();
  const sites: Place = {
    label: text.sites,
    link: <Link to="/sites" />,
    icon: <Globe aria-hidden />,
    useCount: () => waiting + offers,
  };
  const own: readonly Place[] =
    isAdministrator || !teams.length
      ? []
      : [
          {
            label: hasTeams ? text.teams : text.people,
            link: hasTeams ? (
              <Link to="/teams" />
            ) : (
              <Link to="/teams/$id" params={{ id: teams[0]?.id ?? "" }} />
            ),
            icon: <Users aria-hidden />,
          },
        ];
  const looksAfterAll: readonly Place[] = isAdministrator
    ? [
        { label: text.people, link: <Link to="/people" />, icon: <Users aria-hidden /> },
        {
          label: text.installation,
          link: <Link to="/installation" />,
          icon: <Server aria-hidden />,
        },
        { label: text.activity, link: <Link to="/activity" />, icon: <Activity aria-hidden /> },
      ]
    : [];
  const places = [sites, ...own, ...looksAfterAll];
  return (
    <Shell
      brand={text.of(organization)}
      home={<Link to="/sites" />}
      search={<Search places={places} />}
      menu={[{ places }]}
      account={<Account />}
    >
      {children}
    </Shell>
  );
}

function Search({ places }: { readonly places: readonly Place[] }) {
  const text = useWords(words);
  const navigate = useNavigate();
  const { teams } = useMe();
  const to = ["/sites", "/people", "/installation", "/activity"] as const;
  const labels = {
    "/sites": text.sites,
    "/people": text.people,
    "/installation": text.installation,
    "/activity": text.activity,
  };
  return (
    <CommandPalette
      groups={[
        {
          label: text.goTo,
          items: [
            ...to
              .filter((path) => places.some(({ label }) => label === labels[path]))
              .map((path) => ({
                id: path,
                label: labels[path],
                onAction: () => navigate({ to: path }),
              })),
            { id: "account", label: text.account, onAction: () => navigate({ to: "/account" }) },
            ...(teams.some(({ isLead }) => isLead)
              ? [
                  {
                    id: "new",
                    label: text.newSite,
                    icon: <Plus aria-hidden />,
                    onAction: () => navigate({ to: "/sites/new" }),
                  },
                ]
              : []),
          ],
        },
      ]}
      search={async (typed) => {
        const search = typed.trim();
        if (search.length < 2) return [];
        const { items } = await readSites({
          isWaiting: false,
          search,
          team: null,
          state: null,
          cursor: null,
        });
        return [
          {
            label: text.sites,
            items: items.slice(0, 10).map(({ name, team }) => ({
              id: name,
              label: name,
              hint: team,
              onAction: () => navigate({ to: "/sites/$name", params: { name } }),
            })),
          },
        ];
      }}
    />
  );
}

function Account() {
  const { name, email } = useMe();
  const text = useWords(words);
  return (
    <div className="[&>button]:h-auto [&>button]:w-full [&>button]:px-2 [&>button]:py-1.5">
      <ActionMenu
        variant="quiet"
        label={`${name ?? ""} ${email}, ${text.account}`}
        groups={[
          [{ label: text.account, icon: <UserRound aria-hidden />, link: <Link to="/account" /> }],
          [
            {
              label: text.signOut,
              icon: <LogOut aria-hidden />,
              link: <Anchor href="/pakshi/sign-out" />,
            },
          ],
        ]}
      >
        <span className="min-w-0 flex-1 text-start">
          <span className="block truncate font-semibold">{name ?? email}</span>{" "}
          {name !== null && (
            <span className="text-muted-foreground block truncate font-normal">{email}</span>
          )}
        </span>
        <ChevronsUpDown aria-hidden />
      </ActionMenu>
    </div>
  );
}

/** A screen reader goes on where the new page starts, and not on the link that opened it. */
function useFocusOnNewPage() {
  const { pathname } = useLocation();
  const last = useRef(pathname);
  useEffect(() => {
    if (last.current === pathname) return;
    last.current = pathname;
    document.querySelector("main")?.focus({ preventScroll: true });
  }, [pathname]);
}
