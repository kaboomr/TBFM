# Flows and departure releases

How flows and releases work, what is approximate, and how to test it. For flight simulation only.

## What a flow is

Flights to certain airports, kept a number of miles apart where they pass a **place**: a
fix, a line between two points, or the boundary between two centers. The form also takes
center (leaving from, crossing, or either), departure airports, aircraft types, altitude,
times, exempt flights, and whether to space all flights as one stream or by altitude, route
or engine.

Before you switch a flow on, the form lists every flight it covers **and why**. Flights that
might belong, but are not clear, are listed apart:

- The route could not be fully read, and it passes within 100 nm of the fix.
- The route passes within 30 nm of the fix, but not over it.
- The flight filed over the place but seems to be heading for a later fix.
- The flight is on the ground, but not at the airport it filed from.

### Unclear flights

Each one has **Include** and **Exclude** buttons. Press the same button again to undo. Until you choose:

| Flight | What happens |
|---|---|
| In the air, and predicted to pass within 10 nm of the place at an altitude the flow covers | Space is kept for it. It is marked **assumed** wherever it is named. The 10 nm can be changed for each flow |
| Any other, in the air or on the ground | No space is kept. A release it could conflict with has a warning that names it |
| No predicted path past the place | Listed only. Check it yourself |

Space for an unclear flight is kept at the point where its path passes closest to the place. For one on the
ground, the warning gives the takeoff times that would conflict. A choice belongs to one flow and one
login. If the pilot reconnects, the flight is unclear again.

### Fix names used twice

35 names in the FAA data stand for more than one place. The form then asks which you mean, with the
position, the nearest airport and the center. The flow cannot be saved until you choose.

The three ZTL flows in the app are examples we made up. They are not real restrictions.

## How a release time is found

A departure takes its delay on the ground, so its whole path moves with its wheels-up time.
Every rule therefore becomes a set of wheels-up times it cannot have. The release is the
earliest time left. All times are wheels-up, never gate times.

Who is placed first:

1. Flights in the air. They cannot be delayed on the ground.
2. Releases already issued. They never move on their own.
3. Flights you marked "never delay".
4. Flights that are ready, those you put first, then by earliest crossing time.
5. Flights that are not ready. They are shown the next free time **but hold nothing**, so
   parked flights do not block the flow. Two of them can show the same time. "Ready now", a
   ready time, or "Hold a slot" gives a flight its own.

Flights from all airports are in one list.

## Which way the airport departs

Many SIDs are longer in one direction. PHIIL3 from KATL is about 40 miles to PHIIL going east and 65 going west, which is
about 4 minutes in still air. The FAA data lists the fixes of each SID by runway, so this works at every US airport where it
does (97 airports, 341 SIDs), with no charts to enter. The runways come from the first of these that says something:

1. The runway you enter for one flight, under its callsign.
2. The direction you pick above the ladder, "KATL departs".
3. The ATIS on VATSIM. Only the runways are read, and only in the usual wordings, such as "DEPG RWYS 26L AND 27R".
4. The last takeoff seen there in the past 45 minutes.
5. The forecast wind, if it is 5 kt or more. **This is a guess**, and the menu says so.

If none does, only the part of the SID that all runways share is used, so times can be too early. The menu then says "Not known".
In the air, the app goes by the SID branch the flight is really on. Changing the direction can make an issued release show as broken,
because the flight now reaches the place at another time.

**Not covered:** SIDs that are only radar vectors, turns to a first fix that the FAA data does not list, and speed limits on a SID.
Where two runways that way have different paths, such as 26L and 27R, the middle one by length is used until you enter a runway.

## Airports outside the US

Airport positions elsewhere come from [OurAirports](https://ourairports.com/data/), which is in the public domain and gives no guarantee
of accuracy. Fixes and airways there are not in our data. So:

- **To another country:** the route is followed to the last fix the FAA lists, then straight to the airport.
- **From another country:** a straight line from the airport, or from the aircraft once it is flying, to the first fix the FAA lists.
- **From an airport in no list:** the same, from where the aircraft is parked.
- After an unknown name, a familiar one is used only if it is on the way, because names are used again around the world.

Times for the unknown part are rough. They get better once the flight reaches the first known fix.

## Where the miles are measured

**At the flow's place only.** If you set 20, two flights have 20 miles between them there. This replaces the milestone 5 rule that
the miles must hold everywhere two flights share a route. Decided by the user on 22 December 2026.

- **Before the place** flights can be closer. Two jets off the same runway at KATL are about 13 miles apart 20 miles out, and 20 at
  GLAZR, because each speeds up as it climbs. Nothing is blocked, delayed or flagged for that. It also means a jet may be
  planned to pass a much slower flight on the way. Keeping those apart is the controller's job.
- **At the place** each pair is worked out from its own two predicted speeds. When the first one crosses, the second is at
  least the miles behind. The time between them is also at least the miles at the slower speed of the two.
- **For 50 miles past it** (adjustable) that time is kept, so a faster flight behind still has the miles there. So a fast one behind a
  slow one shows more than the miles at the place: it needs them as it closes up. The last 40 miles to the destination are left out.
- The wake minimum directly behind counts at the place if it is more than the miles.
- Departures from the same runway also keep the usual minimum time between takeoffs.

The same rule is used for green gaps, stop and go, the next available release, moves and warnings. The separate check
measures it another way. The miles shown beside each pair are those at the place.

## When a route changes

A new route, such as after a direct ([eta.md](eta.md#after-a-direct)), is used at the next update. The flight's crossing time moves, and so do the
green gaps, stop and go and the suggested times. A flight whose new route misses the place leaves the flow, or is listed under
"Might be in a flow" if it passes nearby. Issued releases never move by themselves: one that no longer fits is marked.

## After a release is issued

- The time never changes on its own.
- It is checked again on every update, about every 15 seconds. If spacing no longer holds, a red
  banner names the other flight and the shortfall, and offers a new time. Only you can accept it.
- Predictions move a little at every update, so a release is flagged only once it is more than 20 s short (ours). This is for
  the warning only. No time is ever planned that close.
- If a flight has not left 2 minutes after its release, its slot is freed and it is offered the next one. Nobody else moves.
- After takeoff, the live ETA is used. If it is too close to the one ahead, the page shows how much
  time to lose and about what groundspeed would do it.

There is **no** "ignore changes of 2 minutes or less" rule. At 450 kt, 2 minutes is 15 miles.

## Changing the miles while a flow runs

Use the box beside the flow. Issued releases keep their times. The rest are worked out again. Issued ones
that no longer fit are listed in red, each with a new time to accept.

## No cushion

Flights are spaced at exactly the miles you set, as if each one takes off on its time. Nothing is added for early or late
takeoffs, or for errors in our times. That was asked for by the user: early and late takeoffs are the controller's job.
Errors have not been measured yet, so nobody can say how often spacing will hold.

## A flow and arrival metering together

Tick "Also meet arrival times at KDFW" (or KATL). A release must then also fit a landing slot, at
every meter fix and join on the way. Issuing it holds that landing time on the Arrivals page.
Cancelling or missing it gives the time back.

## Simulation

**With no cushion and miles measured at the place,** in the same eight flows: with no errors, no pair is too close and the
mean wait is 15.9 minutes. With speeds up to 2% off, 19.0% are too close, and 8.3% by more than 30 s. The tables below are from
before: a release window, 20 s extra, and spacing along the whole shared route.

**These errors are made up. This compares settings. It is not an accuracy figure.** Eight flows, each
14 overflights and 10 departures from four airports in about two hours, 20 miles in trail over CNTLR,
with 20 s extra spacing. "Too close" is the share of neighbouring pairs with at least one departure that
are more than 1 s short at their worst shared place. Run on 22 December 2026.

| Errors | Releases | Too close | Over 30 s short | Mean wait |
|---|---|---|---|---|
| none | none | 59.2% | 51.7% | 0 min |
| none | ±30 s | 0.0% | 0.0% | 26.7 min |
| none | ±1 min | 0.0% | 0.0% | 32.9 min |
| none | -2/+1 min | 0.0% | 0.0% | 38.8 min |
| takeoff off by up to the window, 1 in 10 leaves 90 s after it | none | 59.2% | 51.7% | 0 min |
| takeoff off by up to the window, 1 in 10 leaves 90 s after it | ±30 s | 0.9% | 0.9% | 27.8 min |
| takeoff off by up to the window, 1 in 10 leaves 90 s after it | ±1 min | 0.9% | 0.9% | 32.4 min |
| takeoff off by up to the window, 1 in 10 leaves 90 s after it | -2/+1 min | 0.9% | 0.9% | 38.2 min |
| same, and speeds up to 2% off | none | 62.2% | 57.1% | 0 min |
| same, and speeds up to 2% off | ±30 s | 5.3% | 1.8% | 28.6 min |
| same, and speeds up to 2% off | ±1 min | 5.3% | 2.7% | 32.6 min |
| same, and speeds up to 2% off | -2/+1 min | 0.9% | 0.9% | 41.1 min |

- With no errors, no pair is too close. In a separate test, pilots who take off anywhere inside the window
  also cause none. The rest comes from missed windows and wrong speeds.
- The scheduler's plans never failed the separate check, and no issued release moved.
- The waits are long because this is nearly all the traffic that 20 miles allows. Two departures in
  a row need 5 minutes: 160 s for the miles, 120 s for the window and 20 s extra.

Run it yourself. 0, 1 or 2 picks the level of error:

```bash
node tools/sim/flowRun.ts 8 0
```

## Known limits

- Climb and cruise speeds are our guesses, so a departure's time over the fix may be minutes out.
- Taxi time is 10 minutes everywhere until you change it.
- The feed does not show which runway a flight will use. Until you enter it, takeoffs from one airport
  are spaced as if they all use one runway.
- The feed does not show the takeoff time. It is worked out from two readings, so it can be about 15 s out.
- An overflight can connect after a release was issued. That is what the warnings are for.
- Arrival metering delays for flights already in the air are not added to their times at a flow's place.
- For about 15 seconds after the page opens, no times are given. Until flights have been seen twice, we
  do not know which way they are going, and a busy stream can look empty.
- Each controller has their own releases until milestone 7. Agree on one person to issue them.

## Checks

A separate checker, which shares no spacing code with the scheduler, flies every plan and measures the miles between
flights. It runs in the tests and on the page ("Release plan: Valid"). It allows 0.2 nm for rounding.

| Case | Where |
|---|---|
| Two airports feeding one flow, busy overflights with few gaps, a flight under a flow and KDFW metering | `packages/engine/test/releases.random.test.ts` |
| Exact fit, one second too small, faster follower, missed release, two rules at once | `packages/engine/test/releases.test.ts` |
| Earliest time against trying every second | `packages/engine/test/releases.random.test.ts` |
| Miles at the place only: identical jets, slow then fast, fast then slow, between two overflights, 30 departures and 3 overflights | `packages/engine/test/miles.test.ts` |
| Stop and go with 30 departures and 3 overflights, and every gap on the ladder | `packages/engine/test/stopgo.test.ts` |
| Moving a departure: 500 random moves never break the spacing. The stream and "room for more" | `packages/engine/test/views.test.ts` |
| Unclear flights, include and exclude, warnings, repeated fix names, changing the miles. Includes a pilot who filed direct and passes about 5 nm from the fix as a departure crosses it | `packages/engine/test/unclear.test.ts` |
| Which flights match, and why | `packages/engine/test/flows.test.ts` |
| Flown to the end, with errors | `tools/sim/flowRun.*.test.ts` |
