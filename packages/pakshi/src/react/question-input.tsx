import { isOptional } from "@repo/definition";

import type { Question } from "./questions.ts";

/** One question from staff. Its name in what is sent is `answers.<id>`. */
export function QuestionInput({ question: { id, field }, error }: QuestionProps) {
  const { label = id } = field;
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
      {"help" in field && field.help && <small>{field.help}</small>}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

interface QuestionProps {
  readonly question: Question;
  readonly error: string | undefined;
}

function Control({ id, field }: Question) {
  const name = `answers.${id}`;
  const required = !isOptional(field);
  switch (field.kind) {
    case "text":
      return field.multiline ? (
        <textarea name={name} required={required} maxLength={field.maxLength} />
      ) : (
        <input
          name={name}
          type={field.format === "phone" ? "tel" : (field.format ?? "text")}
          required={required}
          maxLength={field.maxLength}
        />
      );
    case "number":
      return (
        <input
          name={name}
          type="number"
          required={required}
          min={field.min}
          max={field.max}
          step={10 ** -(field.decimals ?? 0)}
        />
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
    default:
      return (
        <input name={name} type={field.kind === "date" ? "date" : "text"} required={required} />
      );
  }
}
