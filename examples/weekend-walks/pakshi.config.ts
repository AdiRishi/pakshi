import { forms } from "@pakshi/forms";
import { defineSite } from "pakshi";

import { groupEnquiry } from "./src/forms/group-enquiry.ts";

export default defineSite({
  modules: {
    forms: forms({
      definitions: { "group-enquiry": groupEnquiry },
      notify: "duty",
    }),
  },
});
