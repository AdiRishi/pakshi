import { isOptional } from "@repo/definition";

import type { Question } from "./questions.ts";

// Firefox can restore an old answer on reload even when the question and its input name changed.
const answerInput = (id: string) => ({ name: `answers.${id}`, autoComplete: "off" });

export function QuestionInput({ question: { id, field }, error }: QuestionProps) {
  const { label } = field;
  return (
    <div>
      {field.kind === "select" && field.many ? (
        <fieldset>
          <legend>{label}</legend>
          {field.options.map((option) => (
            <label key={option}>
              <input type="checkbox" {...answerInput(id)} value={option} /> {option}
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
  const input = answerInput(id);
  const required = !isOptional(field);
  switch (field.kind) {
    case "text":
      return field.multiline ? (
        <textarea {...input} required={required} />
      ) : (
        <input
          {...input}
          type={field.format === "phone" ? "tel" : (field.format ?? "text")}
          required={required}
        />
      );
    case "number":
      return <input {...input} type="number" required={required} min={field.min} max={field.max} />;
    case "boolean":
      return <input {...input} type="checkbox" value="true" />;
    case "select":
      return (
        <select {...input} required={required} defaultValue="">
          <option value="">–</option>
          {field.options.map((option) => (
            <option key={option}>{option}</option>
          ))}
        </select>
      );
    case "date":
      return <input {...input} type="date" required={required} />;
  }
}
