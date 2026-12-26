import { Form, MediaField, useForm, type Medium, type Upload } from "@repo/ui";
import { useQueryClient } from "@tanstack/react-query";

import { api, type Answer } from "../../api.ts";
import { useWords } from "../../i18n/words.ts";
import { atFields } from "../../saving/refused.ts";
import { refreshEmails } from "./data.ts";
import { words } from "./words.ts";

/** What every mail program shows. */
const types = ["image/png", "image/jpeg", "image/gif"];
const megabyte = 1_000_000;

const upload: Upload = async (file, options) => {
  const { id, name, url } = await api.upload(file, {
    accepts: { image: true, types, maxMb: 1 },
    ...options,
  });
  return { id, name, url, kind: "image" };
};

/** The picture at the top of every email to visitors. */
export function LogoForm({ logo }: { logo: Answer<"email.logo"> }) {
  const text = useWords(words);
  const client = useQueryClient();
  const saved: readonly Medium[] = logo
    ? [{ id: logo.id, url: logo.url, name: text.logoFile, kind: "image" }]
    : [];
  const form = useForm({
    saved: { file: saved },
    save: ({ file }) =>
      atFields(async () => {
        await api.call("email.set_logo", { file: file[0]?.id ?? null });
        await refreshEmails(client);
      }),
  });
  return (
    <Form form={form}>
      <MediaField
        label={text.logo}
        hint={text.logoHint}
        accept={types.join(",")}
        maxSize={megabyte}
        upload={upload}
        {...form.field("file")}
      />
    </Form>
  );
}
