import type { PretendCompany } from "@repo/payments/provider-cases";
import * as Schema from "effect/Schema";

import { referenceOf } from "../src/reference.ts";

const Question = Schema.Struct({
  authentify: Schema.Struct({
    id_merchant: Schema.Literal("walks-merchant"),
    id_entity: Schema.Literal("walks-entity"),
    id_operator: Schema.Literal("walks-operator"),
    operator_password: Schema.Literal("operator-password"),
  }),
  request_mode: Schema.optionalKey(Schema.String),
  touchpoint: Schema.optionalKey(Schema.String),
  iframe_behavior: Schema.optionalKey(
    Schema.Struct({
      custom_redirection_url: Schema.String,
      language: Schema.Literals(["EN", "FR"]),
    }),
  ),
  instruction: Schema.optionalKey(Schema.String),
  order: Schema.optionalKey(
    Schema.Struct({ id_order: Schema.String, currency: Schema.String, amount: Schema.Finite }),
  ),
  salt: Schema.optionalKey(Schema.String),
  cipher_key: Schema.optionalKey(Schema.String),
  received_crypted_data: Schema.optionalKey(Schema.String),
});
const decodeQuestion = Schema.decodeUnknownSync(Schema.fromJsonString(Question));

interface Order {
  readonly id_order: string;
  readonly currency: string;
  readonly amount: number;
  order_status: string;
  order_link: string | null;
  last_transaction_date: string | null;
}

const fail = (operation_details: string) => ({ operation_status: "fail", operation_details });

/** As https://github.com/nadimattari/mips and mIPS's earlier documentation describe it. */
export class PretendMips implements PretendCompany {
  readonly orders: Order[] = [];
  refusesCancellation = false;
  decryptFailure: Response | null = null;
  lookup: object | null = null;
  readonly #messages = new Map<string, object>();

  readonly answer = async (request: Request) => {
    if (request.headers.get("authorization") !== `Basic ${btoa("walks:right-password")}`)
      return Response.json(fail("Authentication failed"));
    const { instruction, order: asked, ...rest } = decodeQuestion(await request.text());
    const path = new URL(request.url).pathname;
    if (path === "/api/decrypt_imn_data") {
      if (this.decryptFailure) return this.decryptFailure;
      const known = rest.salt === "salt" && rest.cipher_key === "cipher";
      const message = known ? this.#messages.get(rest.received_crypted_data ?? "") : undefined;
      return Response.json(message ?? fail("Unable to decrypt the data"));
    }
    const order = this.orders.find(({ id_order }) => id_order === asked?.id_order);
    if (path === "/api/load_payment_zone") {
      if (
        rest.request_mode !== "simple" ||
        rest.touchpoint !== "web" ||
        rest.iframe_behavior?.custom_redirection_url !== "https://walks.example/pakshi/pay/1"
      )
        return Response.json(fail("Invalid web payment"));
      if (!asked || order) return Response.json({ answer: fail("id_order already exists") });
      const link = `https://go.mips.mu/mipsit.php?c=${asked.id_order}&smid=walks`;
      this.orders.push({
        ...asked,
        order_status: "waiting",
        order_link: link,
        last_transaction_date: null,
      });
      const html = `<script src="https://go.mips.mu/gomips.js"></script><iframe src="${link.replace("&", "&amp;")}" onload="more()"></iframe>`;
      return Response.json({
        original_message: "private",
        answer: { operation_status: "success", payment_zone_data: html },
      });
    }
    if (
      path !== "/api/orders_management" ||
      (instruction !== "cancel_order" && instruction !== "get_order_all_data")
    )
      return Response.json(fail("Invalid instruction"));
    if (instruction === "get_order_all_data" && this.lookup) return Response.json(this.lookup);
    if (!order) return Response.json(fail("Order not found"));
    if (instruction === "cancel_order") {
      if (this.refusesCancellation || order.order_status === "success")
        return Response.json(fail("This order cannot be cancelled"));
      order.order_status = "cancelled";
    }
    return Response.json({ operation_status: "success", orders: [order] });
  };

  readonly #of = (checkout: string) =>
    this.orders.filter(({ id_order }) => id_order === referenceOf(checkout));

  readonly #end = (checkout: string, status: string) => {
    const [order] = this.#of(checkout);
    if (order?.order_status !== "waiting" && order?.order_status !== "fail") return false;
    order.order_status = status;
    order.last_transaction_date = "2026-12-25 13:58:00";
    return true;
  };
  readonly pay = (checkout: string) => this.#end(checkout, "success");
  readonly decline = (checkout: string) => this.#end(checkout, "fail");
  readonly payments = (checkout: string) => this.#of(checkout).length;
  readonly amountOf = (checkout: string) => String(this.#of(checkout)[0]?.amount);

  /** The encrypted text of a message about this order. */
  encrypted(id_order: string) {
    const text = btoa(`>>>${id_order}???`);
    this.#messages.set(text, { status: "success", id_order, amount: "20.00", currency: "MUR" });
    return text;
  }
  readonly notice = async (checkout: string) => ({
    headers: new Headers(),
    body: new URLSearchParams({
      crypted_callback: this.encrypted(referenceOf(checkout) ?? ""),
    }).toString(),
  });
}
