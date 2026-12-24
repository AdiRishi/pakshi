import { collection, date, integer, list, text } from "pakshi";

export const bookings = collection({
  label: "Bookings",
  fields: {
    contact: text({ label: "Contact", required: true }),
    places: integer({ label: "Places", required: true }),
    requestedDates: list(date(), { label: "Dates offered", required: true }),
    /** Staff choose one with the confirm action, which checks that the group offered it. */
    confirmedDate: date({ label: "Confirmed date", readOnly: true }),
    requestedBy: text({ label: "Account", required: true, readOnly: true }),
    /** The form's own key, so sending it twice makes one request. */
    request: text({ label: "Request", required: true, unique: true, readOnly: true }),
  },
  indexes: [["requestedBy"], ["confirmedDate"]],
});
