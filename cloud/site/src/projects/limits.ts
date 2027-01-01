import { mostPreviews } from "@repo/cloud-projects/rules";
import { field, records } from "pakshi";

export const privateLimits = {
  sites: null,
  organization: null,
  previews: null,
  sitePreviews: mostPreviews,
  previewHour: 6,
  deployMinute: 3,
  deployHour: 30,
};

export const trialLimits = {
  sites: 25,
  organization: 3,
  previews: 50,
  sitePreviews: 2,
  previewHour: 3,
  deployMinute: 1,
  deployHour: 6,
};

const ceiling = field.number({ optional: true, min: 0 });
export const projectFields = {
  sites: ceiling,
  organization: ceiling,
  previews: ceiling,
  sitePreviews: field.number({ optional: true, min: 0, max: mostPreviews }),
  previewHour: field.number({ optional: true, min: 0, max: privateLimits.previewHour }),
  deployMinute: field.number({ optional: true, min: 0, max: privateLimits.deployMinute }),
  deployHour: field.number({ optional: true, min: 0, max: privateLimits.deployHour }),
};

const settings = field.group({
  optional: true,
  fields: {
    profile: field.text(),
    ...projectFields,
    expires: field.number({ optional: true }),
  },
});

const change = {
  target: field.text(),
  grant: field.text(),
  revision: field.number(),
  reason: field.text({ maxLength: 500 }),
  before: settings,
  after: settings,
};

export const projectRecords = {
  projectLimits: records({
    staff: "hidden",
    fields: {
      target: field.text(),
      settings,
      revision: field.number({ default: 0 }),
      changed: field.datetime(),
    },
    unique: ["target"],
  }),
  projectReviews: records({
    staff: "hidden",
    fields: { ...change, token: field.text(), until: field.datetime(), impact: field.text() },
    unique: ["grant"],
  }),
  projectChanges: records({
    staff: "hidden",
    fields: { ...change, actor: field.text(), by: field.text() },
    unique: ["revision"],
  }),
};

const window = field.group({
  optional: true,
  fields: { used: field.number(), until: field.number(), ownership: field.number() },
});
export const projectWindows = { previewHour: window, deployMinute: window, deployHour: window };
