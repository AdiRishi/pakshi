import type { FieldDefinition, Fields } from "./fields-schema.ts";

/** What an input of a form takes over from its field. A browser gets it, and nothing else of the field. */
export interface InputOfField {
  readonly required: boolean;
  readonly type?: string;
  readonly maxLength?: number;
  readonly min?: number;
  readonly max?: number;
  readonly step?: number | "any";
  readonly accept?: string;
  readonly multiple?: boolean;
  readonly autoComplete?: string;
  /** Somebody can write whatever they want into it, so the server looks who sends it. */
  readonly isFree?: true;
  /** What stands in it before somebody writes something. */
  readonly start?: string | readonly string[] | boolean;
}
/** By the name of the input, which has a dot in it for a part of a group or an address. */
export interface InputsOfForm {
  readonly [name: string]: InputOfField;
}

/** The parts of an address with the names that browsers know them by. The country says what else it needs. */
const address: InputsOfForm = {
  name: { required: false, autoComplete: "name", isFree: true },
  line1: { required: true, autoComplete: "address-line1", isFree: true },
  line2: { required: false, autoComplete: "address-line2", isFree: true },
  city: { required: true, autoComplete: "address-level2", isFree: true },
  region: { required: false, autoComplete: "address-level1", isFree: true },
  postcode: { required: false, autoComplete: "postal-code", isFree: true },
  country: { required: true, autoComplete: "country" },
  phone: { required: false, type: "tel", autoComplete: "tel", isFree: true },
};

/** The type of the input, and what a browser may fill in. */
const typeOf = { email: "email", url: "url", phone: "tel" } as const;

function inputOf(field: FieldDefinition): InputOfField {
  const required = !("optional" in field && field.optional);
  switch (field.kind) {
    case "text": {
      const { format, maxLength, multiline, default: start } = field;
      return {
        required,
        isFree: true,
        ...(format
          ? { type: typeOf[format], autoComplete: typeOf[format] }
          : !multiline && { type: "text" }),
        ...(maxLength !== undefined && { maxLength }),
        ...(typeof start === "string" && { start }),
      };
    }
    case "number": {
      const { min, max, decimals = 0, default: start } = field;
      return {
        required,
        type: "number",
        step: 1 / 10 ** decimals,
        ...(min !== undefined && { min }),
        ...(max !== undefined && { max }),
        ...(start !== undefined && { start: String(start) }),
      };
    }
    // People write amounts in their own way, and an input for numbers refuses "12,50" in English.
    case "money":
      return { required, type: "text" };
    case "date":
      return {
        required,
        type: "date",
        ...(field.default !== undefined && { start: field.default }),
      };
    case "time":
      return {
        required,
        type: "time",
        ...(field.default !== undefined && { start: field.default }),
      };
    case "datetime":
      return { required, type: "datetime-local" };
    case "boolean":
      // Nobody has to tick a box. An action that needs it refuses.
      return { required: false, type: "checkbox", start: field.default ?? false };
    case "select":
      return {
        required: required && !field.many,
        ...(field.many && { multiple: true }),
        ...(field.default !== undefined && { start: field.default }),
      };
    case "reference":
      return { required: required && !field.many, ...(field.many && { multiple: true }) };
    case "image":
      return { required, type: "file", accept: "image/*" };
    case "file":
      return { required, type: "file", ...(field.types && { accept: field.types.join(",") }) };
    default:
      return { required };
  }
}

/** Describes the inputs for some fields. */
export const inputsOf = (fields: Fields, prefix = ""): InputsOfForm =>
  Object.fromEntries(
    Object.entries(fields).flatMap(([name, field]) => {
      const input = prefix + name;
      // It has as many inputs as somebody adds, so no single one is for it.
      if (field.kind === "list") return [];
      const isOptional = "optional" in field && field.optional === true;
      if (field.kind === "group" || field.kind === "address") {
        const inside =
          field.kind === "group"
            ? Object.entries(inputsOf(field.fields, `${input}.`))
            : Object.entries(address).map(([part, one]) => [`${input}.${part}`, one] as const);
        // Nobody has to begin with it, and then the server asks for the rest.
        return inside.map(([part, one]) => [part, isOptional ? { ...one, required: false } : one]);
      }
      return [[input, inputOf(field)] as const];
    }),
  );
