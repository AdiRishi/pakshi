import { site } from "../site";

interface Stopped {
  readonly to: string;
  readonly by: string;
  readonly project: string;
  readonly why: string;
}

const reasonFor = (why: string) => why && `\n\nThe reason: ${why}`;

export const emailOffline = ({ to, by, project, why }: Stopped) =>
  site.system.email.send({
    to,
    subject: `${project} is offline`,
    text: `${by} has taken the website ${project} offline, so visitors find nothing there. Its data and its Studio are as they were.${reasonFor(why)}\n\nAn owner of the organization can put it online again here:\n\n${site.url(`/sites/${project}`)}`,
  });

export const emailPaused = ({ to, by, project, why }: Stopped) =>
  site.system.email.send({
    to,
    subject: `Deployments of ${project} are paused`,
    text: `${by} has paused deployments of the website ${project}. Nothing of it was online yet, and until somebody allows them again, nobody can preview or deploy it.${reasonFor(why)}\n\nAn owner of the organization can allow them here:\n\n${site.url(`/sites/${project}`)}`,
  });
