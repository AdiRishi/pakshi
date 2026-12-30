import { site } from "../site";

interface Moving {
  readonly to: string;
  readonly by: string;
  readonly project: string;
  readonly organization: string;
}

export const emailOffer = ({
  to,
  by,
  project,
  organization,
  url,
}: Moving & { readonly url: string }) =>
  site.system.email.send({
    to,
    subject: `${by} wants to give ${project} to ${organization}`,
    text: `${by} wants to move the website ${project} to ${organization}. The website stays as it is, with its data, its domains and its Studio. After the move, the previous organization loses access.\n\nNothing changes before an owner of ${organization} accepts it here:\n\n${url}`,
  });

export const emailDeclined = ({ to, by, project, organization }: Moving) =>
  site.system.email.send({
    to,
    subject: `${organization} declined ${project}`,
    text: `${by} declined to take over the website ${project} for ${organization}. Nothing about the website has changed, and your organization still looks after it:\n\n${site.url(`/sites/${project}`)}`,
  });

export const emailMoved = ({ to, by, project, organization }: Moving) =>
  site.system.email.send({
    to,
    subject: `${project} now belongs to ${organization}`,
    text: `${by} has moved the website ${project} to ${organization}. The website keeps its address and data. Only ${organization} can open and deploy it on Pakshi now, and its earlier deploy keys have ended. Pakshi has withdrawn the old organization's previews. Their links may still work until the host finishes removing them.\n\n${site.url("/sites")}`,
  });
