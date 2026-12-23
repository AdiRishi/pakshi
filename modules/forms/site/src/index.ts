import type { SiteApi } from "@repo/forms-contract";
import type {
  Control,
  FormDefinition,
  FormsConfig,
  SubmitInput as SubmitRequest,
} from "@repo/forms-contract/site";
import type { ClientOptions } from "pakshi/server";

export type { SiteApi as FormsBinding } from "@repo/forms-contract";
export type {
  Answers,
  Control,
  FormDefinition,
  FormsConfig,
  PublishedForm,
  Question,
  SubmitResult,
} from "@repo/forms-contract/site";

type Answer<C extends Control> = C extends "integer" ? number : string;

export type SubmitInput<Form extends FormDefinition = FormDefinition> = SubmitRequest & {
  readonly answers: {
    readonly [Field in keyof Form["required"]]: Answer<Form["required"][Field]>;
  };
};

export function defineForm<const Form extends FormDefinition>(
  form: Form & { readonly required: Readonly<Record<string, Form["controls"][number]>> },
): Form {
  return form;
}

export function forms<const Options extends Omit<FormsConfig, "id">>(options: Options) {
  type Definitions = Options["definitions"];
  type Name = keyof Definitions & string;

  return {
    ...options,
    id: "forms" as const,
    client(binding: SiteApi, { guest }: ClientOptions = {}) {
      return {
        async get(formId: Name) {
          return binding.get(formId);
        },
        async submit<Form extends Name>(formId: Form, input: SubmitInput<Definitions[Form]>) {
          return binding.submit(formId, input, guest);
        },
      };
    },
  };
}
