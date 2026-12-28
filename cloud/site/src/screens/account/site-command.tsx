import { Fragment } from "react";

const command = "npx pakshi login --project";

/** A sentence that names the login for one site. The command stays in one piece on a phone. */
export const WithSiteCommand = ({ children }: { readonly children: string }) =>
  children.split(command).map((part, at) => (
    <Fragment key={part}>
      {at > 0 && <code className="whitespace-nowrap">{command}</code>}
      {part}
    </Fragment>
  ));
