import { notFound } from "@tanstack/react-router";
import { action, field, go, query } from "pakshi";

import { outcomes, vans } from "../rules";
import {
  listVan,
  listToday,
  openParcel,
  packParcel,
  setOutcome,
  unpackToday,
} from "../server/parcels";
import { nameOf, onlyVolunteers } from "../server/people";
import { listArrivals, receive, takeBack } from "../server/receiving";
import { site } from "../site";

const one = { id: field.text() };
const not_a_volunteer = "Only volunteers can do this. Please ask a member of staff.";
const condition = "A colleague was faster. You see now what they saved.";

export const openToday = query({
  signedIn: true,
  run: async ({ account }) => {
    onlyVolunteers(account);
    return { today: site.today(), parcels: await listToday() };
  },
});

export const openPacking = query({
  signedIn: true,
  input: one,
  run: async ({ input, account }) => {
    onlyVolunteers(account);
    return openParcel(input.id);
  },
});

export const pack = action({
  signedIn: true,
  input: {
    ...one,
    contents: field.list({
      fields: { foodId: field.text(), quantity: field.number({ min: 1, max: 200 }) },
    }),
  },
  refusals: {
    not_a_volunteer,
    condition: "A colleague has packed this parcel already.",
    short: "Somebody else has just taken some.",
  },
  run: async ({ input, account, refuse }) => {
    if (!account.warehouse) return refuse("not_a_volunteer");
    await packParcel({ ...input, packedBy: nameOf(account) }, refuse);
    return go("/work");
  },
});

export const undoPacking = action({
  signedIn: true,
  input: one,
  refusals: { not_a_volunteer, condition },
  run: ({ input, account, refuse }) =>
    account.warehouse ? unpackToday(input.id) : refuse("not_a_volunteer"),
});

export const openVan = query({
  signedIn: true,
  input: { number: field.text() },
  run: async ({ input, account }) => {
    onlyVolunteers(account);
    const van = vans[Number(input.number) - 1];
    if (!van) return notFound();
    return { van, today: site.today(), stops: await listVan(van) };
  },
});

export const markOutcome = action({
  signedIn: true,
  input: { ...one, status: field.select({ options: [...outcomes, "Packed"] }) },
  refusals: { not_a_volunteer, condition },
  run: ({ input, account, refuse }) =>
    account.warehouse ? setOutcome(input.id, input.status) : refuse("not_a_volunteer"),
});

export const openReceiving = query({
  signedIn: true,
  run: ({ account }) => {
    onlyVolunteers(account);
    return listArrivals();
  },
});

export const receiveFood = action({
  signedIn: true,
  input: {
    donor: field.text({ optional: true, maxLength: 100 }),
    foodId: field.text(),
    quantity: field.number({ min: 1, max: 9999 }),
    useBy: field.date({ optional: true }),
  },
  refusals: { not_a_volunteer, past: "That date is past. Don’t put it on a shelf." },
  run: async ({ input, account, refuse }) => {
    if (!account.warehouse) return refuse("not_a_volunteer");
    if (input.useBy && input.useBy < site.today()) return refuse("past");
    await receive(input, nameOf(account));
  },
});

const used = "Some of it is in a parcel already. Tell a member of staff.";
export const takeBackFood = action({
  signedIn: true,
  input: one,
  refusals: {
    not_a_volunteer,
    only_staff: "Only a member of staff can change this.",
    condition: used,
    in_use: used,
  },
  run: async ({ input, account, refuse }) => {
    if (!account.warehouse) return refuse("not_a_volunteer");
    if (!(await takeBack(input.id))) return refuse("only_staff");
  },
});
