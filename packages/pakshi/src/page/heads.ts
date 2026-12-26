import { type RouteHead } from "../react/seo-head.ts";

/** What TanStack Router gives to `head` of a route, as far as this needs it. */
interface Loaded {
  readonly match: { readonly id: string; readonly pathname: string };
  readonly matches: readonly { readonly id: string }[];
}
type OwnHead = Partial<RouteHead> | undefined;
type Head = (loaded: Loaded) => OwnHead | Promise<OwnHead>;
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
type Compare = (path: string, own: Partial<RouteHead>, entry: RouteHead) => void;

/** The path of an address, in the spelling of the router. */
export function pathOf(address: string) {
  const { pathname } = new URL(address, "https://site");
  return decodeURI(pathname).replace(/(?<=.)\/$/u, "");
}

const nameOf = ({ title, name, property }: RouteHead["meta"][number]) =>
  title === undefined ? (name ?? property) : "title";
const linkOf = ({ rel, hrefLang = "" }: RouteHead["links"][number]) => `${rel} ${hrefLang}`;

/** What the page says itself wins, tag by tag. */
function join(own: Partial<RouteHead>, entry: RouteHead) {
  const { meta = [], links = [] } = own;
  const written = new Set([...meta.map(nameOf), ...links.map(linkOf)]);
  return {
    ...own,
    meta: [...entry.meta.filter((one) => !written.has(nameOf(one))), ...meta],
    links: [...entry.links.filter((one) => !written.has(linkOf(one))), ...links],
  };
}

const filled = new WeakSet<Head>();

/**
 * Puts what staff wrote about an entry into the head of the page that has its address. The routes of a
 * layout around that page keep their own.
 */
export function fillHeads(router: Router, find: FindHead, compare?: Compare) {
  const fill = () => {
    for (const { options } of Object.values(router.routesById)) {
      const { head } = options;
      if (head && filled.has(head)) continue;
      options.head = async (loaded) => {
        const own = (await head?.(loaded)) ?? {};
        const { match, matches } = loaded;
        const entry = matches.at(-1)?.id === match.id ? find(pathOf(match.pathname)) : undefined;
        if (!entry) return own;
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
