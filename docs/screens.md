# The screens

How to read the two pages, and what is ours. For flight simulation only.

The layout, colours and symbols are our own. The FAA's 2015 TBFM overview gave us the ideas of a
timeline with ETA and scheduled time side by side, a load graph, and a list at the meter fix (pp. 14-15).
Real screens may have changed since. Nothing was copied from it.

## Always on screen

Warnings are never inside a menu: spacing that will not hold, flights that need a hold, flights
with no time, broken or missed releases, and old data. Every state has a word or a shape as well as a colour.

## Arrivals

| Part | What it shows |
|---|---|
| Timeline | "Now" is at the bottom. ETA is on the left, scheduled time on the right, joined by a line. Pick all runways, one runway or a meter fix |
| Line | Thin grey: on time. Blue: slowing down is enough. Yellow dashes: vectors too. Red dots and "HOLD": needs a hold |
| Mark | Empty circle: may change. Half circle: order frozen. Square: frozen. At a meter fix, dashed lines show when each happens |
| Demand and capacity | Landings expected by ETA, landings scheduled, and the acceptance rate, for each quarter hour. ▲ shows how many more are expected than can land |
| Landing order | Click a heading to sort. "Show scheduled times to 10 seconds" changes the display only |
| Settings | Landing direction, rate, extra spacing, closures, and under "Spacing and freeze times" the miles and freeze times |

Click a flight on the timeline to see why it has its time: the rule, its leader, then the leader's
own reason, up to six flights.

"Normal" confidence only means that the route, type and winds are known. The error is not measured yet.

## Flows and releases

| Part | What it shows |
|---|---|
| Flows | Saved in this browser by center. A flow that is on is listed whichever center you pick. Only ZTL has examples, and they are made up |
| Next available release | Type a callsign. The time, neighbours and reason appear at once |
| Stop and go | For one departure airport: when to stop, when to resume, and who could go in each gap. Times marked "try" are suggestions |
| Ladder | Release (wheels-up) times from one airport, with "now" at the bottom. **Everyone on it is flying or released.** Waiting flights are listed above it |
| Releases | By departure airport: ready time, release, countdown, delay, status and next step |
| Map | Centers, the place, matching routes and airports. Under each callsign: miles behind the flight ahead now, if it is following it, and predicted at the place |

### Using the ladder

**Every time on the ladder is a wheels-up time.** A departure is at its release. A flight in the air has no release, so it is
shown at the takeoff that would put a departure right on top of it at the place. Its real time over the place is beside it.
The same goes for a flight released from another airport. If several airports have departures in the flow, choose one at the top.

- **Release:** drag a waiting flight into a gap. Or pick it and click a green gap. Or select it, use the arrow keys
  (30 s) or Page Up and Page Down (5 minutes), then press Enter. "Undo" takes it back.
- **Move:** drag a released flight to any gap, earlier or later. It moves at once if the time fits. Give the pilot the new
  time. "Undo" puts the old release back.
- **Green** is every gap the picked flight fits.
- **All** at the top shows every departure airport together, each flight at its own takeoff time. Airports are not the same
  flying time from the place, so a gap may not line up with a flight released from another airport. The green is still right.
- Grey flights were released from the same airport but are not in this flow. They only need the runway: one takeoff minimum before and
  after each, which is a break of 2 to 3 minutes for most types. Until both flights have a runway entered, they count as using the same one.
- Close to the edge of a gap, the time snaps to the edge, which is as close as the miles allow.
- A time that breaks the spacing is refused, with the reason and the next time that fits.
- Gaps start 1 minute from now. Taxi time does not hide any, but you are told if a flight may not be ready that soon.

Beside each pair are the miles predicted at the flow's place, the miles needed there, and whether the picked flight fits between them, or how much
too short the gap is. A gap must be over twice the miles in trail, because the new flight needs its miles on both sides.

### Example: 30 departures and 3 overflights

KATL to KORD over GLAZR at 20 miles, with 3 overflights on Q118. "Stop and go" gives the last takeoff before each
overflight and the first one after it. One departure can go every 2:41,
so all 30 take about an hour and a half.

## What is approximate

- Flights in the air are placed on the ladder for the picked flight's flying time, or the next waiting flight's if none is picked. They
  can shift a little when you pick another type. The green gaps are worked out for the picked flight itself.
- Stop and go times suit every type waiting, so one that climbs differently may still fit inside a stop.
- "Room for about 2 more" uses the flow's miles, and the speed of the second flight. Wake
  turbulence or a fast follower can leave less room. The release list has the exact answer.
- The acceptance rate line does not fall when one runway of several closes, because the published
  rate does not say how it is shared. Closing all of them does count.
- The load graph counts flights in the air and departures released here with a landing time. It does not count others on the ground.
- The map is flat, so distances far from its middle are rough. Spacing is never measured on it.
