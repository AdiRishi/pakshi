import { StaffRefusal } from "@repo/staff-client";

/**
 * Saves something, and puts what the Runtime finds wrong at its fields. What names no field goes on
 * as an error, and the form says it as a whole.
 */
export async function atFields(save: () => Promise<void>) {
  try {
    await save();
    return undefined;
  } catch (error) {
    if (!(error instanceof StaffRefusal)) throw error;
    const { problems, fields, message } = error;
    const found = problems.length
      ? problems.map((problem) => [problem.path, problem.message] as const)
      : fields.map((field) => [field, message] as const);
    if (!found.length) throw error;
    return { mistakes: Object.fromEntries(found) };
  }
}
