import { FormDialog, useForm } from "@repo/ui";

import { useWords } from "../../i18n/words.ts";
import type { Order } from "../data.ts";
import { useOrderCall } from "./use-order-call.ts";
import { words } from "./words.ts";

interface NewLinkProps {
  order: Order;
  onClose: () => void;
}

/** Ends the link in the emails of an order, because somebody else has it. */
export function NewLink({ order: { id, buyer }, onClose }: NewLinkProps) {
  const text = useWords(words);
  const call = useOrderCall();
  const form = useForm({ saved: {}, save: () => call("orders.new_link", { id }) });
  return (
    <FormDialog
      isOpen
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
      form={form}
      title={text.newLinkTitle}
      description={text.newLinkWhy(buyer.name || buyer.email)}
      submit={text.newLinkSend}
      done={text.newLinkSent}
    >
      {null}
    </FormDialog>
  );
}
