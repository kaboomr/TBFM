# Build: a TBFM-style metering and departure release web app for VATSIM

## First step: get the source papers
If docs/sources/ does not contain these two PDFs, download them there before
planning. If a download fails, give me the links and wait. Do not work from
memory.
- wong-2000.pdf:
  https://ntrs.nasa.gov/api/citations/20010039032/downloads/20010039032.pdf
- tp-2014-218302.pdf:
  https://ntrs.nasa.gov/api/citations/20140010277/downloads/20140010277.pdf

## Goal
Build an open-source web app for virtual controllers, using live VATSIM
traffic, with two equally important core features:

1. ARRIVAL METERING: for each arrival to an airport, show ETA, STA, delay,
   sequence, meter fix and runway.
2. FLOWS AND DEPARTURE RELEASES: a controller sets a miles-in-trail rule for
   flights to a destination, through an airspace, over a fix. The app gives
   each departure a release time that places it in a gap, correctly spaced from
   overflights and other departures.

Arrival metering airports for v1: KDFW first, then KATL. First flow airspace:
ZTL. Flow destinations and fixes can be anywhere in the US.

This is for flight simulation only. Say so in the README and the app footer.
State that it is unofficial and not affiliated with the FAA or VATSIM. Do not
use their logos.

## The main problem to solve: wrong times that cause stacks
This is a clean, original build. I have used the existing VATSIM metering tools
and they do not work well. Do not use them (vTBFM, VATFLOW, VATUSA OIS or
similar) as a model for code, features, layout or algorithms, and do not read
their source. Design from the NASA papers and this prompt.

Their times are wrong, and flights that follow them end up stacked: bunched
together at the same fix or on final. If flights meet the times this app gives,
they must be properly spaced. This matters more than anything else.

Guard against each of these possible causes:
1. Inaccurate ETAs. Errors that differ between flights destroy the spacing.
   Measure ETA error and show confidence for each flight.
2. Spacing applied at the runway but not at the meter fix, or the reverse. Both
   must hold, along with the transition time between them.
3. Separate streams over the same fix getting the same time. Real TBFM can
   treat streams as independent. Make this configurable, but by default space
   ALL arrivals over a meter fix together, and label that as our choice.
4. Times nobody can meet. Never give an STA before the earliest achievable
   time. Estimate how much delay can be absorbed by speed, then by vectoring,
   and flag flights that will need holding.
5. Times that keep moving. Smooth ETAs, freeze STAs, and never move a frozen
   STA without a clear warning.
6. Pop-ups and reconnecting pilots given slots that are already taken.
7. Flights missing from the schedule because of a bad flight plan. Show any
   unscheduled flight prominently, since it can still cause a stack.
8. Flights not meeting their times. Track this live, and warn when predicted
   spacing falls below the minimum, naming both flights.
9. Controllers seeing different schedules. See "Shared schedule".

In docs/design.md, show how the design handles each cause and how it is tested.
The failure causes in section 3a of docs/tbfm-build-data.pdf are also useful as
test cases.

## Source of truth
Read these before planning:
- docs/sources/: Wong 2000 ("The Dynamic Planner") and NASA/TP-2014-218302
- docs/tbfm-build-data.pdf: airport, airspace, performance, wind and VATSIM data
- docs/tbfm-reference.pdf: general TBFM reference

Order of authority: this file, then the NASA PDFs, then tbfm-build-data.pdf,
then tbfm-reference.pdf. All of them override your memory.

Rules:
- Respect the labels: DOCUMENTED, INFERRED, SUBSTITUTE, CONFLICT, NOT PUBLIC,
  NOT FOUND.
- Where sources conflict, pick one, make it configurable and record why.
- Where something isn't public, design a reasonable substitute and label it as
  ours. Never present a VATSIM approximation as real TBFM behaviour.
- Do not invent equations, airport data or citations.
- Every algorithm function gets a comment naming the source section it
  implements, or "VATSIM approximation" with the reason.

### Known errors in tbfm-reference.pdf
- It says Wong 2000 could not be retrieved. It is available. Use its
  acceptance-rate method, not 3600/R spacing.
- It gives delay with both signs. Use delay = STA - ETA everywhere.
- It recommends thrust/drag equations E1-E7. VATSIM has no mass, thrust or drag
  data, so use a kinematic speed-profile model. Keep E8 for CAS to TAS.
- Its step S8 can move a meter fix time without rechecking the runway time. Add
  that check.
- Its equations S1-S18 were rebuilt from surrounding text. Verify each against
  the page images before coding it.

### Known errors in tbfm-build-data.pdf
- Its faster-follower formula S_fix >= S + d*(1 - Vl/Vf) under-spaces when the
  gap is measured as the leader crosses the fix. Use the formula in this file.
- Its flat 30 s spacing buffer does not cover the release window. Ignore it.
- Its "15 min bins" for acceptance rate is wrong. Use 30-second bins and a
  sliding window.
- Its wind levels (500-150 mb, eastern US) miss the lower levels needed for
  climb and descent, and do not clearly cover Dallas.
- Do not apply "ERAM tables minus 20-45% distance". Calibrate climbs from our
  own recordings.
- Values taken from vTBFM or OIS (780 s taxi, 0.85-1.15 groundspeed limits,
  15 s steps, filed departure + 10 min) are not evidence. Choose our own, label
  them as assumptions, and replace them with measurements.
- Treat its STAR values as unverified. Some are from 2016.
- Its Dallas rates of 114/102 come from an undated source. Make them editable
  defaults and mark them as unverified on screen.
- JO 7110.126B was cancelled on 22 January 2026. Use the on-approach wake table
  in JO 7110.65BB para 5-5-4.
- It says not to implement TP-2014 or Wong until they are transcribed. Do the
  transcription in milestone 1.

## Before writing code
1. View the relevant pages of both NASA PDFs as images, because text extraction
   garbles them. Write docs/equations.md with every equation, table and worked
   example we use, with page numbers. Mark anything you cannot read clearly and
   ask me to check it.
2. Write docs/design.md: architecture, data model, formulas with units,
   assumptions, how each cause of stacks is handled, how both core features
   share one engine, and a table mapping each real TBFM input to its VATSIM
   substitute (or "none available").
3. If data/tbfm-swim-20191101.zip exists, inspect it and report its airports,
   times and fields. It may contain real TBFM output to compare with. Keep it
   out of git. If it is missing, carry on without it.
4. Stop and show me the plan. Ask only about decisions that change the design.

## Stack and architecture
- TypeScript (strict), Vite, React, Vitest.
- Start as a static site on GitHub Pages. No secrets in the repository.
- packages/engine: pure functions, no network, no DOM, no direct clock reads.
  Pass the current time in. It must run in both the browser and Node, so the
  same engine can run on a server.
- apps/web: UI only.
- Treat meter fixes, runways and flow fixes as one general type, "constraint
  point", so arrival metering and flows use the same engine. A flight must meet
  every constraint that applies to it.
- Airport and flow settings live in config files. Adding an airport must need
  only a new config file, not engine changes.
- Test each data source for browser CORS before relying on it. If one is
  blocked, use a scheduled GitHub Action to publish a static JSON snapshot.

## Shared schedule
In a static app each browser would compute its own freezes, release times and
manual changes, so controllers could work to different times and cause stacks.
- Until a shared schedule exists, label the app "single controller only".
- In design.md, compare 2-3 free or low-cost ways to run the engine once and
  send one schedule to every viewer. Cover cost, setup effort, controller
  sign-in and what happens if it goes down. Recommend one. Ask me before
  creating any account or service.
- Only authorised controllers may change the schedule. Everyone else can view.
  Log every manual change.

## Data
1. Traffic: https://data.vatsim.net/v3/vatsim-data.json
   - Get the current URL from https://status.vatsim.net/status.json at start-up.
   - No auth. Regenerates about every 15 s, so never poll faster than that.
   - Useful pilot fields: callsign, latitude, longitude, altitude, groundspeed,
     heading, last_updated, and flight_plan (aircraft_short, departure,
     arrival, cruise_tas, altitude, deptime, enroute_time, route, revision_id).
     Prefiled plans are in the "prefiles" array.
   - It has NO vertical speed, ground track, airspeed or wind. Derive vertical
     speed and track from successive positions and smooth them. "heading" is
     not ground track.
   - Use last_updated to work out where each aircraft is now. Do not treat an
     old position as current.
   - The feed contains real names and CIDs. Do not display, log or store them.
2. Navigation data: FAA NASR/CIFP public data for fixes, airways, SIDs, STARs,
   runways and ARTCC boundaries, national coverage, from the cycle effective 24
   December 2026 or later. Build a script that outputs compact JSON with the
   effective date, split so the app loads only what it needs. Do not type
   coordinates from memory.
3. Winds aloft: a public NOAA source of gridded winds and temperatures (such as
   RAP), published as compact snapshots by GitHub Actions. Cover the whole
   continental US and levels from 1000 to 100 mb. aviationweather.gov blocks
   cross-origin browser requests. Interpolate by position, altitude and time.
   If winds are missing or old, fall back to zero wind and show a visible
   warning.
4. Aircraft performance: a small table of climb, cruise, descent and final
   approach speeds by type, plus CWT wake category, with a source and licence
   for each row.
   - Never bundle OpenAP data, BADA or EUROCONTROL data in this repository.
   - Check the FAA Aircraft Characteristics Database for approach speeds first:
     https://www.faa.gov/airports/engineering/aircraft_char_database
   - For unknown types, use a default by weight class, and the larger plausible
     wake spacing.
5. Traffic levels, taxi times, transition times, climb times and landing speeds
   come from our own recorder. Report how much data each value is based on.

## Airport config
Each airport file holds: meter fixes, streams, runway configurations,
meter-fix-to-runway transition times, maximum terminal delay, acceptance rates,
acceptance-rate window, miles-in-trail and freeze horizons. Each value has a
source and a label.
- Acceptance-rate window: KDFW 10 minutes (Wong 2000). KATL 15 minutes, labelled
  as our assumption.
- Show me the proposed meter fixes for KDFW and KATL before using them.

## Engine, stage 1: trajectory and ETA
- Parse the filed route into a lat/lon path: airways, SIDs, STARs, direct legs,
  lat/lon fixes. If parsing fails, use a direct path and flag it.
- Project the aircraft onto the path and find the distance remaining. Detect
  off-route flights and direct-to shortcuts.
- Build a climb/cruise/descent profile with STAR altitude and speed limits,
  plus 250 kt below 10,000 ft.
- Convert CAS/Mach to TAS, combine with wind to get groundspeed, then integrate
  time along the path: ETA = now + sum(segment distance / groundspeed).
- Return ETAs at every constraint point on the route, groundspeed there, the
  earliest and latest achievable times, a confidence level, and the reasons for
  low confidence.
- For flights on the ground, predict time from takeoff to each point.
- For cruise flights, consider correcting the model with observed groundspeed.
  Published climb tables may not match how people fly on VATSIM, so make climb
  performance tunable.
- Use one prediction path everywhere, so a flight never shows different ETAs on
  different screens.

## Engine, stage 2: arrival scheduler
Follow TP-2014's PAFCFS method and Wong 2000. In outline:
1. For each stream, take flights in ETA order and apply meter fix spacing:
   STA_fix = max(ETA_fix, previous STA_fix + spacing time).
2. Add the transition time to get the earliest runway time. Among the next
   flights from each stream, schedule the one with the earliest runway time.
3. STA_runway = the earliest time that satisfies wake separation, runway
   occupancy, blocked periods and the acceptance rate.
4. Acceptance rate: 30-second bins and a sliding window of the airport's
   configured length. The rate must hold over ANY window of that length. If a
   window is full, move the flight to the first bin past it and recheck.
5. Split the delay: the terminal area absorbs up to its configured maximum, and
   the rest is pushed back to the meter fix STA.
6. Recheck STA_runway >= STA_fix + transition time and all meter fix
   constraints. Recompute if any fails, with a limit on loops and a clear error
   if it does not settle.
7. Runway allocation: choose between eligible runways by the sum of runway
   STAs. Switch only if the saving exceeds a configurable threshold. Follow
   Wong's conditions for rate changes.
8. Freeze: separate settings for STA freeze (about 19 minutes to the meter fix)
   and sequence freeze (about 5 minutes). Hold frozen STAs. Support manual
   unfreeze, resequence and swap.
9. Late arrivals and pop-ups fit around frozen flights without moving them.
10. Final check: test every pair of neighbouring flights at every constraint
    point. If any pair is too close, do not show the schedule as valid. Name
    the pair and the reason.

Also:
- Use the current FAA CWT on-approach table for runway wake spacing, in config,
  with its order and date. Convert distance to time with the trailing
  aircraft's groundspeed.
- Allow an extra spacing buffer, set from our measured ETA error. Show its cost
  in delay.
- A manual change that breaks spacing needs a clear warning and confirmation.
- Same inputs must always give the same output, with explicit tie-breaks.

## Engine, stage 3: flows and departure releases
Example rule: "Flights to KCLT, transiting ZTL, over [FIX], 20 miles in trail."

Rule fields:
- Destination: one or more airports
- Airspace: one or more ARTCCs, choosing transits, departs from, or both
- Fix the flight must cross. Also allow a line or boundary crossing
- Miles in trail, as one combined stream or separately by altitude band, route
  or jet/prop
- Optional filters: departure airport, altitude, aircraft type
- Start and end time, extra buffer, and exempt flights
- Several rules can be active at once. A flight in more than one must meet all
  of them, plus any active arrival metering at its destination
Show the matching flights before a rule is activated, with the reason each one
matched. List flights that might match but have an unclear route.

Spacing:
- Use a time gap at the fix, in seconds:
    gap >= 3600 * S / min(Vl, Vf)
    gap >= 3600 * (S / min(Vl, Vf) + d * (1/Vl - 1/Vf))    when Vf > Vl
  S = miles in trail, d = miles past the fix where spacing must still hold
  (configurable), Vl and Vf = leader and follower predicted groundspeed in kt,
  assumed constant.
  Test case: S=20, d=100, Vl=420, Vf=460 gives about 246 s.
- Show predicted spacing in both miles and minutes.

Release algorithm:
1. Predict when each airborne matching flight will cross the fix. By default
   these are fixed and departures fit around them. Allow a controller option to
   give airborne flights an STA too.
2. If two airborne flights are already too close, flag them. Do not hide it.
3. For each departure: earliest crossing = ready time + taxi time + flight time
   from takeoff to the fix, using climb performance, route and wind.
4. Find the earliest crossing time with enough spacing from BOTH the flight
   ahead and the flight behind. Never create a slot that squeezes the follower.
5. Release (wheels-up) time = crossing time - flight time to the fix. It is
   always a wheels-up time, never a gate time.
6. Check takeoff separation against other departures from the same runway, and
   schedule departures from all airports in the flow together, so two airports
   are never given the same slot.
7. Default order is by earliest crossing time. Controllers can reorder, reserve
   a slot or drag a flight to another gap. Reject or clearly warn on any choice
   that breaks spacing.
8. Pack flights at the minimum spacing plus the buffer. Do not waste gaps or
   add unneeded delay.

Release window and buffer:
- The FAA window is 2 minutes early to 1 minute late. That is wide: at 450 kt,
  1 minute is 7.5 miles. Make it configurable and offer a narrower window.
- An early takeoff reduces spacing to the flight ahead, and a late one reduces
  spacing to the flight behind, so use separate buffers. Covering the full FAA
  window needs 120 s ahead and 60 s behind, plus prediction error.
- Show the trade-off between delay and risk, and the chance spacing will hold.

Keeping release times reliable:
- VATSIM does not say when a pilot is ready. Let a controller enter ready time
  and taxi time, with sensible defaults per airport. Detect taxi and takeoff
  from position and groundspeed.
- Freeze a release time once it is issued. Keep rechecking it. If an
  overflight's ETA changes enough to break the slot before takeoff, warn and
  offer a new time. Never change an issued time silently.
- If a flight misses its window, free the slot and offer the next one. Do not
  move other issued times.
- After takeoff, replace the planned time with the live ETA. If spacing is off,
  show the time to gain or lose and a suggested speed.

## VATSIM problems to handle
- Pilots who disconnect and reconnect, pause, teleport or use time compression
- Missing, invalid or changed flight plans
- Aircraft appearing mid-route or connecting on the ground
- Wrong filed TAS or altitude, and unknown aircraft types
- Go-arounds, diversions, holding, and pattern or VFR traffic
- Stale or failed feeds: show data age and never show old data as live
One bad flight must never break or needlessly reorder the rest of the schedule.

## Interface
General:
- Stack warnings, unscheduled flights and flights needing a hold are always
  visible, never hidden in a menu.
- Dark theme, UTC times, readable at 1080p, keyboard accessible, and never
  relying on colour alone.
- Mark assumed or unverified settings clearly.

Arrivals:
- Airport switcher: KDFW and KATL.
- Vertical timeline: ETA on one side, STA on the other, lines joining them,
  "now" at the bottom, colour by delay, clear marking for frozen flights.
- Sortable list: callsign, type, meter fix, runway, ETA, STA, delay to absorb,
  confidence, status.
- Controls: acceptance rate, runway configuration, spacing, freeze horizons.
- Demand versus capacity graph in 15-minute bins.
- Click a flight to see why it has its time: which constraint set it, and its
  leader aircraft.

Flows and departures:
- A flow builder form, with saved presets for each ARTCC.
- A timeline at the fix showing overflights, departures and open gaps, with
  required and predicted spacing between each pair.
- A release list by departure airport: callsign, ready time, release time,
  window, countdown, delay and status.
- "Next available release" for a flight that calls ready, answered instantly.
- A map showing the airspace, fix, matching routes and live spacing.

## Validation
Spacing tests (the most important):
- Property tests with thousands of random traffic sets, including heavy rushes:
  minimum spacing always holds at every meter fix and runway, and the
  acceptance rate is never exceeded.
- Random overflight streams plus departures from several airports: no departure
  is ever planned below the required spacing, ahead or behind.
- Compare every release with a brute-force search for the earliest valid slot.
- Closed-loop simulation: fly simulated aircraft to their times with realistic
  ETA, takeoff, climb, wind and pilot errors, pop-ups and disconnects. Report
  how often stacks form at each error level, and the spacing achieved in miles:
  mean, spread and percentage below the minimum. Recorded traffic alone cannot
  test this, because those pilots were not following our times.
- Compare the closed-loop results with no metering at all.
- Turn every stack found in testing or live use into a permanent test.

Hand-worked cases:
- Every formula, plus the worked examples in TP-2014 (Figs. 3-6) and Wong
  (Fig. 40).
- An exact-fit gap, a gap 1 second too small, a faster follower, two airports
  wanting one slot, a missed release, an overflight that speeds up after
  release, and a flight under two rules.

ETA tests:
- A recorder script that saves anonymised snapshots, and a replay mode. Start
  it as early as possible in milestone 2, recording KDFW and KATL arrivals plus
  ZTL departures and overflights. Tell me how and where to run it.
- Compare predicted ETAs with actual fix crossings, interpolating between
  samples. Report mean error, MAE, RMSE and 95th percentile at 60, 40, 20, 19
  and 10 minutes out, split by airport and flight phase. Report all flights,
  and separately those with no apparent ATC delay.
- Measure takeoff-to-fix time error by aircraft type.
- Report the error in predicted spacing between neighbouring flights, because
  that is what causes stacks.
- Compare against a simple baseline: distance remaining / current groundspeed.
  If our model does not beat it, say so.
- Do not tune and test on the same recordings.

Always:
- For metered flights, STA is never before the earliest achievable time.
  STA_runway >= STA_fix + transition time, frozen times do not move, and
  results are repeatable. Run all arrival scheduler tests on both airports.
- Never claim an accuracy figure that was not measured. Keep our results
  separate from published FAA/NASA results.

## GitHub
- README with screenshot, live link, how it works, limitations, setup, and how
  to add an airport or a flow preset.
- MIT licence, CONTRIBUTING.md, CHANGELOG.md, issue templates (including
  "report a stack"), and docs/algorithm.md with citations.
- GitHub Actions: lint, type-check and test on pull requests; deploy to Pages
  from main.
- Small, clear commits. Do not commit data or documents we cannot redistribute.
  Keep docs/*.pdf, docs/sources/ and data/ out of git.
- Set up the git repository for me. Ask before creating or pushing to a GitHub
  repository, and tell me anything I need to click myself.

## Milestones: stop after each and show me it working
1. Equations file, plan and design doc covering both core features
2. Live KDFW arrivals list with simple ETAs, deployed to Pages, plus the
   recorder
3. Route parsing, winds and trajectory model, including climb-out, with
   measured error against the simple baseline
4. General constraint-point scheduler: KDFW arrival metering, then KATL by
   config only, with spacing tests and closed-loop simulation. Do not move on
   until the final spacing check always passes
5. Miles-in-trail flows and departure releases, tested with ZTL
6. Timelines, flow builder, map, controls and live spacing warnings
7. Shared schedule for multiple controllers, using the option I approve
8. Full accuracy and spacing report, and polished docs

At each stop, tell me what works, what is approximate, what you could not
verify, and how to test it myself. Start with milestone 1 only.
