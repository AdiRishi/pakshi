import type { Reader } from "@repo/definition/texts";

import { attributes, Html, html, type Part } from "../html.ts";
import { forVisitors } from "../texts/index.ts";

/** What stands around something to fill in. */
interface Labelled {
  readonly name: string;
  readonly label: string;
  readonly help?: string | undefined;
  /** What is wrong with it, for the visitor. */
  readonly error?: string | undefined;
  readonly optional?: boolean;
}

interface Element {
  readonly [name: string]: string | number | boolean | null | undefined;
}

/** Joins an input with its help and its error, also for people who hear the page. */
const describe = ({ name, help, error, optional: isOptional }: Labelled) => ({
  id: `field-${name}`,
  name,
  required: !isOptional,
  "aria-invalid": error === undefined ? null : "true",
  "aria-describedby":
    [error !== undefined && `wrong-${name}`, help !== undefined && `help-${name}`]
      .filter(Boolean)
      .join(" ") || null,
});
const notes = ({ name, help, error }: Labelled) => [
  error !== undefined && html`<p class="wrong" id="wrong-${name}">${error}</p>`,
  help !== undefined && html`<p class="help" id="help-${name}">${help}</p>`,
];

/** The parts of a form, in the language of the page. */
export const formParts = (language: Reader) => {
  const say = forVisitors.in(language);
  const caption = ({ label, optional: isOptional }: Labelled) =>
    html`${label}${isOptional && html` <span>(${say("optional")})</span>`}`;
  const around = (field: Labelled, control: Html) =>
    html`<div class="field">
      <label for="field-${field.name}">${caption(field)}</label>
      ${control}${notes(field)}
    </div>`;

  return {
    /**
     * Says at the top of a page what is wrong in its form, with a link to each field. The browser puts
     * the focus here by itself.
     */
    mistakes: (all: readonly (Pick<Labelled, "name" | "label"> & { readonly error: string })[]) =>
      all.length > 0 &&
      html`<div class="notice bad" id="mistakes" role="alert" tabindex="-1" autofocus>
        <p><strong>${say("checkAgain")}</strong></p>
        <ul>
          ${all.map(
            ({ name, label, error }) =>
              html`<li><a href="#field-${name}">${label}</a>: ${error}</li>`,
          )}
        </ul>
      </div>`,
    input: (field: Labelled & { readonly value?: string; readonly attributes?: Element }) =>
      around(
        field,
        html`<input${attributes({ type: "text", ...describe(field), value: field.value, ...field.attributes })}>`,
      ),
    textArea: (field: Labelled & { readonly value: string; readonly maxLength?: number }) =>
      around(
        field,
        // A browser drops the first line break, so one more keeps the visitor's own.
        html`<textarea${attributes({ ...describe(field), maxlength: field.maxLength })}>
${field.value}</textarea>`,
      ),
    /** One of several. */
    select: (
      field: Labelled & {
        readonly value: string;
        readonly options: readonly { readonly value: string; readonly label: string }[];
        readonly attributes?: Element;
      },
    ) =>
      around(
        field,
        html`<select${attributes({ ...describe(field), ...field.attributes })}><option value=""></option>${field.options.map(
          ({ value, label }) =>
            html`<option${attributes({ value, selected: value === field.value })}>${label}</option>`,
        )}</select>`,
      ),
    /** Any number of several. */
    checkboxes: (
      field: Labelled & { readonly chosen: readonly string[]; readonly options: readonly string[] },
    ) =>
      html`<fieldset
        class="field"
        ${attributes({ "aria-describedby": describe(field)["aria-describedby"] })}
      >
        <legend>${caption(field)}</legend>
        ${field.options.map(
          (option) =>
            html`<label class="check"><input${attributes({
              type: "checkbox",
              name: field.name,
              value: option,
              checked: field.chosen.includes(option),
            })}> ${option}</label>`,
        )}${notes(field)}
      </fieldset>`,
    checkbox: (field: Labelled & { readonly checked: boolean; readonly attributes?: Element }) =>
      html`<div class="field">
<label class="check"><input${attributes({
        ...describe(field),
        type: "checkbox",
        value: "true",
        required: false,
        checked: field.checked,
        ...field.attributes,
      })}> ${field.label}</label>${notes(field)}
</div>`,
  };
};

type Look = "main" | "second" | "danger" | "plain";

export const button = (words: string, look: Look = "main") =>
  html`<button${attributes({ class: look === "main" ? null : look })}>${words}</button>`;

export const hidden = (name: string, value: string) =>
  html`<input type="hidden" name="${name}" value="${value}" />`;

interface Form {
  readonly to: string;
  /** Leaves the frame that the page is in, because another site is next. */
  readonly leaves?: boolean;
  readonly hasFiles?: boolean;
}

/** A form that is sent without a script. The server checks it, so the browser doesn't. */
export const form = ({ to, leaves, hasFiles }: Form, ...parts: readonly Part[]) =>
  html`<form${attributes({
    method: "post",
    action: to,
    target: leaves ? "_top" : null,
    enctype: hasFiles ? "multipart/form-data" : null,
    novalidate: true,
  })}>${parts}</form>`;

/** Says that something worked, or what went wrong with the form as a whole. */
export const notice = (words: string, isBad = false) =>
  html`<p${attributes({
    class: isBad ? "notice bad" : "notice",
    role: isBad ? "alert" : "status",
  })}>${words}</p>`;
