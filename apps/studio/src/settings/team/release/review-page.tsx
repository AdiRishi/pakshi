import { labelOf } from "@repo/definition";
import { StaffRefusal } from "@repo/staff-client";
import {
  Button,
  Disclosure,
  Empty,
  Facts,
  Failed,
  Loading,
  Mark,
  Notice,
  Page,
  Section,
  toast,
  useFormat,
} from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { getRouteApi, Link } from "@tanstack/react-router";
import { useState } from "react";

import { api, ask } from "../../../api.ts";
import { useWords } from "../../../i18n/words.ts";
import { SecondStep } from "../../../money/second-step.tsx";
import { useHasSecondStep, useMe } from "../../../shell/me.ts";
import { NotFound } from "../../../shell/not-found.tsx";
import { useSite } from "../../../shell/site.ts";
import { rolesQuery } from "../data.ts";
import { words as teamWords } from "../words.ts";
import { AccessTable } from "./access-table.tsx";
import { actionsIn, compareAccess, outcomeOf, type Review } from "./compare.ts";
import { ReleaseDialog } from "./number-dialog.tsx";
import { words } from "./words.ts";

export function ReleaseReview() {
  const { release } = getRouteApi("/studio/settings/team/releases/$release").useParams();
  const number = /^[1-9]\d*$/u.test(release) ? Number(release) : NaN;
  const { isLooking } = useMe();
  if (!Number.isSafeInteger(number)) return <NotFound />;
  return isLooking ? <OwnOnly release={number} /> : <ReviewOf key={number} release={number} />;
}

function useBackToTeam() {
  const { team } = useWords(teamWords);
  return { label: team, link: <Link to="/settings/team" /> };
}

function OwnOnly({ release }: { release: number }) {
  const text = useWords(words);
  return (
    <Page title={text.title(release)} back={useBackToTeam()}>
      <Empty title={text.ownOnly}>{text.ownOnlyWhy}</Empty>
    </Page>
  );
}

function ReviewOf({ release }: { release: number }) {
  const text = useWords(words);
  const { momentInside } = useFormat();
  const back = useBackToTeam();
  const [isChoosing, setIsChoosing] = useState(false);
  const [stale, setStale] = useState<string>();
  // An approval names what the owner has read, so nothing may change on the page meanwhile.
  const query = useQuery({
    ...ask("staff.scope_review", { release }),
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const { error } = query;
  const review = error ? undefined : query.data;
  const people = useAffected(review);
  const readAgain = async () => {
    await query.refetch();
  };
  const approve = async (revision: string) => {
    setStale(undefined);
    try {
      await api.call("staff.approve_scope", { release, revision });
      toast.success(text.done(release));
    } catch (refused) {
      const isStale =
        refused instanceof StaffRefusal && ["condition", "not_found"].includes(refused.code);
      if (!isStale) throw refused;
      setStale(refused.message);
    }
    await readAgain();
  };

  return (
    <Page
      title={text.title(release)}
      back={back}
      {...(review && {
        state: <State review={review} />,
        facts: text.facts(momentInside(review.preparedAt), review.live),
        aside: (
          <Approval
            review={review}
            people={people}
            stale={stale}
            onApprove={() => approve(review.revision)}
            onCheckAgain={async () => {
              setStale(undefined);
              await readAgain();
            }}
          />
        ),
      })}
      actions={[{ label: text.another, onAction: () => setIsChoosing(true) }]}
    >
      {error ? (
        <>
          <Failed error={error} onRetry={readAgain} />
          <p className="text-muted-foreground max-w-prose">{text.failedNext}</p>
        </>
      ) : review ? (
        <>
          <Missing review={review} />
          <Changes review={review} />
          {people.length > 0 && <People review={review} people={people} />}
        </>
      ) : (
        <Loading lines={8} />
      )}
      {isChoosing && <ReleaseDialog onClose={() => setIsChoosing(false)} />}
    </Page>
  );
}

function State({ review: { reviewRequired, approved } }: { review: Review }) {
  const text = useWords(words);
  if (!reviewRequired) return <Mark>{text.notNeeded}</Mark>;
  return approved ? (
    <Mark tone="good">{text.approved}</Mark>
  ) : (
    <Mark tone="waiting">{text.waiting}</Mark>
  );
}

/** What to call a collection. The live site doesn't know one that the release brings. */
function useCollectionName() {
  const { collections } = useSite();
  return (name: string) => labelOf(name, collections.find((one) => one.name === name) ?? {});
}

const severity = { access: 2, rights: 1, nothing: 0 };

/** Everything that changes for each person, those who lose something first. */
function useAffected(review: Review | undefined) {
  const { collections } = useSite();
  const { you } = useWords(teamWords);
  const me = useMe();
  if (!review) return [];
  return review.people
    .map(({ id, name, collections: listed }) => {
      const changed = listed.map((one) => {
        const live = collections.find((known) => known.name === one.collection)?.actions ?? [];
        const actions = actionsIn(
          review,
          one.collection,
          live.map((action) => action.name),
        );
        return {
          collection: one.collection,
          actionName: (action: string) =>
            labelOf(action, live.find((known) => known.name === action) ?? {}),
          differences: compareAccess(one, actions),
        };
      });
      return {
        id,
        name: id === me.id ? you(name) : name,
        collections: changed,
        outcome: outcomeOf(changed.flatMap(({ differences }) => differences)),
      };
    })
    .toSorted(
      (one, other) =>
        severity[other.outcome.loses ?? "nothing"] - severity[one.outcome.loses ?? "nothing"] ||
        one.name.localeCompare(other.name),
    );
}
type Affected = ReturnType<typeof useAffected>[number];

interface ApprovalProps {
  review: Review;
  people: readonly Affected[];
  /** Why the last approval was refused, beside the button that they pressed. */
  stale: string | undefined;
  onApprove: () => Promise<void>;
  onCheckAgain: () => Promise<void>;
}

function Approval({ review, people, stale, onApprove, onCheckAgain }: ApprovalProps) {
  const text = useWords(words);
  const hasSecondStep = useHasSecondStep();
  const [isConnecting, setIsConnecting] = useState(false);
  const { release, changes, reviewRequired, approved } = review;
  const losing = people.filter(({ outcome }) => outcome.loses === "access");
  const moving = changes.reduce((sum, { moved }) => sum + moved, 0);
  const impact = [
    text.affected(people.length),
    losing.length > 0 && text.losing(text.names(losing.map(({ name }) => name))),
    moving > 0 && text.moving(moving),
  ]
    .filter(Boolean)
    .join(" ");
  const approve = { label: text.approve, variant: "solid" } as const;

  return (
    <div className="lg:sticky lg:top-4">
      <Section title={text.approval}>
        {stale !== undefined && (
          <Notice tone="bad" title={text.stale}>
            {stale} {text.staleNext}
          </Notice>
        )}
        {!reviewRequired ? (
          <>
            <p>{impact}</p>
            <p>{text.notNeededNext}</p>
          </>
        ) : approved ? (
          <>
            <p className="font-semibold">{text.notDeployed}</p>
            <p>{text.deployNext}</p>
            <p className="text-muted-foreground">{text.validUntil}</p>
          </>
        ) : (
          <>
            <p>{impact}</p>
            <p className="text-muted-foreground">{text.staysOffline}</p>
          </>
        )}
        <div className="flex flex-wrap gap-2">
          {reviewRequired &&
            !approved &&
            (hasSecondStep ? (
              <Button
                {...approve}
                onAction={onApprove}
                asks={{
                  kind: "allow",
                  question: text.approveTitle(release),
                  consequence: `${impact} ${text.approveNext}`,
                  confirm: text.approve,
                }}
              />
            ) : (
              <Button {...approve} onAction={() => setIsConnecting(true)} />
            ))}
          <Button label={text.checkAgain} onAction={onCheckAgain} />
        </div>
      </Section>
      {isConnecting && <SecondStep onClose={() => setIsConnecting(false)}>{null}</SecondStep>}
    </div>
  );
}

/** Records that nobody with an assignment could open. They keep the release offline. */
function Missing({ review: { changes } }: { review: Review }) {
  const text = useWords(words);
  const nameOf = useCollectionName();
  return changes.map(
    ({ change, missing }) =>
      missing > 0 &&
      change.kind !== "removed" && (
        <Notice
          key={change.after.collection}
          tone="waiting"
          title={text.missingTitle(missing, nameOf(change.after.collection))}
        >
          {text.missingWhy(nameOf(change.after.directory))}
        </Notice>
      ),
  );
}

function Changes({ review: { changes } }: { review: Review }) {
  const text = useWords(words);
  const { number } = useFormat();
  const { collections } = useSite();
  const nameOf = useCollectionName();
  const says = ({ change }: Review["changes"][number]) => {
    if (change.kind === "added") {
      const isKnown = collections.some(({ name }) => name === change.after.collection);
      return (isKnown ? text.added : text.addedNew)(nameOf(change.after.directory));
    }
    const before = nameOf(change.before.directory);
    if (change.kind === "removed")
      return change.retired ? text.retired(before) : text.removed(before);
    const after = nameOf(change.after.directory);
    return change.before.directory === change.after.directory
      ? text.changedField(after)
      : text.changedDirectory(before, after);
  };
  return (
    <Section title={text.changes}>
      {changes.length === 0 && <p className="max-w-prose">{text.noChanges}</p>}
      {changes.map((one) => {
        const { change, total, moved, missing } = one;
        const { collection } = change.kind === "removed" ? change.before : change.after;
        return (
          <div
            key={collection}
            className="border-border grid gap-1.5 not-first-of-type:border-t not-first-of-type:pt-3"
          >
            <h3>{nameOf(collection)}</h3>
            <p className="max-w-prose text-pretty">{says(one)}</p>
            <Facts
              items={[
                [text.total, number(total)],
                [text.moved, change.kind === "changed" && number(moved)],
                [
                  change.kind === "removed" ? "" : text.missing(nameOf(change.after.directory)),
                  change.kind !== "removed" && number(missing),
                ],
              ]}
            />
          </div>
        );
      })}
    </Section>
  );
}

/** With more people than this, the page starts with a line for each. */
const fewEnough = 6;

function People({ review, people }: { review: Review; people: readonly Affected[] }) {
  const text = useWords(words);
  return (
    <Section title={text.people} description={text.peopleWhy}>
      {people.map((person) => (
        <OnePerson
          key={person.id}
          person={person}
          review={review}
          startsOpen={people.length <= fewEnough}
        />
      ))}
    </Section>
  );
}

interface OnePersonProps {
  person: Affected;
  review: Review;
  startsOpen: boolean;
}

function OnePerson({ person, review, startsOpen }: OnePersonProps) {
  const { collections } = person;
  const text = useWords(words);
  const nameOf = useCollectionName();
  const roles = useQuery(rolesQuery);
  const [isOpen, setIsOpen] = useState(startsOpen);
  const roleName = (id: string) =>
    labelOf(id, roles.data?.roles.find((role) => role.id === id) ?? {});
  const titles = new Map(
    review.targets.map(({ collection, id, title }) => [JSON.stringify([collection, id]), title]),
  );
  const targetName = (directory: string, id: string) =>
    titles.get(JSON.stringify([directory, id])) ?? id;
  const { loses, gains } = person.outcome;
  return (
    <div className="border-border not-first-of-type:border-t not-first-of-type:pt-3">
      <Disclosure
        title={person.name}
        summary={text.names(collections.map(({ collection }) => nameOf(collection)))}
        isOpen={isOpen}
        onOpenChange={setIsOpen}
        end={
          <span className="flex flex-wrap justify-end gap-x-3">
            {loses && <Mark tone="bad">{text.loses[loses]}</Mark>}
            {gains && <Mark tone="waiting">{text.gains[gains]}</Mark>}
            {!loses && !gains && <Mark>{text.same}</Mark>}
          </span>
        }
      >
        <div className="grid gap-5 pt-2 md:ps-6">
          {collections.map(({ collection, actionName, differences }) => {
            const change = review.changes.find(
              (one) => one.change.kind === "changed" && one.change.after.collection === collection,
            )?.change;
            const reached = new Set(
              differences.flatMap(({ reach }) => ("directory" in reach ? [reach.directory] : [])),
            );
            return (
              <div key={collection} className="grid gap-1.5">
                <h3>{nameOf(collection)}</h3>
                {change?.kind === "changed" &&
                  change.before.directory === change.after.directory && (
                    <p className="text-muted-foreground max-w-prose text-pretty">{text.moves}</p>
                  )}
                {reached.size > 1 && (
                  <p className="text-muted-foreground max-w-prose text-pretty">
                    {text.regrouped(text.names([...reached].map(nameOf)))}
                  </p>
                )}
                <AccessTable
                  label={text.of(nameOf(collection), person.name)}
                  release={review.release}
                  differences={differences}
                  directoryName={nameOf}
                  targetName={targetName}
                  roleName={roleName}
                  actionName={actionName}
                />
              </div>
            );
          })}
        </div>
      </Disclosure>
    </div>
  );
}
