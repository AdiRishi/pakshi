import {
  Button,
  CopyText,
  Disclosure,
  Empty,
  Loaded,
  Loading,
  Mark,
  Notice,
  Page,
  PageTabs,
  Section,
  SidePanel,
  SortableList,
  toast,
} from "@repo/ui";
import { useState } from "react";

import { wait } from "../data/server.ts";
import { PageLink } from "../link.tsx";

const remove = {
  kind: "delete",
  question: "Delete the page “Visit us”?",
  consequence: "Visitors who follow a link to it see that it's gone.",
  confirm: "Delete it",
} as const;

const notAnswered = new Error("The server didn't answer.");

export function StatesPage() {
  const [isOpen, setIsOpen] = useState(false);
  const [isUnfolded, setIsUnfolded] = useState(false);
  const [questions, setQuestions] = useState([
    "When do you open?",
    "Do you ship to Mauritius?",
    "How do I wash it?",
    "Can I send it back?",
  ]);
  return (
    <Page
      title="States"
      tabs={
        <PageTabs
          label="Parts of this page"
          links={[
            { label: "All of them", link: <PageLink to="/states" isOpen /> },
            { label: "Fields", link: <PageLink to="/fields" /> },
          ]}
        />
      }
    >
      <div className="grid max-w-3xl gap-10">
        <Section title="Buttons">
          <div className="flex flex-wrap gap-2">
            <Button variant="solid" label="Publish" onAction={() => wait(1500)} />
            <Button label="Preview" onAction={() => void toast.success("Here it is")} />
            <Button variant="quiet" label="Skip" onAction={() => {}} />
            <Button label="Not now" isDisabled onAction={() => {}} />
            <Button label="Delete…" onAction={() => wait(800)} asks={remove} />
            <Button
              label="Fails"
              onAction={async () => {
                await wait(300);
                throw new Error("The connection was lost. Try it again.");
              }}
            />
            <Button
              label="Fails after a question"
              onAction={async () => {
                await wait(300);
                throw new Error("Somebody is working on this page.");
              }}
              asks={remove}
            />
            <Button label="Side panel" onAction={() => setIsOpen(true)} />
          </div>
        </Section>
        <Section title="Marks">
          <div className="flex flex-wrap gap-5">
            <Mark>Draft</Mark>
            <Mark tone="waiting">Waits for you</Mark>
            <Mark tone="good">Paid</Mark>
            <Mark tone="bad">Failed</Mark>
          </div>
        </Section>
        <Section title="Notices">
          <Notice title="A new version is here">It takes a minute to install.</Notice>
          <Notice tone="good">Your domain works.</Notice>
          <Notice tone="waiting" title="Stripe needs your address">
            Payments stop on 12 January without it.
          </Notice>
          <Notice
            tone="bad"
            title="The last backup failed"
            actions={[{ label: "Try again", onAction: () => wait(900) }]}
          >
            There was no room left.
          </Notice>
        </Section>
        <Section title="In an order">
          <SortableList
            label="Questions"
            items={questions}
            valueOf={(question) => question}
            labelOf={(question) => question}
            onOrder={setQuestions}
          >
            {(question) => question}
          </SortableList>
        </Section>
        <Section title="A part that opens">
          <Disclosure
            title="Quote"
            summary="My father knew the vat by its smell."
            isOpen={isUnfolded}
            onOpenChange={setIsUnfolded}
          >
            <p className="ps-6">
              My father knew the vat by its smell. I need a thermometer, but don't tell him.
            </p>
          </Disclosure>
        </Section>
        <Section title="A command">
          <CopyText text="npx pakshi deploy --to production" label="Copy the command" />
        </Section>
        <Section title="Nothing there">
          <Empty title="No vouchers yet" action={{ label: "Add a voucher", onAction: () => {} }}>
            A voucher takes something off an order, for everybody who has its code.
          </Empty>
        </Section>
        <Section title="Loading and failed">
          <Loading lines={3} />
          <Loaded
            from={{
              data: undefined,
              error: notAnswered,
              refetch: async () => {
                await wait(800);
                return { error: notAnswered };
              },
            }}
          >
            {() => null}
          </Loaded>
        </Section>
      </div>
      <SidePanel
        isOpen={isOpen}
        onOpenChange={setIsOpen}
        title="Version of yesterday"
        description="Saved by Meera at 17:40."
      >
        <p>We print on Tuesdays and Thursdays.</p>
      </SidePanel>
    </Page>
  );
}
