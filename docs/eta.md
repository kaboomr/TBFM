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
   A route that changes in flight is read again at the next update. See "After a direct" below.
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

## After a direct

When a controller clears a flight direct, its route becomes where it was at that moment, then the waypoint. The place is
written as fix, radial and distance: `MCN032120` is 120 nm from MCN on the 032 radial.

- **Format.** Two to five characters for the fix, three for the bearing in degrees **magnetic**, three for nautical miles (FAA
  JO 7110.10, chapter 6 section 2).
- **Magnetic to true** (`magnetic.ts`). A VOR uses the variation the FAA publishes for it, which is how its radials are set and can
  be several degrees from today's. Any other fix uses the World Magnetic Model 2025 (NOAA), which matches NOAA's own test values.
  Using the published value for a VOR is our reading, and it has not been checked against a live flight yet. The two can differ by up to
  8 degrees in the Southeast, so the app does not depend on it:
- **The flight's own position is used, not the written one.** Within 20 nm of the start of a direct, or of the line from there, the path
  runs from where the flight really is to the next waypoint. The 20 nm is ours.
- **When it counts.** At the next update, about 15 s after VATSIM shows the new route. Other ETA jumps over 60 s must still last two updates.
- **Arrivals already frozen** keep their landing time if they can still make it, marked "Route changed, landing time kept" when the
  places they cross change.
- **A flight seen only once** has no known direction yet, so its times are a first guess and are never frozen.
- If a flight is sent direct but its flight plan is not changed, the app can only guess from where it is pointing.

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
| Routes outside the US | FAA data only, so it is a straight line to the first point it knows, or from the last. See [flows.md](flows.md) |
| The first miles of a SID | For flows, by the runways in use. The Arrivals page still uses only the part all runways share |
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
| 22 Dec 12:00 to 23 Dec 00:42 UTC | **test** | 684 in 12.7 h | First figures, below |

### 22 December 2026, test set

Measured once, at 01:21 UTC on 23 December, with the code at `bc450f6`. Nothing was changed because of it.
Recordings: every part made on GitHub, which run without a gap over this period. The recording made alongside them was
left out. It had stopped several times, and it repeats the same flights under other ids. That choice was made before the run.

Times in seconds. "Typical" means half the errors were smaller. Negative means we predicted too early.

| What | Flights | Typical | 95% within | Worst | Average | Baseline typical |
|---|---|---|---|---|---|---|
| Takeoff to a fix 15-40 min away, from the real takeoff | 149 | 76 | 277 | 919 | -59 | 300 |
| KATL fix, 10 min out | 37 | 41 | 243 | -319 | 2 | 58 |
| KATL fix, 20 min out | 34 | 64 | 298 | -303 | 2 | 113 |
| KATL landing, 10 min out | 34 | 317 | 482 | -490 | -245 | 427 |
| KATL landing, 20 min out | 33 | 310 | 813 | -821 | -302 | 598 |
| KDFW, everything | 14 or fewer | | | | | Not enough data |

- **20 s extra spacing: not enough data.** 7 pairs at a KATL fix, 19 landing at KATL and 3 at KDFW. It needs 30.
- **±1 minute: does not cover our own error.** 40.3% of flights crossed within 60 s of the prediction (95% interval 32.7-48.3%,
  149 flights), and 17.4% within 20 s. This is the error after a real takeoff. Whether pilots can take off
  within the window was not measured, because nobody was given a release.
- **Where the model is no better than the baseline:** at the KATL fix 10 minutes out its largest errors are bigger (95% within 243 s
  against 147 s, RMSE 90 against 84). At 19 minutes its RMSE and worst error are also bigger (222 against 209, 1153 against 949).
  The typical error is smaller in every row that has a figure.
- **Landing times are about 5 minutes early.** Expected: this scores the straight line from the last STAR point to the airport,
  with no vectors. The Arrivals page adds a join onto final, which was not scored.
- One evening of traffic, not metered, with controllers and pilots changing speeds for their own reasons.

<details>
<summary>Everything the tool printed</summary>

```text
Set: test. 12.7 h recorded, 3033 feed copies, 684 flights.
Errors are predicted minus actual. At least 30 flights are needed for a figure. 4 predictions were not possible.

All flights
  KATL  fix 35-60 nm out  10 min                 model    typical 41, mean 2, MAE 63, RMSE 90, p95 243, worst -319 s (n=37)
                                                 baseline typical 58, mean -59, MAE 67, RMSE 84, p95 147, worst -261 s (n=37)
  KATL  fix 35-60 nm out  19 min                 model    typical 59, mean 34, MAE 109, RMSE 222, p95 308, worst 1153 s (n=35)
                                                 baseline typical 110, mean -49, MAE 131, RMSE 209, p95 367, worst 949 s (n=35)
  KATL  fix 35-60 nm out  20 min                 model    typical 64, mean 2, MAE 81, RMSE 109, p95 298, worst -303 s (n=34)
                                                 baseline typical 113, mean -80, MAE 119, RMSE 150, p95 312, worst -396 s (n=34)
  KATL  fix 35-60 nm out  40 min                 model    not enough data (n=28)
  KATL  fix 35-60 nm out  60 min                 model    not enough data (n=24)
  KATL  landing           10 min                 model    typical 317, mean -245, MAE 253, RMSE 314, p95 482, worst -490 s (n=34)
                                                 baseline typical 427, mean -380, MAE 380, RMSE 405, p95 540, worst -541 s (n=34)
  KATL  landing           19 min                 model    typical 323, mean -298, MAE 314, RMSE 384, p95 724, worst -823 s (n=33)
                                                 baseline typical 583, mean -596, MAE 596, RMSE 614, p95 911, worst -936 s (n=33)
  KATL  landing           20 min                 model    typical 310, mean -302, MAE 321, RMSE 393, p95 813, worst -821 s (n=33)
                                                 baseline typical 598, mean -615, MAE 615, RMSE 634, p95 915, worst -1052 s (n=33)
  KATL  landing           40 min                 model    not enough data (n=29)
  KATL  landing           60 min                 model    not enough data (n=23)
  KDFW  fix 35-60 nm out  10 min                 model    not enough data (n=11)
  KDFW  fix 35-60 nm out  19 min                 model    not enough data (n=12)
  KDFW  fix 35-60 nm out  20 min                 model    not enough data (n=12)
  KDFW  fix 35-60 nm out  40 min                 model    not enough data (n=8)
  KDFW  fix 35-60 nm out  60 min                 model    not enough data (n=6)
  KDFW  landing           10 min                 model    not enough data (n=14)
  KDFW  landing           19 min                 model    not enough data (n=13)
  KDFW  landing           20 min                 model    not enough data (n=13)
  KDFW  landing           40 min                 model    not enough data (n=12)
  KDFW  landing           60 min                 model    not enough data (n=9)

By phase when predicted
  KATL  fix 35-60 nm out  10 min climbing        model    not enough data (n=1)
  KATL  fix 35-60 nm out  10 min descending      model    not enough data (n=19)
  KATL  fix 35-60 nm out  10 min level           model    not enough data (n=17)
  KATL  fix 35-60 nm out  19 min climbing        model    not enough data (n=3)
  KATL  fix 35-60 nm out  19 min descending      model    not enough data (n=6)
  KATL  fix 35-60 nm out  19 min level           model    not enough data (n=25)
  KATL  fix 35-60 nm out  19 min unknown         model    not enough data (n=1)
  KATL  fix 35-60 nm out  20 min climbing        model    not enough data (n=3)
  KATL  fix 35-60 nm out  20 min descending      model    not enough data (n=3)
  KATL  fix 35-60 nm out  20 min level           model    not enough data (n=28)
  KATL  fix 35-60 nm out  40 min climbing        model    not enough data (n=3)
  KATL  fix 35-60 nm out  40 min level           model    not enough data (n=25)
  KATL  fix 35-60 nm out  60 min climbing        model    not enough data (n=8)
  KATL  fix 35-60 nm out  60 min level           model    not enough data (n=16)
  KATL  landing           10 min descending      model    not enough data (n=22)
  KATL  landing           10 min level           model    not enough data (n=12)
  KATL  landing           19 min descending      model    typical 332, mean -314, MAE 330, RMSE 394, p95 724, worst -823 s (n=30)
                                                 baseline typical 591, mean -606, MAE 606, RMSE 625, p95 911, worst -936 s (n=30)
  KATL  landing           19 min level           model    not enough data (n=3)
  KATL  landing           20 min climbing        model    not enough data (n=1)
  KATL  landing           20 min descending      model    not enough data (n=29)
  KATL  landing           20 min level           model    not enough data (n=3)
  KATL  landing           40 min climbing        model    not enough data (n=2)
  KATL  landing           40 min descending      model    not enough data (n=3)
  KATL  landing           40 min level           model    not enough data (n=23)
  KATL  landing           40 min unknown         model    not enough data (n=1)
  KATL  landing           60 min climbing        model    not enough data (n=4)
  KATL  landing           60 min level           model    not enough data (n=19)
  KDFW  fix 35-60 nm out  10 min descending      model    not enough data (n=8)
  KDFW  fix 35-60 nm out  10 min level           model    not enough data (n=3)
  KDFW  fix 35-60 nm out  19 min climbing        model    not enough data (n=1)
  KDFW  fix 35-60 nm out  19 min level           model    not enough data (n=11)
  KDFW  fix 35-60 nm out  20 min climbing        model    not enough data (n=1)
  KDFW  fix 35-60 nm out  20 min level           model    not enough data (n=11)
  KDFW  fix 35-60 nm out  40 min climbing        model    not enough data (n=1)
  KDFW  fix 35-60 nm out  40 min level           model    not enough data (n=7)
  KDFW  fix 35-60 nm out  60 min level           model    not enough data (n=6)
  KDFW  landing           10 min descending      model    not enough data (n=13)
  KDFW  landing           10 min level           model    not enough data (n=1)
  KDFW  landing           19 min descending      model    not enough data (n=12)
  KDFW  landing           19 min level           model    not enough data (n=1)
  KDFW  landing           20 min descending      model    not enough data (n=12)
  KDFW  landing           20 min level           model    not enough data (n=1)
  KDFW  landing           40 min descending      model    not enough data (n=1)
  KDFW  landing           40 min level           model    not enough data (n=9)
  KDFW  landing           40 min unknown         model    not enough data (n=2)
  KDFW  landing           60 min climbing        model    not enough data (n=1)
  KDFW  landing           60 min level           model    not enough data (n=8)

No apparent ATC delay
  KATL  fix 35-60 nm out  10 min                 model    typical 40, mean 11, MAE 56, RMSE 74, p95 160, worst -243 s (n=36)
                                                 baseline typical 58, mean -54, MAE 61, RMSE 73, p95 130, worst -147 s (n=36)
  KATL  fix 35-60 nm out  19 min                 model    typical 58, mean 44, MAE 103, RMSE 219, p95 294, worst 1153 s (n=34)
                                                 baseline typical 110, mean -39, MAE 124, RMSE 202, p95 296, worst 949 s (n=34)
  KATL  fix 35-60 nm out  20 min                 model    typical 58, mean 11, MAE 74, RMSE 97, p95 233, worst -298 s (n=33)
                                                 baseline typical 111, mean -70, MAE 111, RMSE 136, p95 246, worst -312 s (n=33)
  KATL  fix 35-60 nm out  40 min                 model    not enough data (n=28)
  KATL  fix 35-60 nm out  60 min                 model    not enough data (n=24)
  KATL  landing           10 min                 model    not enough data (n=5)
  KATL  landing           19 min                 model    not enough data (n=11)
  KATL  landing           20 min                 model    not enough data (n=11)
  KATL  landing           40 min                 model    not enough data (n=11)
  KATL  landing           60 min                 model    not enough data (n=10)
  KDFW  fix 35-60 nm out  10 min                 model    not enough data (n=11)
  KDFW  fix 35-60 nm out  19 min                 model    not enough data (n=11)
  KDFW  fix 35-60 nm out  20 min                 model    not enough data (n=11)
  KDFW  fix 35-60 nm out  40 min                 model    not enough data (n=8)
  KDFW  fix 35-60 nm out  60 min                 model    not enough data (n=6)
  KDFW  landing           10 min                 model    not enough data (n=4)
  KDFW  landing           19 min                 model    not enough data (n=9)
  KDFW  landing           20 min                 model    not enough data (n=9)
  KDFW  landing           40 min                 model    not enough data (n=11)
  KDFW  landing           60 min                 model    not enough data (n=8)

Take-off to a fix 15-40 min away
  A20N                                           model    not enough data (n=2)
  A21N                                           model    not enough data (n=6)
  A319                                           model    not enough data (n=3)
  A320                                           model    not enough data (n=9)
  A321                                           model    not enough data (n=17)
  A333                                           model    not enough data (n=1)
  A346                                           model    not enough data (n=1)
  A359                                           model    not enough data (n=13)
  B350                                           model    not enough data (n=1)
  B38M                                           model    not enough data (n=5)
  B712                                           model    not enough data (n=1)
  B737                                           model    not enough data (n=4)
  B738                                           model    not enough data (n=10)
  B739                                           model    not enough data (n=5)
  B742                                           model    not enough data (n=3)
  B748                                           model    not enough data (n=2)
  B752                                           model    not enough data (n=25)
  B763                                           model    not enough data (n=2)
  B772                                           model    not enough data (n=3)
  B77L                                           model    not enough data (n=1)
  B77W                                           model    not enough data (n=2)
  B789                                           model    not enough data (n=1)
  BCS3                                           model    not enough data (n=2)
  BE36                                           model    not enough data (n=1)
  C25C                                           model    not enough data (n=1)
  C680                                           model    not enough data (n=1)
  C700                                           model    not enough data (n=2)
  C750                                           model    not enough data (n=2)
  CL60                                           model    not enough data (n=2)
  CRJ9                                           model    not enough data (n=2)
  E145                                           model    not enough data (n=1)
  E55P                                           model    not enough data (n=3)
  E75L                                           model    not enough data (n=4)
  GA7C                                           model    not enough data (n=2)
  GLEX                                           model    not enough data (n=3)
  HDJT                                           model    not enough data (n=2)
  MD11                                           model    not enough data (n=1)
  MD88                                           model    not enough data (n=1)
  PC12                                           model    not enough data (n=2)
  all types                                      model    typical 76, mean -59, MAE 112, RMSE 169, p95 277, worst 919 s (n=149)
                                                 baseline typical 300, mean -285, MAE 300, RMSE 324, p95 462, worst -791 s (n=149)

Error in predicted spacing between neighbours, 20 min out
  KATL fix 35-60 nm out                          model    not enough data (n=7)
  KATL landing                                   model    not enough data (n=19)
  KDFW landing                                   model    not enough data (n=3)

20 s extra spacing: pairs that closed up by no more than 20 s, against the spacing predicted 20 min out
  KATL fix 35-60 nm out                          not enough data (n=7)
  KATL landing                                   not enough data (n=19)
  KDFW landing                                   not enough data (n=3)

Release window: take-off to a fix 15-40 min away, from the real take-off time
  within 20 s either way                         17.4% covered, 95% interval 12.2-24.3% (n=149): DOES NOT HOLD against 95.0%
  within 60 s either way                         40.3% covered, 95% interval 32.7-48.3% (n=149): DOES NOT HOLD against 95.0%
  Whether pilots can take off within the window cannot be measured here: nobody was given a release.
```

</details>
