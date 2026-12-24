import type {
  FormDefinition,
  FormsOptions,
  PublishedForm,
  Question,
  SubmitResult,
  UploadInput,
  UploadResult,
  SubmitInput as SubmitRequest,
} from "@repo/forms-contract/site";
import { defineSiteModule } from "pakshi";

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
  FormsOptions,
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

/** Settings of the Forms module. A name in `notify` or `webhook` is part of a host setting. */
export function forms<const Options extends FormsOptions>(options: Options) {
  type Definitions = Options["definitions"];
  type Name = keyof Definitions & string;

  return defineSiteModule({
    id: "forms",
    runtime: "@pakshi/forms-runtime",
    options,
    client: (connection) => ({
      get: (formId: Name) => connection.invoke<PublishedForm | null>("get", formId),
      async upload(formId: Name, input: UploadInput, request: Request): Promise<UploadResult> {
        const url = new URL("https://runtime/upload/" + encodeURIComponent(formId));
        url.searchParams.set("input", JSON.stringify(input));
        const response = await connection.request(new Request(url, request));
        return response.json();
      },
      submit: <Form extends Name>(form: Form, input: SubmitInput<Definitions[Form]>) =>
        connection.invoke<SubmitResult>("submit", { form, input }),
    }),
  });
}
