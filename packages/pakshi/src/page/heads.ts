import { type RouteHead } from "../react/seo-head.ts";

/** What TanStack Router gives to `head` of a route, as far as this needs it. */
interface Match {
  readonly id: string;
  readonly pathname: string;
  /** Another one than "success" if the page isn't there or broke. */
  readonly status: string;
  /** Marks the layout that says so for an address without a route. Its status stays "success". */
  readonly _notFound?: boolean | undefined;
}
interface Loaded {
  readonly match: Match;
  readonly matches: readonly Match[];
}
/** TanStack Router skips a tag that is `undefined`, so a route can write one only at times. */
interface OwnHead {
  readonly meta?: readonly (RouteHead["meta"][number] | undefined)[] | undefined;
  readonly links?: readonly (RouteHead["links"][number] | undefined)[] | undefined;
}
type Written = OwnHead | undefined;
type Head = (loaded: Loaded) => Written | Promise<Written>;
interface Route {
  readonly options: { head?: Head | undefined };
}
interface Router {
  readonly routesById: { readonly [id: string]: Route };
  readonly subscribe: (event: "onBeforeLoad", listener: () => void) => void;
}

/** What an entry says about the page with this path, for whoever finds it. */
type FindHead = (path: string) => RouteHead | undefined;
/** Hears what stands in the page in the end, and what the entry said. */
export type Compare = (path: string, own: OwnHead, entry: RouteHead) => void;

/** The path of an address, in the spelling of the router. */
export function pathOf(address: string) {
  const { pathname } = new URL(address, "https://site");
  return decodeURI(pathname).replace(/(?<=.)\/$/u, "");
}

/** The path of the page around which the layouts stand. One that isn't there or broke has no entry. */
export function pathOfPage(matches: Loaded["matches"]) {
  const page = matches.at(-1);
  return page?.status === "success" && !page._notFound ? pathOf(page.pathname) : undefined;
}

const nameOf = ({ title, name, property }: RouteHead["meta"][number]) =>
  title === undefined ? (name ?? property) : "title";
const linkOf = ({ rel, hrefLang = "" }: RouteHead["links"][number]) => `${rel} ${hrefLang}`;

const isWritten = <Tag>(tag: Tag | undefined): tag is Tag => Boolean(tag);

/** What the page says itself wins, tag by tag. */
function join(own: OwnHead, entry: RouteHead) {
  const meta = (own.meta ?? []).filter(isWritten);
  const links = (own.links ?? []).filter(isWritten);
  const written = new Set([...meta.map(nameOf), ...links.map(linkOf)]);
  return {
    ...own,
    meta: [...entry.meta.filter((one) => !written.has(nameOf(one))), ...meta],
    links: [...entry.links.filter((one) => !written.has(linkOf(one))), ...links],
  };
}

/** TanStack Router shows the links of all routes, and a page has one canonical address. */
const withoutCanonical = (own: OwnHead) => ({
  ...own,
  links: own.links?.filter((link) => link?.rel !== "canonical"),
});

const filled = new WeakSet<Head>();

/**
 * Puts what staff wrote about an entry into the head of the page that has its address. The routes of a
 * layout around that page keep their own, but for the canonical address.
 */
export function fillHeads(router: Router, find: FindHead, compare?: Compare) {
  const fill = () => {
    for (const { options } of Object.values(router.routesById)) {
      const { head } = options;
      if (head && filled.has(head)) continue;
      options.head = async (loaded) => {
        const own = (await head?.(loaded)) ?? {};
        const { match, matches } = loaded;
        const path = pathOfPage(matches);
        const entry = path === undefined ? undefined : find(path);
        if (!entry) return own;
        if (matches.at(-1)?.id !== match.id) return withoutCanonical(own);
        compare?.(match.pathname, own, entry);
        return join(own, entry);
      };
      filled.add(options.head);
    }
  };
  fill();
  // `vite dev` gives a route new options when its file is saved.
  router.subscribe("onBeforeLoad", fill);
}
