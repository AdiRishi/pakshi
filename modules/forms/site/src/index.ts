import type {
  FormDefinition,
  FormsConfig,
  PublishedForm,
  Question,
  SubmitResult,
  UploadInput,
  UploadResult,
  SubmitInput as SubmitRequest,
} from "@repo/forms-contract/site";
import type { Connection } from "pakshi";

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
    client(connection: Connection) {
      return {
        get(formId: Name) {
          return connection.invoke<PublishedForm | null>("get", formId);
        },
        async upload(formId: Name, input: UploadInput, request: Request): Promise<UploadResult> {
          const url = new URL("https://runtime/upload/" + encodeURIComponent(formId));
          url.searchParams.set("input", JSON.stringify(input));
          const response = await connection.request(new Request(url, request));
          return response.json();
        },
        submit<Form extends Name>(form: Form, input: SubmitInput<Definitions[Form]>) {
          return connection.invoke<SubmitResult>("submit", { form, input });
        },
      };
    },
  };
}
