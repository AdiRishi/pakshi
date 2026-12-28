import { isOptional } from "@repo/definition";

import type { Question } from "./questions.ts";

/** One question from staff. Its name in what is sent is `answers.<id>`. */
export function QuestionInput({ question: { id, field }, error }: QuestionProps) {
  const { label } = field;
  return (
    <div>
      {field.kind === "select" && field.many ? (
        <fieldset>
          <legend>{label}</legend>
          {field.options.map((option) => (
            <label key={option}>
              <input type="checkbox" name={`answers.${id}`} value={option} /> {option}
            </label>
          ))}
        </fieldset>
      ) : (
        <label>
          {label} <Control id={id} field={field} />
        </label>
      )}
      {field.help && <small>{field.help}</small>}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

interface QuestionProps {
  readonly question: Question;
  readonly error: string | undefined;
}

function Control({ id, field }: Pick<Question, "id" | "field">) {
  const name = `answers.${id}`;
  const required = !isOptional(field);
  switch (field.kind) {
    case "text":
      return field.multiline ? (
        <textarea name={name} required={required} />
      ) : (
        <input
          name={name}
          type={field.format === "phone" ? "tel" : (field.format ?? "text")}
          required={required}
        />
      );
    case "number":
      return (
        <input name={name} type="number" required={required} min={field.min} max={field.max} />
      );
    case "boolean":
      return <input name={name} type="checkbox" value="true" />;
    case "select":
      return (
        <select name={name} required={required} defaultValue="">
          <option value="">–</option>
          {field.options.map((option) => (
            <option key={option}>{option}</option>
          ))}
        </select>
      );
    case "date":
      return <input name={name} type="date" required={required} />;
  }
}
