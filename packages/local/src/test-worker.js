// The Worker in which Vitest runs a site's tests. `pakshi/testing` gives it the site.
const testSite = () => globalThis[Symbol.for("pakshi/testing")].site;

export default { fetch: (request) => testSite().fetch(request) };
