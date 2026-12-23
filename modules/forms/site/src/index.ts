import type { SiteApi } from "@repo/forms-contract";
import type {
  FormDefinition,
  FormsConfig,
  Question,
  UploadInput,
  SubmitInput as SubmitRequest,
} from "@repo/forms-contract/site";
import type { ClientOptions } from "pakshi/server";

export type { SiteApi as FormsBinding } from "@repo/forms-contract";
export {
  fileTypes,
  maxFileBytes,
  localizeQuestion,
  projectForm,
  validateQuestions,
} from "@repo/forms-contract/projection";
export type {
  Answers,
  Control,
  FormDefinition,
  FormsConfig,
  PublishedForm,
  Question,
  SubmitResult,
  UploadInput,
  UploadResult,
} from "@repo/forms-contract/site";

type AnswerByControl = {
  file: string;
  text: string;
  textarea: string;
  email: string;
  phone: string;
  url: string;
  integer: number;
  number: number;
  date: string;
  checkbox: boolean;
  choice: string;
  multiChoice: readonly string[];
};

export type SubmitInput<Form extends FormDefinition = FormDefinition> = SubmitRequest & {
  readonly answers: {
    readonly [Field in keyof Form["required"]]: AnswerByControl[Form["required"][Field]];
  };
};

export function defineForm<const Form extends FormDefinition>(
  form: Form & {
    readonly required: Readonly<Record<string, Form["controls"][number]>>;
    readonly initialQuestions: readonly Extract<Question, { control: Form["controls"][number] }>[];
  },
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
        async upload(formId: Name, input: UploadInput, request: Request) {
          return binding.upload(formId, input, request, guest);
        },
        async submit<Form extends Name>(formId: Form, input: SubmitInput<Definitions[Form]>) {
          return binding.submit(formId, input, guest);
        },
      };
    },
  };
}
