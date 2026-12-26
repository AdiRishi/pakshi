import { site } from "../site";

export const emailOffline = ({
  to,
  by,
  project,
  why,
}: {
  readonly to: string;
  readonly by: string;
  readonly project: string;
  readonly why: string;
}) =>
  site.system.email.send({
    to,
    subject: `${project} is offline`,
    text: `${by} has taken the website ${project} offline, so visitors find nothing there. Its data and its Studio are as they were.${why && `\n\nThe reason: ${why}`}\n\nA lead of the team can put it online again here:\n\n${site.url(`/sites/${project}`)}`,
  });
