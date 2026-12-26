import { toast, type Action } from "@repo/ui";
import { useQueryClient } from "@tanstack/react-query";
import { CirclePause } from "lucide-react";
import { useState } from "react";

import { api } from "../../api.ts";
import { useWords } from "../../i18n/words.ts";
import { useCan } from "../../shell/me.ts";
import { refreshShopAndMoney, type Membership } from "../data.ts";
import { Pause } from "./pause.tsx";
import { words } from "./words.ts";

/** Lets staff pause a membership until a day, or end its pause. */
export function usePausing(membership: Membership) {
  const text = useWords(words);
  const client = useQueryClient();
  const [isAsking, setIsAsking] = useState(false);
  const canRecord = useCan()("payments.record");
  const { id, state, next } = membership;
  const icon = <CirclePause aria-hidden />;
  const pause: Action = { label: text.pause, icon, onAction: () => setIsAsking(true) };
  const goOn: Action = {
    label: text.goOn,
    icon,
    onAction: async () => {
      await api.call("money.go_on", { membership: id });
      toast.success(text.goOnDone);
      await refreshShopAndMoney(client);
    },
    asks: {
      kind: "stop",
      question: text.goOnTitle,
      consequence: text.goOnWhy,
      confirm: text.goOn,
    },
  };
  const actions = state === "active" ? [pause] : next?.what === "go_on" ? [goOn] : [];
  return {
    actions: canRecord ? actions : [],
    dialog: isAsking && <Pause membership={membership} onClose={() => setIsAsking(false)} />,
  };
}
