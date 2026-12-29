import type { CSSProperties } from "react";

import { count, dayOfMonth, monthOf, nightOf, weekdayOf } from "../dates";
import type { openStation } from "../pages";
import { bunksInStation } from "../station";

declare module "react" {
  interface CSSProperties {
    "--line"?: number;
    "--end"?: number;
  }
}

type Night = Awaited<ReturnType<typeof openStation>>["nights"][number];

export interface Plan {
  arrival: string;
  departure: string;
  bunks: number;
}

const beds = Array.from({ length: bunksInStation / 2 }, (_, bed) => [bed * 2, bed * 2 + 1]);

/** Each date is a line and each night is the space between two lines. */
export function BunkChart({
  nights,
  plan,
  onPick,
}: {
  nights: Night[];
  plan: Plan;
  onPick: (night: Night) => void;
}) {
  const lines = [
    ...nights.map(({ arrival }) => arrival),
    ...nights.slice(-1).map((n) => n.departure),
  ];
  const arrivesAt = lines.indexOf(plan.arrival);
  const leavesAt = lines.indexOf(plan.departure);
  const isPlanned = ({ arrival }: Night) => arrival >= plan.arrival && arrival < plan.departure;
  const planned = plan.arrival ? nights.filter(isPlanned) : [];

  return (
    <div className="chart">
      {lines.map((date, line) => (
        <Dateline
          key={date}
          date={date}
          showsMonth={line === 0 || dayOfMonth(date) === 1}
          isEnd={line === arrivesAt || line === leavesAt}
          style={{ "--line": line + 1 }}
        />
      ))}
      {nights.map((night, i) => {
        const asked = planned.includes(night) ? plan.bunks : 0;
        const short = Math.max(0, asked - night.left);
        const taken = bunksInStation - night.left - night.yours;
        const stateOf = (berth: number) => {
          if (berth < taken) return "taken";
          if (berth < taken + night.yours) return "yours";
          if (berth < taken + night.yours + asked) return "asked";
          return "free";
        };
        return (
          <button
            key={night.arrival}
            type="button"
            className="night"
            style={{ "--line": i + 1 }}
            aria-pressed={asked > 0}
            aria-label={`Night of ${nightOf(night.arrival)}. ${
              night.left ? `${count(night.left, "bunk")} free` : "Full"
            }${night.yours ? `, ${night.yours} booked by you` : ""}`}
            onClick={() => onPick(night)}
          >
            <span className="beds">
              {beds.map((berths) => (
                <span key={berths[0]} className="bed">
                  {berths.map((berth) => (
                    <span key={berth} className="berth" data-state={stateOf(berth)} />
                  ))}
                </span>
              ))}
            </span>
            <span className={short ? "text-short font-bold" : night.left ? "" : "text-line"}>
              {short ? `${short} short` : night.left ? `${night.left} free` : "Full"}
            </span>
          </button>
        );
      })}
      {planned.length > 0 && (
        <span
          className="measure"
          data-opens={arrivesAt >= 0}
          data-closes={leavesAt >= 0}
          style={{
            "--line": Math.max(0, arrivesAt) + 1,
            "--end": (leavesAt < 0 ? nights.length : leavesAt) + 1,
          }}
          aria-hidden="true"
        />
      )}
    </div>
  );
}

function Dateline({
  date,
  showsMonth,
  isEnd,
  style,
}: {
  date: string;
  showsMonth: boolean;
  isEnd: boolean;
  style: CSSProperties;
}) {
  return (
    <span className="dateline" data-end={isEnd} style={style} aria-hidden="true">
      <span className="dateline-words">
        {showsMonth && <b>{monthOf(date)}</b>}
        <span>{weekdayOf(date)}</span>
      </span>
      <span className="bubble">{dayOfMonth(date)}</span>
    </span>
  );
}

export function ChartKey() {
  return (
    <ul className="flex flex-wrap gap-x-6 gap-y-2">
      <KeyEntry state="free">Free</KeyEntry>
      <KeyEntry state="taken">Taken</KeyEntry>
      <KeyEntry state="asked">Your pick</KeyEntry>
      <KeyEntry state="yours">Booked by you</KeyEntry>
    </ul>
  );
}

function KeyEntry({ state, children }: { state: string; children: string }) {
  return (
    <li className="flex items-center gap-2.5">
      <span className="bed w-10" aria-hidden="true">
        <span className="berth" data-state={state} />
      </span>
      {children}
    </li>
  );
}
