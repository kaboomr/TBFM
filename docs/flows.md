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
- The departure airport is not in the FAA data, or the flight is on the ground elsewhere.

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

## Spacing at the joins

Miles in trail must hold wherever two flights share a route, not only at the flow's place.
From KATL to KCLT, a departure joins the stream from the west at CNTLR, only 47 nm after takeoff
and still climbing. So the scheduler checks each pair along the whole shared route:

- It starts where the routes are within 5 nm and point the same way within 60 degrees.
- It ends 50 nm past the flow's place (adjustable), so a faster flight behind does not close up.
- It leaves out the first and last 40 nm, where approach control spaces traffic.
- At each point it uses each flight's own predicted speed there, climb included.
- It keeps the larger of the flow's miles and the wake minimum directly behind.

Open a flight to see where the tightest point is and how much is spare.

## After a release is issued

- The time never changes on its own.
- It is checked again on every update, about every 15 seconds. If spacing no longer holds, a red
  banner names the other flight and the shortfall, and offers a new time. Only you can accept it.
- If only part of the window still works, it says which part.
- If a flight has not left 1 minute after its window, its slot is freed and it is offered the next one. Nobody else moves.
- After takeoff, the live ETA is used. If it is too close to the one ahead, the page shows how much
  time to lose and about what groundspeed would do it.

There is **no** "ignore changes of 2 minutes or less" rule. At 450 kt, 2 minutes is 15 miles.

## Changing the miles while a flow runs

Use the box beside the flow. Issued releases keep their times. The rest are worked out again. Issued ones
that no longer fit are listed in red, each with a new time to accept.

## The release window

The default is 1 minute early to 1 minute late, and is **still provisional**. We planned to choose
it from measured errors, but there are not enough recordings yet. Each option shows the capacity it loses.
The chance that spacing holds is not shown, for the same reason.

## A flow and arrival metering together

Tick "Also meet arrival times at KDFW" (or KATL). A release must then also fit a landing slot, at
every meter fix and join on the way. Issuing it holds that landing time on the Arrivals page.
Cancelling or missing it gives the time back.

## Simulation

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
flights. It runs in the tests and on the page ("Release plan: Valid"). It allows 0.8 nm, because near an
angled join the miles depend on whose route they are measured along.

| Case | Where |
|---|---|
| Two airports feeding one flow, busy overflights with few gaps, a flight under a flow and KDFW metering | `packages/engine/test/releases.random.test.ts` |
| Exact fit, one second too small, faster follower, missed release, two rules at once | `packages/engine/test/releases.test.ts` |
| Earliest time against trying every second | `packages/engine/test/releases.random.test.ts` |
| Stop and go with 30 departures and 3 overflights, and every gap on the ladder | `packages/engine/test/stopgo.test.ts` |
| Moving a departure: 500 random moves never break the spacing. The stream and "room for more" | `packages/engine/test/views.test.ts` |
| Unclear flights, include and exclude, warnings, repeated fix names, changing the miles. Includes a pilot who filed direct and passes about 5 nm from the fix as a departure crosses it | `packages/engine/test/unclear.test.ts` |
| Which flights match, and why | `packages/engine/test/flows.test.ts` |
| Flown to the end, with errors | `tools/sim/flowRun.*.test.ts` |
