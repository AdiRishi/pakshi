import { ActionMenu, Empty, LinkList, Loaded, toast, useFormat } from "@repo/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { useState } from "react";

import { api, ask } from "../api.ts";
import { useWords } from "../i18n/words.ts";
import { useCan } from "../shell/me.ts";
import { usePageNames } from "../shell/menu.tsx";
import { NotFound } from "../shell/not-found.tsx";
import { Page } from "../shell/page.tsx";
import { useSite } from "../shell/site.ts";
import { refreshPeople } from "./data.ts";
import { words } from "./group-words.ts";
import { GroupDialog, linkToGroup, type Group } from "./groups.tsx";

/** What staff sort people into. */
export const GroupsPage = () => (useSite().accounts ? <Groups /> : <NotFound />);

function Groups() {
  const text = useWords(words);
  const { number } = useFormat();
  const names = usePageNames();
  const client = useQueryClient();
  const canEdit = useCan()("people.edit");
  const query = useQuery(ask("groups.list", {}));
  const [open, setOpen] = useState<"new" | Group>();
  const add = {
    label: text.add,
    icon: <Plus aria-hidden />,
    onAction: () => setOpen("new"),
  };
  const menuOf = (group: Group) => (
    <ActionMenu
      label={text.actionsFor(group.name)}
      variant="quiet"
      groups={[
        [{ label: text.rename, onAction: () => setOpen(group) }],
        [
          {
            label: text.delete,
            onAction: async () => {
              await api.call("groups.delete", { id: group.id });
              toast.success(text.deleted(group.name));
              await refreshPeople(client);
            },
            asks: {
              kind: "delete",
              question: text.deleteTitle(group.name),
              consequence: text.deleteWhy,
              confirm: text.delete,
            },
          },
        ],
      ]}
    />
  );
  return (
    <Page
      title={text.groups}
      back={{ label: names.people, link: <Link to="/people" /> }}
      {...(canEdit && { mainAction: add })}
    >
      <Loaded from={query}>
        {(all) =>
          all.length > 0 ? (
            <div className="max-w-2xl">
              <LinkList
                label={text.groups}
                rows={all.map((group) => ({
                  id: group.id,
                  label: group.name,
                  link: linkToGroup(group.id),
                  end: text.people(group.people, number(group.people)),
                  button: canEdit && menuOf(group),
                }))}
              />
            </div>
          ) : (
            <Empty title={text.none}>{text.noneWhy}</Empty>
          )
        }
      </Loaded>
      {open !== undefined && (
        <GroupDialog {...(open !== "new" && { group: open })} onClose={() => setOpen(undefined)} />
      )}
    </Page>
  );
}
