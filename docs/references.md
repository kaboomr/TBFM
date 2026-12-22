# What we took from the reference documents

The user supplied three documents, for not-for-profit use only. They are kept out of this
repository. This page says, in our own words, what we used and what we did not. Page numbers
are those of the PDF. No text, image, logo or layout is copied.

For flight simulation only. The real systems may work differently today.

## FSM training guide

About ground delay programs, which hand out arrival slots at one airport. That is not TBFM, and it does
not replace our spacing rules. The page printed on the document is the PDF page minus 204.

| Idea | PDF pages | Used? |
|---|---|---|
| Place flights that cannot be delayed first | 211-213 | Yes |
| A slot that a flight cannot use goes to others that can | 228-236 | Yes, for missed releases. We only offer the slot. Nobody is moved |
| Work out taxi time from the plan and the takeoff | 208 | Later, once recordings give enough takeoffs |
| Leave small changes alone | 237 | **No.** 2 minutes is 15 miles at 450 kt |
| Slots shared out by the hour, a cap on delay, ground stops | 213, 242 | No. A gap in a moving stream is exact, not hourly |

## NTML guide

Used to check which fields a restriction needs. The file is dated March 2016, so **details may have changed**.

| Idea | PDF pages | Used? |
|---|---|---|
| A restriction has a kind, a value, a place, airports, start and end, reason, who asks and who provides | 139-141 | Yes, in our own form |
| Filters for aircraft type, altitude and exempt flights | 139-141 | Yes |
| Speed limits as part of a restriction | 139-141 | No. Miles in trail only, for now |
| Warn about two restrictions for the same traffic | 142 | Two flows can cover one flight, and both are met |
| Approval between facilities | 145 | Not before the shared schedule, milestone 7 |

## TBFM overview (2015)

For the screens in milestone 6, with our own layout. **Mark anything from it as 2015.**

| What it shows | PDF pages | Plan |
|---|---|---|
| Where delay is taken, split between the parts of a flight | 9 | Ours already does this for meter fix and runway |
| A list at the meter fix. ETAs appear to the second; STAs and delays appear in steps of 10 seconds. **We inferred the rounding from the figures** | 14 | Built, as an option. See [screens.md](screens.md) |
| Timelines, a graph of load, and a map | 15 | Built, with our own layout |
| Features planned at the time | 17-20 | May have changed. Not used |
