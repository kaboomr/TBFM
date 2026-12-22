# Design

For flight simulation only. Unofficial; not affiliated with the FAA or VATSIM.

**Status:** milestone 3. Section 14 lists decisions made and still open. Equation numbers refer to [equations.md](equations.md).

**Labels:** *Paper* = from the NASA papers. *FAA* = from an FAA source. *Ours* = our
own substitute, never shown as real TBFM behaviour. *Measure* = a temporary value
until our recorder replaces it.

## 1. The idea in brief

1. One prediction gives every flight its time at every point that matters.
2. One scheduler fits flights into those points without breaking any spacing.
   Meter fixes, runways and flow fixes are all the same kind of point.
3. A separate checker, sharing no code with the scheduler, tests the result. If any
   pair is too close, the schedule is shown as **invalid**, naming both flights.
4. Issued and frozen times never move on their own. The app watches whether they
   will still work, and warns.

## 2. Architecture

```
VATSIM feed ─┐                                    ┌─ arrivals timeline and list
FAA nav data ┼─> tracker ─> trajectory ─> scheduler ─> checker ─┼─ flows and releases
NOAA winds  ─┤                    ^                               └─ warnings
Settings    ─┘                    └── measured errors and times (recorder)
```

| Folder | Contents |
|---|---|
| `packages/engine` | Pure functions. No network, DOM or clock; `now` is passed in. Runs in browser and Node |
| `apps/web` | React UI only |
| `tools/navdata` | FAA CIFP and NASR to compact JSON |
| `tools/winds` | NOAA RAP to compact snapshots |
| `tools/performance` | FAA aircraft database to compact JSON |
| `tools/recorder` | Anonymised recordings and replay |
| `tools/eval` | ETA error against what flights did; [eta.md](eta.md) |
| `tools/sim` | Closed-loop simulation |
| `config/airports`, `config/flows` | Settings, each value with `source` and `label` |

The engine is one function: `step(previousState, inputs, now) -> newState`.
Freezes, releases and manual changes live in the state, so the same inputs always
give the same output, replay works, and the engine can move to a server unchanged.

### Data sources, tested 22 December 2026

| Source | Result | Plan |
|---|---|---|
| data.vatsim.net | Allows browser requests from any site. Confirmed in Chromium on the live Pages site | Read directly, at most every 15 s |
| status.vatsim.net | **No CORS header, so a browser cannot read it** | An Action republishes it with the site; the app reads that copy at start-up |
| NOAA RAP | Hourly, all 37 levels from 1000 to 100 mb | An Action publishes snapshots. Wind and temperature are about 4 MB per forecast hour using byte ranges |
| FAA CIFP and NASR, 24 Dec 2026 | Both available. CIFP is not copyrighted | Build script |
| FAA aircraft database | 388 types: approach speed for 385, wake category for all | Use, except its column of BADA names |
| NASA TBFM recording | Not in `data/`; data.nasa.gov refused the download | Carry on without it, as you said |

One feed snapshot had positions up to about 95 s old while most were seconds old,
so each aircraft must be moved forward from its own `last_updated`.

The FAA text-format NASR files are due to end with this cycle, so we use the CSV
ones. CIFP users agree to pass on FAA error notices; the README will link to them.

## 3. Data model

```ts
type Sec = number;                    // UTC epoch seconds. All engine times

interface ConstraintPoint {
  id: string;
  kind: 'meterFix' | 'runway' | 'flowFix' | 'flowLine' | 'departureRunway';
  members: string[];                  // several fixes can be one point (SITTH + JJEDI)
  streams: Stream[];                  // default: one stream holding everything
  rules: Rule[];                      // distance, wake, time, rate, blocked
}

interface Prediction {                // from the one prediction path
  flightId: string;                   // hash of callsign + logon time
  crossings: { pointId: string; eta: Sec; earliest: Sec; latest: Sec;
               groundspeedKt: number; sigmaSec: number }[];
  confidence: 'high' | 'medium' | 'low';
  reasons: string[];
}

interface Slot {
  flightId: string; pointId: string; sta: Sec;
  state: 'proposed' | 'sequenceFrozen' | 'frozen' | 'issued' | 'crossed';
  setBy: { rule: string; leaderId?: string };   // "why this time?"
}

interface Release {
  flightId: string; readyAt: Sec; taxiSec: Sec;
  wheelsUp: Sec; earlySec: number; lateSec: number;
  state: 'planned' | 'issued' | 'airborne' | 'missed' | 'cancelled';
}

interface Sourced<T> { value: T; label: Label; source: string; sampleCount?: number }
```

Names and CIDs are dropped when the feed is parsed and never enter the engine.

**Delay = STA − ETA** everywhere. Positive means the flight must lose time.

## 4. Prediction

1. **Position now.** Move the last report along its track to `now`. Get track and
   vertical speed from successive reports, smoothed.
2. **Path.** Parse the route: airways, SIDs, STARs, direct legs, lat/lon and oceanic
   points; ignore speed and level changes such as `N0482F430`. If part fails, go
   direct for that part and lower confidence.
3. **Profile.** Climb, cruise, descent; STAR limits; 250 kt below 10,000 ft. No
   thrust or drag.
4. **Time.** Convert CAS or Mach to TAS (E8), add wind, and sum distance divided by
   groundspeed along the path, in seconds.
5. **Correction.** In steady cruise, scale predicted groundspeed towards observed.
   The limits come from our recordings, not from other tools. The correction fades
   out through descent, where cruise error says little.
6. **Smoothing.** Small changes are averaged. A large, lasting change (reroute,
   hold, shortcut) is accepted at once and flagged.

**Earliest and latest times** come from flying the same profile at the type's
fastest and slowest sensible speeds. Speed can absorb
`3600 * D * (1/V_slow − 1/V_nominal)` seconds over D nm: 154 s over 100 nm at 250
instead of 280 kt. Beyond that comes an allowance for vectoring, and beyond that the
flight is flagged **needs hold**. These allowances are ours.

**Confidence** uses the ETA error we have measured for that time-to-go and flight
phase, made worse by stale data, off-route flight, a poor route or an unknown type.
Until measured, the screen says "not yet measured".

## 5. One scheduler for both features

Each flight is a **chain** of points joined by links:

| Flight | Chain |
|---|---|
| Arrival | meter fix → runway |
| Departure in a flow | departure runway → flow fix |
| Departure to a metered airport, through a flow | departure runway → flow fix → meter fix → runway |

Each link has a shortest time and the extra delay it can absorb. From meter fix to
runway that is T_t and dTmax. From takeoff to a flow fix the extra is **zero**: any
delay is taken on the ground.

### Finding a time

For a new flight and those already placed, every rule becomes a set of
**forbidden times** at its point:

| Rule | Times forbidden to the new flight |
|---|---|
| Spacing from a placed flight at time *t* | later than *t − gap(new, placed)* and earlier than *t + gap(placed, new)* |
| Blocked period *a* to *b* | from *a* until just before *b* |
| At most N in any W seconds | for each N placed flights in a row, first at *p*, last at *q*, with *q − p < W*: later than *q − W* and earlier than *p + W* |

Then:

1. At the first point, possible times are everything from the earliest time on,
   minus forbidden times.
2. Move these along the link (add its shortest to longest time) and remove the next
   point's forbidden times. Repeat to the end.
3. Take the earliest time left at the last point and work back, choosing the
   earliest matching time at each earlier point.

This looks at the flight ahead **and** the one behind, all points and all rules at
once. It finds the exact earliest time, so no gap is wasted, and it cannot produce
a fix time that makes the runway time impossible. It checks against every placed
flight, not only neighbours, because a small aircraft two places behind a heavy may
still need more room.

**Difference from the papers (ours):** Wong finds the same time by repeatedly
pushing and rechecking. I will code that version too, for tests only, and require
both to agree.

If no time exists, for example between frozen flights, the flight is reported as
**unschedulable** with the reason. It is never squeezed in.

### Arrivals

Order follows PAFCFS (*Paper*): take the next flight at each meter fix, and
schedule the one with the earliest possible runway time. Two additions:

- A flight cannot pass one ahead of it at the same meter fix unless a controller
  asks. It also cannot pass one from the same fix to the same runway.
- Runways: pick the earliest; just before freezing, try each eligible runway and
  switch only if the sum of all runway STAs falls by more than a threshold (*Paper*,
  threshold *ours*).

Priority: crossed, manual, frozen, then the rest. Ties break by ETA, then flight ID.

When delay is over dTmax the excess goes back to the meter fix (eqs. 11-12). The
starting dTmax is 60 s per fix (*ours*: the paper's best value for a 90 s crossing
error), replaced once we measure ours.

### Flows

1. Airborne matching flights are placed first, at their ETAs. If two are already too
   close, that is flagged, not hidden.
2. Issued releases are placed next and do not move.
3. Remaining departures from **all** airports go in one list, by earliest crossing
   time. The method above gives each a wheels-up time.

A time is only ever wheels-up. Ready time plus taxi time gives the earliest one.

Taxi default: 10 minutes everywhere (*ours, a guess; measure*).

Built in milestone 5, with two changes. A flight that is not ready holds no slot. And spacing is checked
along the whole route that two flights share, not only at the flow fix. See [flows.md](flows.md).

### As built in milestone 4

| Part | File | What is ours |
|---|---|---|
| Places to space at | `network.ts` | All. Found from the FAA data, see [meter-fixes.md](meter-fixes.md) |
| Which places a flight crosses | `match.ts` | All. By name, then by position |
| Gaps | `gaps.ts` | At a fix, the slower of the two speeds is used |
| Exact earliest time | `solve.ts` | The method. Wong's push and recheck gives the same times in 1,500 random cases |
| Order, freezes, runways | `schedule.ts` | See the choices in section 14 |
| Final check | `check.ts` | Shares no code with the scheduler |
| ETA smoothing | `smooth.ts` | An update moves an ETA by 30% of the change. A jump over 60 s must last two updates, unless the route in the flight plan changed |

The app gives no time to a flight more than 3 hours out. For arrivals, the scheduler never plans one
flight to pass another on a leg they share, or at a fix, unless a controller asks.

## 6. Spacing formulas

**Miles in trail, at meter fixes and flow fixes** (seconds between crossings):

    gap >= 3600 * S / min(Vl, Vf)
    gap >= 3600 * (S / Vl + d * (1/Vl − 1/Vf))        when Vf > Vl

This assumes constant speeds, which is wrong for a departure still climbing at the
fix. So the checker also flies both predicted profiles past the fix and measures
the smallest distance between them. For a flow, nothing before the fix is checked: flights may be closer on
the way to it ([flows.md](flows.md)).

**Runway** (seconds between landings):

    gap = 3600 * (max(wake distance, radar minimum) + distance buffer) / V_follower + occupancy buffer

- Wake distances: JO 7110.65BB para 5-5-4h, checked on faa.gov. Radar minimum: 3 nm
  by default; 2.5 can be selected.
- V_follower starts from the FAA database. Those speeds are at maximum landing
  weight, so VATSIM flights may be slower and need more time. Measured speeds
  replace them.
- Unknown types get the largest plausible wake spacing, ahead and behind.
- The occupancy buffer is added on top, as Wong does. Default 0.

**Meter fix default: 5 nm**, the paper's minimum. Real values are not public. Behind
a super (A388) it rises to the wake distance in para 5-5-4, up to 8 nm.

**Acceptance rate**: N = rate × window / 60, rounded down, in **any** window.

- Wong's 30-second bins can let 21 flights into a 10-minute window that allows 20
  (shown in equations.md 8.4). The forbidden-time rule above is exact, so it never
  can. Every schedule also passes Wong's bin test.
- Rounding down never exceeds the rate but costs a little: KATL 110/h becomes 27 per
  15 minutes, or 108/h. Wong's way, putting the extras at the start of each hour,
  was disliked by controllers. The screen shows the effective rate.
- Landed flights keep counting. After a rate cut, frozen flights may already exceed
  it. That is shown, and only unfrozen flights move.

## 7. Buffers and the release window

**No longer used for flows.** The user decided on no cushion on 22 December 2026. The engine can still do this, and the numbers stay as a record.

A flight that is early eats into the gap ahead; one that is late, the gap behind. So
the buffer depends on **both** flights in the pair:

    buffer = (how late the leader may be) + (how early the follower may be) + prediction error

Window terms apply only to flights not yet airborne. At 20 miles in trail and
450 kt:

| Leader → follower | Window buffer | Total gap | Rate |
|---|---|---|---|
| airborne → airborne | 0 s | 160 s | 22/h |
| airborne → departure | 120 s | 280 s | 13/h |
| departure → airborne | 60 s | 220 s | 16/h |
| **departure → departure** | **180 s** | **340 s** | **11/h** |
| same, with a ±30 s window | 60 s | 220 s | 16/h |

Fully covering the FAA window (2 minutes early, 1 late; JO 7110.65BB para 11-1-2)
halves the rate between two departures. That is the main trade-off in this feature.

The controller picks the window, and **the lost capacity is shown beside each option**.
For two departures in a row, same example, compared with no window buffer (22.5/h):

| Option | Window buffer | Total gap | Rate | Capacity lost |
|---|---|---|---|---|
| ±30 s, fully covered | 60 s | 220 s | 16.4/h | 27% |
| **±1 min, fully covered (provisional default)** | 120 s | 280 s | 12.9/h | 43% |
| FAA −2/+1 min, half covered | 90 s | 250 s | 14.4/h | 36%, and some pairs too close |
| FAA −2/+1 min, fully covered | 180 s | 340 s | 10.6/h | 53% |

The app works these out from the actual rule and speeds. Gaps next to overflights cost
less, as in the first table.

The app shows the chance spacing will hold, using the window and our measured
errors. No percentage is shown until errors have been measured.

Buffers are added to the minimum and shown separately, with the delay they cost.

## 8. Freezing and changes

| Event | What happens |
|---|---|
| Meter fix 24 min away (19 + 5) | Sequence frozen (*Paper*: 5 is added to 19) |
| Meter fix 19 min away | STA and runway frozen (*Paper*) |
| Release issued | Frozen at once |
| Frozen time no longer works | Warning only. The controller decides what to do |
| Rate, runway or spacing change | Unfrozen flights move. The app lists frozen flights that no longer fit; a controller chooses which to move |
| Manual change breaks spacing | Names the pair and shortfall; needs confirmation; stays marked; logged |
| Late arrival or pop-up | Fits around frozen flights |

*Differs from Wong:* there, a rate change moves frozen STAs. Yours must not, so we
ask first.

## 9. How each cause of stacks is handled

| # | Cause | Design | Test |
|---|---|---|---|
| 1 | Inaccurate ETAs | One prediction path; wind; measured error by time-to-go; confidence per flight; error added to buffers | ETA report against the simple baseline; error in spacing **between neighbours** |
| 2 | Spacing at only the runway or only the fix | Both points and the link are solved together | Property tests at every point; the "860 > 660" case in equations.md |
| 3 | Streams sharing a fix | Everything over a fix is one stream by default (*ours*; real TBFM can separate them). Fixes at one place share one point | Mixed jets and props; SITTH with JJEDI |
| 4 | Times nobody can meet | STA never before earliest time; delay split into speed, vector, hold | STA >= earliest for every flight; the hold flag appears |
| 5 | Times that keep moving | Smoothing; freezes; changes need a controller | Noisy ETAs never move a frozen time |
| 6 | Pop-ups and reconnects | Pop-ups fit around frozen flights. A returning flight gets its old slot only if still free and reachable. The slot is held 5 min (*ours*) | Disconnect, reconnect and teleport cases |
| 7 | Flights missing from the schedule | A permanent "unscheduled" panel with the reason and best-guess time. One click reserves a slot. Low-confidence flights are still scheduled | Bad route, no plan, unknown type, wrong STAR |
| 8 | Flights missing their times | Every update compares live ETAs pair by pair and warns with both callsigns | Late flight, sped-up overflight, missed release |
| 9 | Different schedules per controller | "Single controller only" until milestone 7, then one server schedule | Two clients always see the same version |

**Failures listed in tbfm-build-data.pdf section 3a**, used only as test cases:

| Failure | Test |
|---|---|
| Times recomputed on every update | Frozen times are identical after 100 noisy updates |
| Fixed slots never rechecked | A late airborne flight triggers a warning within one update |
| Different pages, different inputs | Every view reads the same `Prediction` |
| Gate time read as wheels-up | `Release` has only a wheels-up time, plus separate taxi time |
| Wrong climb tables | Climb error is reported by type; climbs come from our recordings |

**The checker** runs after every update on every pair at every point, including
unscheduled flights at their predicted times. It has two results:

- **Schedule valid:** the planned times are correctly spaced.
- **Live spacing:** the flights are actually going to be spaced.

A valid schedule with bad live spacing is exactly how stacks form, so both are
always on screen.

## 10. Odd VATSIM behaviour

| Problem | Handling |
|---|---|
| Teleport, pause, time compression | Impossible movement between reports. Lower confidence; hold the last good ETA briefly |
| Changed flight plan | New `revision_id`: rebuild the path. A frozen flight keeps its time and gets a warning if it no longer works |
| Wrong TAS or altitude | Compare with observed speed and the type's limits |
| Holding | Repeated turning near one place: show "holding", stop trusting the ETA |
| Go-around, diversion | Climbing or leaving the airport below pattern height: free the slot, treat as a pop-up |
| VFR or pattern traffic | Listed as unscheduled, not metered |
| Prefiled plans | Shown as demand; no slot until a ready time is entered (*Paper*: Wong does the same) |
| Stale feed | Age always shown. After 60 s (*ours*), a warning and no new freezes or releases |

A flight that causes an error is moved to the unscheduled panel with the reason. The
rest of the schedule carries on.

## 11. Real TBFM inputs and what we use

| Real TBFM input | VATSIM substitute |
|---|---|
| Flight plans | VATSIM feed |
| Radar track, 4-12 s | VATSIM positions, about every 15 s |
| Vertical speed, ground track | Worked out from successive positions |
| Airspeed or Mach | **None available**; estimated from groundspeed and wind |
| Winds | NOAA RAP. A pilot's simulator may use different weather |
| Aircraft performance tables | FAA approach speeds plus our recordings |
| Aircraft weight, thrust, drag | **None available** |
| Meter fixes, streams, adaptation | Our choice from FAA STARs; [meter-fixes.md](meter-fixes.md) |
| Meter fix to runway times | *Measure* |
| Acceptance rates | FAA pages for KATL. KDFW 114/102 is old and marked unverified |
| Rate window | KDFW 10 min (*Paper*). KATL 15 min (*ours*) |
| Freeze horizons | 19 and 5 min (*Paper*, typical values) |
| Wake categories and distances | FAA database and JO 7110.65BB |
| Departure ready time | Controller enters it |
| Taxi times, taxi and takeoff detection | *Measure*; position and groundspeed |
| Controller clearances | **None available**; seen only when the flight changes course |

## 12. Shared schedule

One engine must run in one place, and everyone sees its result.

| | A. Cloudflare Worker + Durable Object | B. Small always-on server | C. Hosted database, one browser leads |
|---|---|---|---|
| How | One object runs the engine every 15 s and pushes updates | The same engine in Node, on a rented server or your PC | One controller's browser computes and writes; others read |
| Cost | Free plan should fit | Usually a few dollars a month (not priced), or a PC left on | Free plan likely (not checked) |
| Setup | One account, one deploy command | Server, updates, HTTPS, monitoring | One account, access rules |
| Sign-in | VATSIM Connect; secret stays on the server | Same | Harder to do safely without a server |
| If it fails | Everyone sees the last schedule, marked with its age | Same, until someone restarts it | If the leader's tab sleeps, the schedule stops. Two leaders could write conflicting schedules |
| Main risk | Close to the free limit | Upkeep | Can cause the very problem we want to prevent |

**Recommendation: A.** A Durable Object handles one request at a time, so two
controllers cannot take the same slot.

Free-plan check, from Cloudflare's documentation on 22 Dec 2026: one object running
all day uses 128 MB × 86,400 s = 10,800 GB-s, and the limit is 13,000. Updates every
15 s use 5,760 of 100,000 daily requests. **Only one object fits**, so all airports
and flows share it. **Before we commit**, I will run
the real engine in Cloudflare's local simulator, which needs no account, and count its
CPU time, memory, requests and messages under recorded traffic. The simulator does not
measure billed usage, so the last step is a trial on a real account. I will ask first.

**Sign-in.** VATSIM requires your organisation to be registered and approved before
VATSIM Connect works in production. That may take time, so consider applying during
milestone 4 or 5. Until then, single-use invite codes can name each controller.

**Permissions.** Anyone can view. Listed controllers can change. Each change records
who, when, before and after. Requests carry the version they were based on; if it
is out of date, they are refused and the screen refreshes.

**In an outage** the app never computes a schedule of its own to fill in. It shows
the last one with its age and turns off releases.

No account is needed until milestone 7, and I will ask first.

## 13. Testing and milestones

**Most important tests**

- Thousands of random rushes on both airports: spacing and rate always hold,
  checked by the independent checker.
- Every release compared with a brute-force search for the earliest valid time.
- Closed-loop simulation: flights with realistic errors try to meet their times.
  Reports stacks and achieved miles at each error level, against no metering.
- TP's published benchmark (280 s mean delay), kept apart from our own results.
- Every stack found becomes a permanent test.

**Recorder.** Keeps only flights near KDFW, KATL and ZTL. Names, CIDs and remarks
are removed; callsigns become random IDs. Tuning and testing use different days.

| # | You will see |
|---|---|
| 2 | Live KDFW arrivals with simple ETAs on Pages, and the recorder running |
| 3 | Routes, winds and climb model, with measured error against the baseline |
| 4 | KDFW metering, then KATL by config only; spacing tests and simulation passing |
| 5 | Flows and releases in ZTL |
| 6 | Timelines, flow builder, map, live warnings |
| 7 | Shared schedule |
| 8 | Accuracy and spacing report; finished docs |

**Main risks**

- **Few recordings of some types.** Climb times will be weak for rare aircraft. The
  screen shows the sample count.
- **Quiet traffic.** One check found 3 flights filed to KDFW and 6 to KATL (11:00
  UTC). Record during US evenings and events, or accuracy figures will take weeks.
- **Vectors to final.** Most DFW STARs end in vectors, so time to the runway varies
  with the controller. This may limit runway ETA accuracy more than anything else.

## 14. Decisions

Made on 22 December 2026:

| Topic | Decision |
|---|---|
| N_pc and TP Fig. 3e | See "Please check" in [equations.md](equations.md) |
| Release window | **None.** Flows are spaced at exactly the miles set. Early and late takeoffs are for the controller |
| Shared schedule | Plan on Cloudflare (option A). Create nothing yet; prototype its usage first |
| GitHub Pages | On |
| Meter fixes | Approved, including those moved to the joins, such as SEEVR. Editable in the airport files |
| KDFW rate | 85 an hour, 76 in IMC. Editable, and marked as an assumption |
| Joins | All transitions of a STAR are one sequence where they join. SMAWG is the south-west KATL fix. SITTH and JJEDI are one place |
| Use of STARs | The landing direction in use chooses them. HOBTT and JJEDI are west only; GNDLF and SITTH are east only |
| Extra spacing for ETA error | 20 s between every pair at both airports, **provisional** and adjustable. It comes from simulations with made-up errors. Revisit when real errors are measured |


Chosen while building milestone 3, without asking. Say if you want any changed:

| Choice | Why |
|---|---|
| Each STAR and SID uses only the part shared by all runways | The runway is not in the feed. Guessing it could put a flight on the wrong path |
| Airways and STARs from NASR, altitude and speed limits from CIFP | The CIFP leaves out some DFW STARs, such as WILBR1 |
| Winds on a 1 degree grid, 14 levels, 0.6 MB | Within about 2 m/s of the NOAA global model, and small enough to load quickly. The hourly run publishes the site again |
| If NOAA fails, the last winds stay up with their time | Old winds, clearly marked, beat none |
| Climb and speed profiles by engine kind, not by type | No public table that we may use covers types. Recordings will replace them |
| Unknown types fly as a jet, and are marked | Most airline traffic is jets |
| Smoothing of ETAs is left to milestone 4 | It matters once times are frozen, and hides errors we want to measure now |
| Confidence shows reasons, not high, medium or low | Levels need measured errors |
| Tuning and test days alternate at 12:00 UTC, by date alone | Nobody can move a day after seeing its result |

Chosen while building milestone 4, without asking. Say if you want any changed:

| Choice | Why |
|---|---|
| KDFW lands on three runways by default, at 85 an hour (76 in IMC) | **Assumption.** No current published rate was found. It is three quarters of an undated four-runway rate |
| Unknown wake category: 10 nm ahead and behind | The FAA's own text for unknown types. Safe, but costly |
| 5 nm at fixes, 3 nm at joins inside 30 nm | The smallest value in the NASA paper, and the terminal radar minimum |
| Change of direction: no landings for 5 minutes, and the lower of the two rates until it is over | Flights must not meet head-on. Real practice varies |
| A flight changes runway only to land 30 s sooner, or 5 minutes sooner once its order is frozen | Stops needless changes, but a closed runway is left |
| A frozen flight with a new route keeps its landing time if it can | Others are planned around it |
| A pop-up that needs more delay than half its time left is marked "large delay" | It cannot lose that much by slowing |
| The schedule is saved in the browser, and used again if under 5 minutes old | A reload must not move frozen times |
| A change by hand that breaks a rule shows what it breaks first | The controller decides |

Decided for milestone 5:

| Topic | Decision |
|---|---|
| Missed slots | The slot is freed, and the flight is offered the next one |
| Flights that cannot be delayed | Placed first |
| Small changes | No "ignore 2 minutes or less" rule. An issued release is kept only while spacing holds, and a warning shows when it does not |
| Where spacing holds | At the flow's place, and for 50 nm past it. Before it, flights may be closer. Replaces "everywhere the routes are shared, joins included". Decided by the user, 22 December 2026 |

Chosen while building milestone 5, without asking. Say if you want any changed:

| Choice | Why |
|---|---|
| Flights that are not ready see the next free time but hold nothing | Parked flights with nobody ready would block the flow |
| Spacing also holds 50 nm past the flow's place | A faster flight behind would close up. PROMPT.md asks for it. The distance is ours |
| No miles in trail within 40 nm of either airport | Approach control spaces traffic there |
| No extra seconds between flights in a flow | Decided by the user. Arrivals keep their own 20 s |
| Takeoffs from one airport count as one runway until you enter it | The feed does not show the runway. Safe, but costs time |
| 60 s between takeoffs with no wake rule, and 180 s behind an unknown type | Ours. The other takeoff times are FAA, JO 7110.65BB para 3-9-6 |
| A release counts as missed 2 minutes after its time | The feed updates every 15 s, so a takeoff shows late |
| An issued release is flagged once it is over 20 s short | Predictions move a little at every update. Never used for planning |
| A flight that seems to skip a filed fix is listed as unclear | It must not disappear from a flow because of our guess |
| No times until flights have been seen twice | Before that, a full stream can look empty |

Changed after review of milestone 5:

| Topic | Decision |
|---|---|
| Unclear flights in the air | Space is kept within 10 nm of the place (adjustable) until a controller includes or excludes them |
| Unclear flights that no space is kept for | A warning on each release they could conflict with |
| A fix name with more than one place | The controller chooses. It is never picked silently |
| Miles in trail | Can be changed while the flow runs. Issued times stay |

Chosen while building milestone 6, without asking. Say if you want any changed:

| Choice | Why |
|---|---|
| Colour on the timeline follows how a delay can be lost, not only its size | 4 minutes is easy far out and a hold close in |
| Miles can be raised above the airport file but not lowered | Our starting values are published minimums |
| New spacing or freeze settings never move a frozen flight | They are listed as broken |
| Times shown to the second. 10 seconds is an option | The rounding in the FAA overview is from 2015, and we inferred it. Checks always use exact times |
| Releasing or moving a flight on the ladder happens at once if the time fits, with an Undo for 30 s. A time that does not fit is refused | Asked for by the user |
| The ladder runs on wheels-up time from one airport, not time over the place | Corrected by the user: a call for release is about when the wheels leave the ground |
| **The app says what is wrong and stops there.** No other time, speed, vector or hold is offered, and no button applies a fix. Green gaps, stop and go and the next available release stay, because the controller asks for them | Decided by the user on 23 December 2026: fixing it is the controller's job |
| Releases in other flows are shown in grey, because they block the runway | The breaks they leave looked like mistakes |
| A flow named after its destination is renamed when that changes | "KDFW over BLH" stayed on a flow to KSFO |
| Departure runways: the controller, then ATIS, then takeoffs seen, then wind | From most to least certain. The menu says which one is used |
| Airports abroad from OurAirports | Public domain. The FAA lists only US airports and some neighbours |
| Only flying and released flights are on the ladder | Asked for by the user. Slots that are only held can still move |
| "All" on the ladder shows each departure at its own takeoff time | Asked for by the user. Lining flights up by the place would show times that are not releases |
| The first load bar is only what is left of the quarter hour | Flights that have landed are gone from the data |
| No map service | Free, works offline, and tells nobody what you look at |
| Traffic is read every 16.5 s, not 15 s | VATSIM's servers keep each copy for 15 s, so asking every 15 s often got the same copy twice |
