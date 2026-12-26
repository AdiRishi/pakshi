// The Worker in which Vitest runs a site's tests. `pakshi/testing` gives it the site.
import { WorkflowEntrypoint } from "cloudflare:workers";

const testSite = () => globalThis[Symbol.for("pakshi/testing")].site;

export default { fetch: (request, _, { props }) => testSite().fetch(request, props) };

export class Workflows extends WorkflowEntrypoint {
  run(event, step) {
    return testSite().runWorkflow(event, step);
  }
}
