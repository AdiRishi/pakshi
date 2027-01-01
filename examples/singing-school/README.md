# Asha's Music Room

Asha teaches Carnatic singing in Chennai. Families can book a class, buy a recorded course or join for a month or a year. The school takes payments in rupees and pounds without a shop.

Run this at the repository root after `pnpm install` with Node 26.

```sh
pnpm example singing-school
```

The demo uses a temporary copy, simulates payments and prints email in the terminal. You need no keys. Press Enter to see the links again. Stop with Ctrl+C and rerun the command to start fresh.

## Book a class and take attendance

1. Open **Visitor** and choose **Come in**. Enter `meena@example.com` and the code from the terminal. Meena's daughter Tara already has a place in **Small voices**.
2. Open **Classes** and book the next **Evening voices** for Meena Raman. Confirm the price, then choose **Pay** on **Pretend to pay**. Check the family bookings in **Your room** and the receipt in the terminal.
3. Open the **tutor** invitation from the terminal. Enter a name and a disposable password of at least 12 characters. In **Today's classes**, choose **Small voices**. Select **Mark present** beside Tara, then **Save attendance**. Reload Meena's room and check **Recent attendance**.
4. Accept the **observer** invitation in a private window. Find Tara in **Small voices**. You can see her attendance. Only the tutor and owner can change it or see payment details.
5. Open the **Studio** link as owner. Check Meena's payment and last week's bank transfer for Lina in **Payments**. Open **Homework**, select Tara and choose **Answer**. Submit an empty reply, then add a practice tip in the same dialog. Read it under **Go to your homework** in Meena's room.

The register follows Chennai time. The visitor sees local times and can book until an hour before class. If Meena books for another day, her payment appears in Studio immediately and her name appears on the register that day. Imported places show **No payment linked**.

If Asha changes a class time, existing bookings keep their original start. To move a class, set its last day and publish a new class. Keep the old class published while it has bookings. The register and private lesson timetable use its current duration.

**Call off one day** cancels every time for that class on the selected Chennai date. Families get an email with the time they booked. Pakshi returns linked payments and free places. Imported places stay on the closed register and disappear from **Your room**. Asha checks any separate payment with the family.

## Follow the code

- The [site definition](src/site.ts) sets currencies, staff roles and menus. The [booking package](../booking/README.md) supplies the capacity and attendance rules.
- [Visitor actions](src/actions.ts) call the [timetable](src/timetable.ts) to reserve places and apply the [membership](src/membership.ts) allowance. [Payment events](src/handlers/sales.ts) start [reminders](src/handlers/timetable.ts).
- [The register report and action](src/handlers/register.ts) check permissions for the [Studio page](src/studio/today.tsx). [Page queries](src/pages.ts) read the family's attendance and private homework.
- The [demo script](demo/seed.mjs) fills today's and tomorrow's registers and imports [course material](example-content/courses).
