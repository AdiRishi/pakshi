# Scree Mountain Film Festival

Scree shows 18 films at 30 screenings across three halls. A film can screen several times. Each screening has its own address, so the organisers can cancel one without taking down the others.

Use Node 26 and run these commands at the repository root.

```sh
pnpm install
pnpm example film-festival
```

## Share a programme

1. Open the visitor address. Choose **Saturday 19 June**, **Old Mill** and **Open captions only**. Copy the address and open it in another browser. Both pages show the same three screenings.
2. Follow **The Wind Holds**. The organisers cancelled this screening. Its page still shows the time, hall and reason.
3. In Studio, open **Screenings** and choose **A Line Through Rain (Saturday, Old Mill)**. Set **Status** to **Cancelled** and write the public note. Save the draft. Reload the selection in the other browser. Only **The Wind Holds** should be cancelled.
4. Publish the change and reload the same address. Both cancellations now appear in the programme.
5. Choose **All days**, **All halls** and **All screenings**. Open print preview to see the weekend on one landscape sheet.

Run the command again for a fresh copy. The films, halls and timetable are fictional.

## Follow the code

- [Films and screenings](src/site.ts) are separate collections. A programme volunteer can edit and publish screenings and read film details. The [demo](demo/seed.mjs) imports the films first so the screenings can refer to them.
- [The filters](src/festival.ts) read the address. [The programme](src/routes/index.tsx) uses links for every choice. The [root route](src/routes/__root.tsx) sends the public pages without browser scripts.
- [The timetable](src/timeline.ts) lays out simultaneous screenings. The [tests](tests/programme.test.ts) cover repeated films, cancellations and replacements.
