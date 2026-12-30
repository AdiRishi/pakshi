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

/** An administrator looks after every site, and opens only those that they have a grant for. */
export function useSiteLink() {
  const { readable } = useMe();
  return (name: string, to: "/sites/$name" | "/sites/$name/settings" = "/sites/$name") =>
    readable.includes(name) ? <Link to={to} params={{ name }} /> : undefined;
}

export function LoginCommand({ label }: { readonly label: string }) {
  const { address } = useMe();
  return <CopyText text={`PAKSHI_CLOUD=${address} npx pakshi login`} label={label} />;
}

export function Frame({ children }: { readonly children: ReactNode }) {
  const { consoleName } = useMe();
  const text = useWords(words);
  useFocusOnNewPage();
  const places = usePlaces();
  const inside = useSitePlaces();
  return (
    <Shell
      brand={text.of(consoleName)}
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
  const { isAdministrator, hasOrganizations, organizations, waiting, offers } = useMe();
  const text = useWords(words);
  const { pathname } = useLocation();
  const [only] = organizations;
  const place = (to: string, one: Omit<Place, "isHere">) => ({
    to,
    isHere: pathname.startsWith(to),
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
          place("/people", {
            label: text.people,
            link: <Link to="/people" />,
            icon: <Users aria-hidden />,
          }),
        ]
      : []),
    ...(isAdministrator || hasOrganizations
      ? [
          place("/organizations", {
            label: text.organizations,
            link: <Link to="/organizations" />,
            icon: <UsersRound aria-hidden />,
          }),
        ]
      : only
        ? [
            place(`/organizations/${only.id}`, {
              label: text.people,
              link: <Link to="/organizations/$id" params={{ id: only.id }} />,
              icon: <Users aria-hidden />,
            }),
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
  const pages = useSitePages(match?.loaderData);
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
  const { organizations, hasOrganizations, canCreateSite } = useMe();
  const inOrganizations = (typed: string): readonly PaletteItem[] =>
    organizations
      .filter(({ name }) => hasOrganizations && name.toLowerCase().includes(typed.toLowerCase()))
      .slice(0, 5)
      .map(({ id, name }) => ({
        id: `organization ${id}`,
        label: name,
        onAction: () => navigate({ to: "/organizations/$id", params: { id } }),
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
            ...(canCreateSite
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
            items: sites.map(({ name, organization }) => ({
              id: `site ${name}`,
              label: name,
              hint: organization,
              onAction: () => navigate({ to: "/sites/$name", params: { name } }),
            })),
          },
          { label: text.organizations, items: inOrganizations(search) },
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
