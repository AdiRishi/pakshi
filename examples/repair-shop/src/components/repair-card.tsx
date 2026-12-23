import { formatDay } from "../days";
import { formatPence } from "../money";
import { type Stage, repairReference, stageNames, stages } from "../repairs";
import { shop } from "../shop";
import type { Repair } from "../site.functions";

const longDay = { weekday: "long", day: "numeric", month: "long" } as const;

function status(repair: Repair) {
  switch (repair.stage) {
    case "requested":
      return {
        title: `Booked in for ${formatDay(repair.dropOffOn, longDay)}`,
        detail: `Bring your bike to ${shop.address}. We are open ${shop.hours}.`,
      };
    case "received":
      return {
        title: "Your bike is with us",
        detail: "We are looking it over. Your estimate comes next.",
      };
    case "estimated":
      return {
        title: "Your estimate is ready",
        detail: `Call ${shop.phone} to go ahead. We only start once you agree.`,
      };
    case "repairing":
      return {
        title: "On the repair stand",
        detail: "You agreed the estimate and work has started.",
      };
    case "ready":
      return {
        title: "Ready to collect",
        detail: `Pick it up from ${shop.address}. We are open ${shop.hours}.`,
      };
    case "collected":
      return { title: "Back on the road", detail: "" };
    case "cancelled":
      return { title: "Cancelled", detail: "" };
  }
}

export function RepairCard({ repair }: { repair: Repair }) {
  const { stage, estimatePence, estimateItem } = repair;
  const { title, detail } = status(repair);
  const reached = stage === "cancelled" ? -1 : stages.indexOf(stage);
  const days: Record<Exclude<Stage, "cancelled">, string | undefined> = {
    requested: undefined,
    received: repair.receivedOn,
    estimated: repair.estimatedOn,
    repairing: repair.startedOn,
    ready: repair.readyOn,
    collected: repair.collectedOn,
  };
  const showsProgress = stage !== "collected" && stage !== "cancelled";
  return (
    <li className="border-ink/20 border-t py-10 last:pb-0 sm:py-14">
      <article className="grid gap-x-12 gap-y-6 md:grid-cols-[minmax(0,1fr)_auto]">
        <div>
          <h2 className="text-3xl leading-tight font-bold tracking-[-0.035em] sm:text-4xl">
            {title}
          </h2>
          {detail && <p className="mt-3 max-w-[34rem] text-lg leading-relaxed">{detail}</p>}
          <dl className="text-slate mt-6 grid gap-x-10 gap-y-3 sm:grid-cols-[auto_auto] sm:justify-start">
            <Fact label="Bike">{repair.bike}</Fact>
            <Fact label="Service">{repair.serviceName}</Fact>
            <Fact label="Problem">{repair.problem}</Fact>
            <Fact label="Reference">{repairReference(repair.id)}</Fact>
            {stage === "collected" && repair.collectedOn && (
              <Fact label="Collected">{formatDay(repair.collectedOn, { dateStyle: "long" })}</Fact>
            )}
          </dl>
        </div>
        {reached >= stages.indexOf("estimated") && estimatePence !== undefined && (
          <p className="bg-celeste self-start rounded-md p-5 md:min-w-56">
            <span className="block font-medium">Estimate</span>
            <strong className="block text-5xl font-extrabold tracking-[-0.05em]">
              {formatPence(estimatePence)}
            </strong>
            <span className="mt-1 block max-w-52">{estimateItem}</span>
          </p>
        )}
      </article>
      {showsProgress && (
        <ol className="progress mt-10" aria-label="Repair progress">
          {stages.map((name, index) => {
            const day = days[name];
            return (
              <li
                key={name}
                className={index <= reached ? "reached" : undefined}
                aria-current={index === reached ? "step" : undefined}
              >
                <span className="block font-semibold">{stageNames[name]}</span>
                {index <= reached && day && formatDay(day, { day: "numeric", month: "short" })}
              </li>
            );
          })}
        </ol>
      )}
    </li>
  );
}

function Fact({ label, children }: { label: string; children: string }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd className="text-ink max-w-[28rem] font-semibold whitespace-pre-line">{children}</dd>
    </div>
  );
}
