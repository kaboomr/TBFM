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
| Next available release | Type a callsign. The time, window, neighbours and reason appear at once |
| Stream at the place | Flights in the air on the left, departures on the right, then the spacing predicted and needed between each pair, and roughly how many more departures fit |
| Releases | By departure airport: ready time, release, window, countdown, delay, status and next step |
| Map | Centers, the place, matching routes and airports. Under each callsign: miles behind the flight ahead now, if it is following it, and predicted at the place |

### Moving a departure

Drag it on the timeline, or select it and use the arrow keys (30 s) or Page Up and Page Down (5 minutes),
then Enter. Escape cancels.

- Picking a flight shows the gaps it fits in green.
- Nothing changes until you confirm. The question names any other flight that would move.
- A time that breaks the spacing is refused, with the reason and the next time that fits.
- Issued releases of other flights never move.
- A moved flight goes before others that are waiting. "Back to normal order" undoes that.

## What is approximate

- "Room for about 2 more" uses the flow's miles, the speed of the second flight and your release window. A join,
  wake turbulence or a fast follower can leave less room. The release list has the exact answer.
- The acceptance rate line does not fall when one runway of several closes, because the published
  rate does not say how it is shared. Closing all of them does count.
- The load graph counts flights in the air and departures released here with a landing time. It does not count others on the ground.
- The map is flat, so distances far from its middle are rough. Spacing is never measured on it.
