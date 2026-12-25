import { dayText, moneyText } from "@repo/definition/values";
import { Bars, Figure, Figures, LineChart, NextStep, Notice, Page, Section, useUi } from "@repo/ui";

import { countStates } from "../data/server.ts";
import { go } from "../route.ts";

const sales = [
  18400, 22150, 9800, 31200, 27650, 40300, 38900, 21700, 25400, 19900, 33150, 29800, 47200, 24300,
];
const before = [
  15200, 17800, 12400, 21600, 24900, 35100, 30200, 18900, 20100, 22600, 24800, 26200, 39900, 21500,
];

export function HomePage() {
  const { language } = useUi();
  const money = (amount: number) => moneyText(amount, "INR", language);
  const waiting = countStates()["toSend"] ?? 0;
  return (
    <Page title="Home">
      <div className="grid gap-8">
        <NextStep
          title={`${waiting} orders to send`}
          action={{ label: "Open them", onAction: () => go("/orders") }}
        >
          The oldest one was paid seven days ago.
        </NextStep>
        <Figures>
          <Figure
            label="Sales, last 14 days"
            value={money(389850_00)}
            change={{ by: 0.18, than: "than the 14 days before" }}
          />
          <Figure
            label="Orders"
            value="164"
            change={{ by: 0.07, than: "than the 14 days before" }}
          />
          <Figure
            label="Returns"
            value="9"
            change={{ by: 0.29, than: "than the 14 days before", isLessBetter: true }}
          />
          <Figure label="Gift cards" value="12" change={{ by: null, than: "" }} />
        </Figures>
        <div className="grid gap-10 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <LineChart
            title="Sales per day"
            names={{ value: "Last 14 days", before: "The 14 days before" }}
            points={sales.map((value, at) => ({
              label: dayText(`2026-12-${13 + at}`, language),
              value: value * 100,
              before: (before[at] ?? 0) * 100,
            }))}
            format={money}
            formatShort={(value) =>
              (value / 100).toLocaleString(language, {
                style: "currency",
                currency: "INR",
                notation: "compact",
              })
            }
          />
          <Bars
            title="Best sellers"
            format={(value) => String(value)}
            items={[
              { label: "Bagru kurta", value: 61 },
              { label: "Mulmul dupatta", value: 48 },
              { label: "Cushion cover, Sanganeri rose", value: 31 },
              { label: "Dabu print saree", value: 14 },
              { label: "Block-printed duvet cover", value: 9 },
            ]}
          />
        </div>
        <Section title="To know">
          <Notice tone="waiting" title="3 products are nearly gone">
            Bagru kurta in indigo has two left in M.
          </Notice>
        </Section>
      </div>
    </Page>
  );
}
