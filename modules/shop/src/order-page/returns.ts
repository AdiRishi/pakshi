import { describeThing, nameOfThing } from "@repo/definition/values";
import type { WireMoney } from "@repo/definition/wire";
import { button, form, hidden, html } from "@repo/pages";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type { OpenedOrder } from "../contract/index.ts";
import { requestFields } from "../contract/returns.ts";
import { toldOf } from "../orders/requests.ts";
import type { SayToBuyers } from "../texts/index.ts";

export function returnForms(
  { lines, status, returnRequests }: OpenedOrder,
  path: string,
  say: SayToBuyers,
  money: (value: WireMoney) => string,
) {
  if (!returnRequests) return null;
  const { offers, requests, reasons, shipping } = returnRequests;
  const deductionText = (fee: WireMoney) =>
    fee.$money[0] ? say("return.deduction", { amount: money(fee) }) : say("return.noDeduction");
  const item = (line: string) => lines.find((one) => one.id === line)!;
  return html`
    ${requests.map((row) => {
      const told = toldOf(row, status === "cancelled");
      return html`<section class="shipment">
        <h2>
          ${say("return.title")}
          <span>${say("page.parcel", { number: String(row.parcel) })}</span>
        </h2>
        <p><strong>${say(`return.${told.state}`)}</strong></p>
        <ul>
          ${row.things.map((thing) => {
            const { received, damaged, outstanding } = thing;
            return html`<li>
              ${describeThing(thing)}
              ${received > 0 && html`<div class="help">${say("return.progress", { received: String(received), damaged: String(damaged), outstanding: String(outstanding) })}</div>`}
            </li>`;
          })}
        </ul>
        <p>${row.reason} · ${row.shipping}</p>
        ${told.deducts && html`<p>${deductionText(row.deduction)}</p>`}
        ${row.message && row.state !== "received" && html`<p class="instructions">${row.message}</p>`}
      </section>`;
    })}
    ${offers.map(
      ({ parcel, things }) =>
        html`<section class="shipment">
          <h2>
            ${say("return.ask")} <span>${say("page.parcel", { number: String(parcel) })}</span>
          </h2>
          ${form(
            { to: `${path}/return` },
            hidden("once", crypto.randomUUID()),
            hidden("parcel", String(parcel)),
            things.map(
              ({ line, quantity }) =>
                html`<div class="field">
                  <label for="units-${parcel}-${line}"
                    >${nameOfThing(item(line))} ·
                    ${say("return.quantity", { count: quantity })}</label
                  >
                  <input
                    id="units-${parcel}-${line}"
                    name="units:${line}"
                    type="number"
                    min="0"
                    max="${quantity}"
                    value="0"
                  />
                </div>`,
            ),
            html`<div class="field">
                <label for="reason-${parcel}">${say("return.reason")}</label>
                <select id="reason-${parcel}" name="reason" required>
                  <option value=""></option>
                  ${reasons.map((reason) => html`<option value="${reason}">${reason}</option>`)}
                </select>
              </div>
              <fieldset class="return-options">
                <legend>${say("return.shipping")}</legend>
                ${shipping.map(
                  ({ name, deduction }) =>
                    html`<label class="check">
                      <input
                        type="radio"
                        name="shipping"
                        value="${JSON.stringify([name, deduction.$money[0]])}"
                        required
                      />
                      <span>${name} <span class="help">${deductionText(deduction)}</span></span>
                    </label>`,
                )}
              </fieldset>
              <p class="help">${say("return.help")}</p>`,
            button(say("return.ask")),
          )}
        </section>`,
    )}
  `;
}

const readChoice = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Tuple([Schema.String, Schema.Int])),
);
const readRequest = Schema.decodeUnknownOption(Schema.Struct(requestFields));

export function submittedReturn(data: FormData) {
  const choice = Option.getOrUndefined(readChoice(data.get("shipping")));
  const things = [...data].flatMap(([key, value]) =>
    key.startsWith("units:") && Number(value) !== 0
      ? [{ line: key.slice(6), quantity: Number(value) }]
      : [],
  );
  return Option.getOrUndefined(
    readRequest({
      once: data.get("once"),
      parcel: Number(data.get("parcel")),
      reason: data.get("reason"),
      shipping: choice?.[0],
      deduction: choice?.[1],
      things,
    }),
  );
}
