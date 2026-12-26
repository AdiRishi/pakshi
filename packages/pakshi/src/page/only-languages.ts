import { type AnyRoute, type AnyRouter, notFound } from "@tanstack/react-router";

type Options = AnyRoute["options"];
interface Params {
  readonly [name: string]: string;
}
type BeforeLoad = (page: { readonly params: Params }) => object | undefined;
type Parse = NonNullable<NonNullable<Options["params"]>["parse"]>;
const checked = new WeakSet<BeforeLoad | Parse>();

const beginsWithLanguage = ({ fullPath }: AnyRoute) => /^\/\$language(?:\/|$)/u.test(fullPath);

/**
 * Lets `$language` stand only for a language of the site. Otherwise "/old-story" would be the first
 * page, and nobody would look whether staff lead that address somewhere else.
 */
export function onlyLanguages(router: AnyRouter, languages: readonly string[]) {
  const isTheirs = (params: Params) =>
    languages.some((language) => language === params["language"]);

  function checkPage(options: Options) {
    const own: BeforeLoad | undefined = options.beforeLoad;
    if (own && checked.has(own)) return;
    const beforeLoad: BeforeLoad = (page) => {
      if (!isTheirs(page.params)) throw notFound();
      return own?.(page);
    };
    options.beforeLoad = beforeLoad;
    checked.add(beforeLoad);
  }

  /** A server route without a page, such as a feed. There, `notFound()` would be a fault with 500. */
  function checkServerRoute(options: Options) {
    // oxlint-disable-next-line typescript/no-deprecated -- A site can still write it.
    const own = options.params?.parse ?? options.parseParams;
    if (own && checked.has(own)) return;
    const parse: Parse = (params) => {
      if (!isTheirs(params)) throw new Response("Not found", { status: 404 });
      return own?.(params) ?? params;
    };
    options.params = { ...options.params, parse };
    checked.add(parse);
  }

  const check = () => {
    const routes: readonly AnyRoute[] = Object.values(router.routesById);
    for (const { options } of routes.filter(beginsWithLanguage))
      if ("server" in options && !options.component) checkServerRoute(options);
      else checkPage(options);
  };
  check();
  // `vite dev` gives a route new options when its file is saved.
  router.subscribe("onBeforeLoad", check);
}
