import { useSite } from "../shell/site.ts";

/** Whether this person writes anything on the website. The server looks again. */
export const useMayChangeMedia = () =>
  useSite().collections.some(
    ({ made, can }) => (made === "content" || made === "single") && can.change,
  );
