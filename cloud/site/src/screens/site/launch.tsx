import { CopyText, Disclosure, Section } from "@repo/ui";
import { Link } from "@tanstack/react-router";
import { Bot, Eye, KeyRound, Rocket } from "lucide-react";
import { useState } from "react";

import { useWords } from "../../words";
import { LoginCommand, useMe } from "../frame/frame";
import { Row, Rows } from "../frame/rows";
import { useSite } from "./frame";
import { words } from "./words";

/** The way to a first release. Each step says from the records of the site whether it is done. */
export function Launch() {
  const { name, canManage, previews, refused, change } = useSite();
  const { address } = useMe();
  const text = useWords(words);
  const [isByHand, setIsByHand] = useState(false);
  const hasBuild = previews.length > 0 || refused !== null || change === "launch";
  const done = { tone: "good", label: text.done } as const;
  const next = { tone: "waiting", label: text.nextStep } as const;
  return (
    <Section title={text.launch} description={text.launchWhy}>
      <Rows label={text.launch}>
        <Row
          icon={<Bot />}
          title={text.agent}
          detail={hasBuild ? text.agentDone : text.agentWhy}
          state={hasBuild ? done : next}
        >
          {!hasBuild && (
            <div className="grid grid-cols-[minmax(0,1fr)] gap-3 md:ps-11">
              <CopyText
                text={`npx pakshi login --project ${address}/sites/${name}`}
                label={text.copyCommand}
              />
              <p className="text-muted-foreground">{text.agentAccess}</p>
              <Disclosure
                title={text.start}
                summary={text.startSummary}
                isOpen={isByHand}
                onOpenChange={setIsByHand}
              >
                <ol className="grid grid-cols-[minmax(0,1fr)] gap-4 pt-2">
                  <li className="grid grid-cols-[minmax(0,1fr)] gap-1.5">
                    <p>{text.startLogin}</p>
                    <LoginCommand label={text.copyCommand} />
                  </li>
                  <li className="grid grid-cols-[minmax(0,1fr)] gap-1.5">
                    <p>{text.startDeploy(name)}</p>
                    <CopyText text="npx pakshi deploy" label={text.copyCommand} />
                  </li>
                </ol>
              </Disclosure>
            </div>
          )}
        </Row>
        <Row
          icon={<Eye />}
          title={text.reviewStep}
          detail={text.reviewStepWhy}
          state={previews.length ? next : undefined}
          actions={
            previews.length
              ? [
                  {
                    label: text.toReview,
                    link: <Link to="/sites/$name/previews" params={{ name }} />,
                  },
                ]
              : []
          }
        />
        <Row icon={<Rocket />} title={text.publishStep} detail={text.publishStepWhy} />
        <Row
          icon={<KeyRound />}
          title={text.ownerStep}
          detail={canManage ? text.startOwner : text.ownerLater}
        />
      </Rows>
    </Section>
  );
}
