import { bookingFields, bookingPermissions, groupBookings } from "@example/booking";
import { defineSite, field, form, records, single } from "pakshi";

import {
  allergens,
  collects,
  equipment,
  parcelsPerVan,
  pictures,
  containers,
  statuses,
  vans,
  waiting,
  weekdays,
} from "./rules";

export const site = defineSite({
  name: "Tamar Valley Food Bank",
  timeZone: "Europe/London",
  languages: ["en-GB"],
  email: { from: "warehouse@tamarvalleyfoodbank.example" },
  permissions: {
    "register.mark": bookingPermissions["register.mark"],
    "register.release": "Release a volunteer’s shift place",
  },
  roles: {
    coordinator: {
      label: "Shift coordinator",
      can: ["shifts.read", "bookings.read", "register.mark", "register.release"],
    },
  },
  studio: {
    byRole: {
      coordinator: {
        opensOn: { collection: "bookings" },
        menu: [{ collection: "bookings" }, { collection: "shifts" }],
      },
    },
  },
  accounts: {
    join: "invited",
    fields: {
      warehouse: field.boolean({
        label: "Works in the warehouse",
        help: "Volunteers. They see today's parcels and vans, and write down donations.",
        visitor: "read",
      }),
      partnerId: field.reference({
        to: "partners",
        label: "Sends families for",
        optional: true,
        visitor: "read",
      }),
    },
  },
  pages: {
    signIn: "/sign-in",
    afterSignIn: "/desk",
    look: { accent: "#2a1138", background: "#ffffff", text: "#2a1138" },
  },
  data: {
    info: single({
      label: "Opening times and address",
      path: "/",
      fields: {
        openDays: field.select({
          label: "Days when families collect",
          options: weekdays,
          many: true,
          default: ["Tuesday", "Thursday", "Saturday"],
        }),
        hours: field.text({ label: "Opening hours", default: "10 am to 1 pm" }),
        deliveryDays: field.select({
          label: "Days when the vans go out",
          options: weekdays,
          many: true,
          default: ["Wednesday", "Friday"],
        }),
        closed: field.list({
          label: "Days when we are closed",
          help: "Bank holidays, for example. No family can be sent for these days.",
          fields: { day: field.date() },
          optional: true,
        }),
        notice: field.text({
          label: "Notice at the top of the website",
          help: "Leave it empty when there is nothing special.",
          optional: true,
        }),
        address: field.text({
          multiline: true,
          default: "Unit 4, Quay Yard\nGunnislake\nPL18 9XX",
        }),
        phone: field.text({ format: "phone", default: "01822 000000" }),
        email: field.text({ format: "email", default: "hello@tamarvalleyfoodbank.example" }),
      },
    }),

    foods: records({
      label: "Foods and shelves",
      fields: {
        name: field.text({ label: "Food", help: "With its size: tinned tomatoes, 400 g" }),
        shelf: field.text({ help: "Where it stands, such as B3" }),
        wanted: field.number({
          label: "How many we want to have",
          help: "With fewer than this, the website asks for it.",
          min: 0,
        }),
        perPerson: field.number({
          label: "In a parcel, for each person",
          help: "The packing list starts with this number.",
          min: 0,
          default: 0,
        }),
        perParcel: field.number({ label: "In a parcel, for the household", min: 0, default: 0 }),
        contains: field.select({
          label: "Contains",
          help: "For pork, choose Meat too. Families who can't eat it don't get it.",
          options: allergens,
          many: true,
          optional: true,
        }),
        needs: field.select({
          label: "You need this to use it",
          options: equipment,
          many: true,
          optional: true,
        }),
        container: field.select({
          label: "Looks like",
          help: "For the drawing on the website and the packing list",
          options: containers,
          default: "Packet",
        }),
        picture: field.select({
          label: "Picture on it",
          help: "Leave it empty for a plain label.",
          options: pictures,
          optional: true,
        }),
      },
      unique: ["name"],
    }),

    lots: records({
      label: "Stock",
      fields: {
        foodId: field.reference({ to: "foods" }),
        left: field.number({ label: "How many are left", min: 0 }),
        useBy: field.date({
          label: "Use by",
          help: "Empty for things that keep, such as nappies",
          optional: true,
        }),
        arrived: field.number({ label: "How many came", min: 1 }),
        donor: field.text({ label: "Who gave it", optional: true }),
        receivedBy: field.text({ label: "Written down by", optional: true, staff: "read" }),
      },
      indexes: ["left", "useBy", "foodId", "createdAt"],
    }),

    partners: records({
      label: "Partners",
      fields: {
        name: field.text({ help: "The school, the practice or the council team" }),
        phone: field.text({ format: "phone", optional: true }),
        active: field.boolean({ label: "May send families", default: true }),
      },
      unique: ["name"],
    }),

    referrals: records({
      label: "Families and parcels",
      fields: {
        name: field.text({ private: true }),
        status: field.select({ options: statuses, default: waiting, staff: "read" }),
        check: field.text({ label: "Why it needs a yes", optional: true, staff: "read" }),
        day: field.date(),
        by: field.select({ label: "How it gets there", options: [collects, ...vans] }),
        phone: field.text({ format: "phone", private: true }),
        address: field.text({ multiline: true, private: true }),
        postcode: field.text(),
        adults: field.number({ min: 1 }),
        children: field.list({
          fields: { age: field.number({ min: 0, max: 17 }) },
          optional: true,
        }),
        cannotEat: field.select({
          label: "Can't eat",
          options: allergens,
          many: true,
          optional: true,
        }),
        noCooker: field.boolean({ label: "No cooker" }),
        noFridge: field.boolean({ label: "No fridge" }),
        note: field.text({ multiline: true, optional: true, private: true }),
        partnerId: field.reference({ to: "partners" }),
        sentBy: field.text({ label: "Sent by", optional: true, staff: "read" }),
        items: field.list({
          label: "What went into the parcel",
          fields: {
            lotId: field.reference({ to: "lots" }),
            food: field.text(),
            quantity: field.number({ min: 1 }),
          },
          optional: true,
          staff: "read",
        }),
        packedBy: field.text({ label: "Packed by", optional: true, staff: "read" }),
        answer: field.text({ label: "What we told the partner", optional: true, staff: "read" }),
      },
      todo: { status: waiting },
      unique: [["partnerId", "phone", "day"]],
      capacity: {
        max: parcelsPerVan,
        per: ["by", "day"],
        where: { by: { in: [...vans] }, status: { not: "Cancelled" } },
      },
      indexes: ["day", ["phone", "day"], ["partnerId", "day"], "status"],
    }),

    council: records({
      label: "Numbers for the council",
      staff: "read",
      fields: {
        quarter: field.text(),
        area: field.text({ label: "Postcode area" }),
        households: field.number(),
        adults: field.number(),
        children: field.number(),
      },
      unique: [["quarter", "area"]],
    }),

    shifts: records({
      label: "Daily volunteer shifts",
      fields: {
        name: field.text({ label: "Job" }),
        time: field.time({ label: "Start time" }),
        places: field.number({ min: 1 }),
        retired: field.boolean({
          label: "Retired",
          help: "Hide this shift from volunteers and keep its booking history.",
          default: false,
        }),
      },
      unique: [["name", "time"]],
    }),

    bookings: records({
      label: "Shift bookings",
      ...groupBookings({ shiftId: "places" }),
      fields: {
        shiftId: field.reference({ to: "shifts", label: "Shift" }),
        ...bookingFields,
      },
      unique: [["accountId", "shiftId", "starts"]],
    }),

    volunteers: form({
      label: "Offers to volunteer",
      fields: {
        name: field.text(),
        email: field.text({ format: "email" }),
        phone: field.text({ format: "phone", optional: true }),
        days: field.select({ label: "Can come on", options: weekdays, many: true, optional: true }),
        canDrive: field.boolean({ label: "Can drive a van" }),
        message: field.text({ multiline: true, maxLength: 1000, optional: true }),
      },
      notify: "staff",
    }),
  },
});
