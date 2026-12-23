import { writeDeclarations } from "@repo/contract-generator";

import {
  Answers,
  Control,
  FormDefinition,
  FormsConfig,
  PublishedForm,
  Question,
  SubmitInput,
  SubmitResult,
} from "./index.ts";

await writeDeclarations("dist/site.d.ts", {
  Answers,
  Control,
  FormDefinition,
  FormsConfig,
  PublishedForm,
  Question,
  SubmitInput,
  SubmitResult,
});
