import {
  ActionMenu,
  CommandPalette,
  CopyText,
  Initial,
  type MenuPart,
  type PaletteItem,
  type Place,
  Shell,
} from "@repo/ui";
import { getRouteApi, Link, useLocation, useMatch, useNavigate } from "@tanstack/react-router";
import {
  Activity,
  ArrowLeft,
  ChevronsUpDown,
  Globe,
  LogOut,
  Plus,
  Server,
  UserRound,
  Users,
  UsersRound,
} from "lucide-react";
import { type ReactNode, useEffect, useRef } from "react";

import { findAnything } from "../../pages/sites";
import { useWords } from "../../words";
import { Anchor } from "../anchor";
import { useSitePages } from "./site-pages";
import { words } from "./words";

const app = getRouteApi("/_app");

/** What every page knows about whoever looks. */
export const useMe = () => app.useLoaderData();

export function LoginCommand({ label }: { readonly label: string }) {
  const { address } = useMe();
  return <CopyText text={`PAKSHI_CLOUD=${address} npx pakshi login`} label={label} />;
}

export function Frame({ children }: { readonly children: ReactNode }) {
  const { organization } = useMe();
  const text = useWords(words);
  useFocusOnNewPage();
  const places = usePlaces();
  const inside = useSitePlaces();
  return (
    <Shell
      brand={text.of(organization)}
      home={<Link to="/sites" />}
      search={<Search places={places} />}
      menu={inside ?? [{ places }]}
      account={<Account />}
    >
      {children}
    </Shell>
  );
}

/** Where somebody can go from everywhere. */
function usePlaces(): readonly (Place & { readonly to: string })[] {
  const { isAdministrator, hasTeams, teams, waiting, offers } = useMe();
  const text = useWords(words);
  const { pathname } = useLocation();
  const [only] = teams;
  const isTeam = pathname.startsWith("/teams") || pathname === "/people/teams";
  const place = (to: string, one: Omit<Place, "isHere">, isHere = pathname.startsWith(to)) => ({
    to,
    isHere,
    ...one,
  });
  return [
    place("/sites", {
      label: text.sites,
      link: <Link to="/sites" />,
      icon: <Globe aria-hidden />,
      useCount: () => waiting + offers,
    }),
    ...(isAdministrator
      ? [
          place(
            "/people",
            { label: text.people, link: <Link to="/people" />, icon: <Users aria-hidden /> },
            pathname.startsWith("/people") && !isTeam,
          ),
        ]
      : []),
    ...(isAdministrator || hasTeams
      ? [
          place(
            "/teams",
            { label: text.teams, link: <Link to="/teams" />, icon: <UsersRound aria-hidden /> },
            isTeam,
          ),
        ]
      : only
        ? [
            place(
              `/teams/${only.id}`,
              {
                label: text.people,
                link: <Link to="/teams/$id" params={{ id: only.id }} />,
                icon: <Users aria-hidden />,
              },
              isTeam,
            ),
          ]
        : []),
    ...(isAdministrator
      ? [
          place("/activity", {
            label: text.activity,
            link: <Link to="/activity" />,
            icon: <Activity aria-hidden />,
          }),
          place("/installation", {
            label: text.installation,
            link: <Link to="/installation" />,
            icon: <Server aria-hidden />,
          }),
        ]
      : []),
  ];
}

/** Inside a site, the menu has its pages, and first the way back to all of them. */
function useSitePlaces(): readonly MenuPart[] | null {
  const text = useWords(words);
  const match = useMatch({ from: "/_app/sites/$name", shouldThrow: false });
  const pages = useSitePages(match?.params.name ?? "");
  // Somebody can type the name of a site that isn't theirs.
  if (!match?.loaderData) return null;
  return [
    {
      places: [
        {
          label: text.allSites,
          link: <Link to="/sites" activeOptions={{ exact: true }} />,
          icon: <ArrowLeft aria-hidden className="rtl:-scale-x-100" />,
        },
      ],
    },
    { title: match.params.name, places: pages },
  ];
}

function Search({ places }: { readonly places: ReturnType<typeof usePlaces> }) {
  const text = useWords(words);
  const navigate = useNavigate();
  const { teams, hasTeams } = useMe();
  const inTeams = (typed: string): readonly PaletteItem[] =>
    teams
      .filter(({ name }) => hasTeams && name.toLowerCase().includes(typed.toLowerCase()))
      .slice(0, 5)
      .map(({ id, name }) => ({
        id: `team ${id}`,
        label: name,
        onAction: () => navigate({ to: "/teams/$id", params: { id } }),
      }));
  return (
    <CommandPalette
      groups={[
        {
          label: text.goTo,
          items: [
            ...places.map(({ to, label, icon }) => ({
              id: to,
              label,
              icon,
              onAction: () => navigate({ to }),
            })),
            {
              id: "account",
              label: text.account,
              icon: <UserRound aria-hidden />,
              onAction: () => navigate({ to: "/account" }),
            },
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
        const { sites, people } = await findAnything({ search });
        return [
          {
            label: text.sites,
            items: sites.map(({ name, team }) => ({
              id: `site ${name}`,
              label: name,
              hint: team,
              onAction: () => navigate({ to: "/sites/$name", params: { name } }),
            })),
          },
          { label: text.teams, items: inTeams(search) },
          {
            label: text.people,
            items: people.map(({ id, name, email }) => ({
              id: `person ${id}`,
              label: name ?? email,
              ...(name !== null && { hint: email }),
              onAction: () => navigate({ to: "/people/$id", params: { id } }),
            })),
          },
        ].filter(({ items }) => items.length > 0);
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
        <Initial of={name ?? email} />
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
