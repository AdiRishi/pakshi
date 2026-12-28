import { site } from "../site";

interface Moving {
  readonly to: string;
  readonly by: string;
  readonly project: string;
  readonly team: string;
}

export const emailOffer = ({ to, by, project, team, url }: Moving & { readonly url: string }) =>
  site.system.email.send({
    to,
    subject: `${by} wants to give ${project} to ${team}`,
    text: `${by} wants to move the website ${project} to your team, ${team}. The website stays as it is, with its data, its domains and its Studio. Your team then looks after it, and the other one can't open or deploy it any more.\n\nNothing changes before a lead of ${team} accepts it here:\n\n${url}`,
  });

export const emailDeclined = ({ to, by, project, team }: Moving) =>
  site.system.email.send({
    to,
    subject: `${team} declined ${project}`,
    text: `${by} declined to take over the website ${project} for the team ${team}. Nothing about the website has changed, and your team still looks after it:\n\n${site.url(`/sites/${project}`)}`,
  });

export const emailMoved = ({ to, by, project, team }: Moving) =>
  site.system.email.send({
    to,
    subject: `${project} is in the team ${team} now`,
    text: `${by} has moved the website ${project} to the team ${team}. The website goes on as it was. Only ${team} can open and deploy it on Pakshi now, and its earlier deploy keys have ended. Pakshi has withdrawn the old team's previews. Their links may still work until the host finishes removing them.\n\n${site.url("/sites")}`,
  });
