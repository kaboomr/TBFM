# ETAs: how they are made, and how good they are

**Measured error: none yet.** There are not enough recordings. No accuracy figure may be
quoted until `tools/eval/measure.ts` prints one from test recordings.

For flight simulation only.

## How an ETA is made

One function, `predict`, serves every screen. `predictFromTakeoff` is the same code for a
flight still on the ground, starting at wheels-up, never at the gate.

1. **Route** (`route.ts`). SID, airways, fixes, lat/lon points and STAR are turned into a
   list of points, using FAA NASR data. STAR altitude and speed limits come from the FAA
   CIFP. What cannot be read is skipped and listed as a reason for low confidence.
2. **Where on the route** (`predict.ts`). Within 5 nm of a leg and flying along it: on
   route. Pointing within 4 degrees of a later fix: taken as cleared direct. Otherwise it
   rejoins ahead, marked "Off route".
3. **Height** (`trajectory.ts`). Climb at the rate for its kind of engine, cruise, then a
   3 degree descent bent to meet the STAR limits.
4. **Speed.** Calibrated airspeed or Mach to true airspeed (E8 in
   [equations.md](equations.md)), 250 kt below 10,000 ft, STAR limits, slower near the
   airport, then the FAA approach speed.
5. **Wind** (`wind.ts`). NOAA RAP, updated hourly. The angle between wind and track gives
   groundspeed. Distance divided by groundspeed, added up step by step, gives the time at
   every point.
6. **Correction.** In cruise, the airspeed is worked out from the observed groundspeed and
   the wind here, and kept to the start of descent. In climb and descent the difference
   from the model fades over about 10 minutes. It is not used below 10,000 ft in the climb,
   where the speed is still building.

## What is approximate

| Item | Status |
|---|---|
| Climb rates, climb, cruise and descent speeds | **Our guesses**, one set each for jets, turboprops and pistons, in `config/performance/profiles.json`. Any one type may be well off |
| Approach speed | FAA database, at maximum landing weight. Lighter flights are slower |
| Slowing near the airport | Our guess: 210 kt within 25 nm, 180 within 12, approach speed within 5 |
| Last STAR point to the runway | A straight line to the airport. The runway is not known, and most STARs end in vectors. **Landing ETAs will be too early** when flights are vectored; fix ETAs do not have this problem |
| Earliest and latest times | The same path flown 4-5% faster and 10-15% slower. Ours. They leave out shortcuts, vectors and holding |
| Winds | Real forecast. A pilot's simulator may use other weather, or none |
| Winds outside North America | Not covered. The present groundspeed is kept, and the flight is marked |
| Wind more than 12 hours ahead | The last forecast hour is used |
| Routes outside the US | FAA data only, so the route starts at the first point it knows |
| VATSIM altitude | Taken as pressure altitude |
| Step climbs, reduced speed by ATC, holding | Not modelled |

"No reasons for low confidence" means only that nothing looked wrong. It is not a
measured accuracy.

## How error is measured

```bash
python3 tools/recorder/fetch.py
```

```bash
node tools/eval/measure.ts --set tuning
```

- **Two sets that never mix.** Days run from 12:00 UTC and alternate between tuning and
  test, fixed by the date (`tools/eval/sets.ts`). The profiles may be changed only by
  looking at tuning days. Look at test days only to report a result.
- **What happened:** passing a fix within 3 nm, timed between two reports. Landing is
  passing 200 ft above the field before stopping there. Take-off is passing 80 kt.
- **What is scored:** ETAs 60, 40, 20, 19 and 10 minutes out, for landing and for the last
  STAR point 35-60 nm from KDFW or KATL. It covers the meter fixes, but does
  not use the list of them.
- **What was known then:** only the plan filed at that moment and winds already published.
- **Baseline:** straight-line distance divided by groundspeed. If our model does not
  beat it, that will be said here.
- **"No apparent ATC delay":** flew no more than 5% further than predicted. This catches
  vectors and holds, not speed control.
- **No figure from fewer than 30 flights** (ours). The tool prints "not enough data".

### Do the two margins hold?

Written on 22 December 2026, before any test-day result was seen.

| Margin | What is counted | Rule |
|---|---|---|
| 20 s extra spacing | Neighbours no more than 10 minutes apart at the same fix or airport. How much closer they really were than predicted 20 minutes out | Holds if 95% of pairs close up by no more than 20 s |
| ±1 minute release window | The window is for the pilot's takeoff time. Nobody has been given a release, so **whether pilots can meet it cannot be measured yet**. We can only measure the ETA error after a real takeoff, which the 20 s has to cover, not the window | Shown for 20 s and 60 s. It informs the choice, but does not settle it |

- The result is "holds" or "does not hold" only when the whole 95% interval is on one side of 95%.
  Otherwise it is "undecided". The 95% target is ours.
- These flights were not metered. Controllers and pilots changed speeds for their own reasons, so
  the figures include that.
- One evening is one set of weather and traffic. Several are needed before changing a margin.

**The scoring itself was checked** with 40 synthetic flights that fly exactly as the model
predicts. Errors came out at about 1 s at the fix and 13 s at landing, because landing is
timed 200 ft up. This tests the tool. It says nothing about real accuracy.

## Results

| Date | Set | Flights | Result |
|---|---|---|---|
| 22 Dec 2026 | both | 15 in 0.1 h | Not enough data |
| 22 Dec 2026, 13:40 UTC | tuning | 1 KATL landing in 0.7 h | Not enough data |
