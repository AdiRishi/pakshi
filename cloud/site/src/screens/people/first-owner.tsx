import { Button, FormDialog, Notice, Section, TextField, useForm, useFormat } from "@repo/ui";
import { getRouteApi, Link } from "@tanstack/react-router";
import { ExternalLink } from "lucide-react";
import { useAction } from "pakshi/react";
import { useState } from "react";

import { nominateStudioOwner } from "../../pages/site";
import { useWords } from "../../words";
import { Outside } from "../anchor";
import { useMe } from "../frame/frame";
import { Page } from "../frame/page";
import { refusedForm } from "../use-do";
import { words as setupWords } from "./first-owner-words";
import { words } from "./words";

const route = getRouteApi("/_app/organizations/$id_/studio/$name");

type Answer = Extract<
  Awaited<ReturnType<typeof nominateStudioOwner>>,
  { readonly ok: true }
>["value"];
/** `unknown` if the last request may have changed the invitation without saying so. */
type Known = (Answer & { readonly email: string }) | { readonly status: "unknown" };

/** Without the key, the invitation of one site would stay on the page of the next. */
export const FirstOwner = () => {
  const { name } = route.useParams();
  return <Setup key={name} />;
};

function Setup() {
  const { id } = route.useParams();
  const current = route.useLoaderData();
  // Whoever decided about this site didn't decide about what it became since.
  const [target, setTarget] = useState(current);
  const [known, setKnown] = useState<Known | null>(null);
  const { organizations } = useMe();
  const people = useWords(words);
  const text = useWords(setupWords);
  const { name, projectId, ownership, studio } = target;
  const { run } = useAction(nominateStudioOwner);
  const [isOpen, setIsOpen] = useState(false);
  const [replace, setReplace] = useState<string | null>(null);
  const ask = (invitation: string | null) => {
    setReplace(invitation);
    setIsOpen(true);
  };
  const form = useForm({
    saved: { email: "" },
    required: ["email"],
    save: async (typed) => {
      const email = typed.email.trim();
      const answer = await run({ name, projectId, ownership, email, replace });
      if (answer.ok) setKnown({ ...answer.value, email });
      else {
        const isLost = answer.code === "failed";
        if (isLost || (replace !== null && !Object.keys(answer.fields).length))
          setKnown({ status: "unknown" });
        if (!isLost) return refusedForm(answer);
      }
      setIsOpen(false);
      return undefined;
    },
  });
  const hasChanged = current.projectId !== projectId || current.ownership !== ownership;
  const canInvite = !hasChanged && (known === null || known.status === "unknown");
  return (
    <Page
      title={text.title(name)}
      back={{
        label: organizations.find((one) => one.id === id)?.name ?? people.organization,
        link: <Link to="/organizations/$id" params={{ id }} />,
      }}
      actions={[
        {
          label: text.openStudio,
          icon: <ExternalLink aria-hidden />,
          link: <Outside href={studio} />,
        },
      ]}
    >
      <div className="grid max-w-2xl grid-cols-[minmax(0,1fr)] gap-4">
        <div aria-live="polite" className="empty:absolute">
          {hasChanged ? (
            <Notice
              tone="waiting"
              title={text.changed}
              actions={[
                {
                  label: text.startAgain,
                  onAction: () => {
                    setTarget(current);
                    setKnown(null);
                  },
                },
              ]}
            >
              {text.changedWhy}
            </Notice>
          ) : (
            known && <Invitation known={known} onReplace={ask} />
          )}
        </div>
        {!hasChanged && known === null && (
          <Notice title={text.maybeDone}>{text.maybeDoneWhy}</Notice>
        )}
        {canInvite && (
          <Section title={text.invite} description={text.inviteWhy}>
            <ul className="grid list-disc gap-1.5 ps-4">
              {text.points.map((point) => (
                <li key={point}>{point}</li>
              ))}
            </ul>
            <div>
              <Button label={`${text.invite}…`} variant="solid" onAction={() => ask(null)} />
            </div>
          </Section>
        )}
      </div>
      <FormDialog
        form={form}
        title={replace === null ? text.invite : text.replace}
        description={replace === null ? undefined : text.replaceWhy}
        submit={replace === null ? text.send : text.replace}
        isOpen={isOpen}
        onOpenChange={setIsOpen}
        needsPerson={{ kind: "allow", consequence: text.consequence(name) }}
      >
        <TextField
          label={text.address}
          hint={text.addressWhy}
          type="email"
          {...form.field("email")}
        />
      </FormDialog>
    </Page>
  );
}

interface InvitationProps {
  readonly known: Known;
  readonly onReplace: (id: string) => void;
}

/** What Studio answered, which is all that this console ever learns about its first owner. */
export function Invitation({ known, onReplace }: InvitationProps) {
  const text = useWords(setupWords);
  const { momentInside } = useFormat();
  if (known.status === "unknown")
    return (
      <Notice tone="waiting" title={text.unknown}>
        {text.unknownWhy}
      </Notice>
    );
  if (known.status === "initialized")
    return <Notice title={text.initialized}>{text.initializedWhy}</Notice>;
  const { status, id, email, expiresAt } = known;
  const when = momentInside(expiresAt);
  return (
    <Notice
      tone={status === "queued" ? "good" : "waiting"}
      title={status === "queued" ? text.queued(email) : text.pending}
      actions={[{ label: `${text.replace}…`, onAction: () => onReplace(id) }]}
    >
      <span className="wrap-anywhere">
        {status === "queued" ? text.queuedWhy(when) : text.pendingWhy(email, when)}
      </span>
    </Notice>
  );
}
