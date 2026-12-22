# What metering does in simulated rushes

**These are simulations with error sizes we made up. They are not measurements of VATSIM
or of this app, and they are not an accuracy figure.** Run on 22 December 2026.

For flight simulation only.

## How it works

- 20 random rushes per row, each 60 flights in 90 minutes, on real STARs with mixed wake
  categories. The same rushes are flown with and without metering.
- One flight in ten connects already airborne, with no warning. One in twenty disconnects.
- Every 15 seconds the scheduler gets noisy ETAs and runs exactly as in the app.
- Once a flight's time is frozen, a controller works it towards that time every minute.
  They can slow its progress by up to 40% with speed and vectors, or speed it up by 3%.
- Without metering, nobody spaces anyone. **Real controllers would**, so the "off" rows show
  the size of the problem, not what happens today.

| Errors | Lasting speed error | ETA noise | Pilot speed error |
|---|---|---|---|
| none | 0 | 0 | 0 |
| small | 1% | 5 s | 1% |
| medium | 3% | 15 s | 2% |
| large | 6% | 30 s | 4% |

"Too close" is the share of neighbouring pairs more than 0.1 nm under the minimum, at meter
fixes, checks, later merges and runways. A stack is three or more flights in a row, each too
close to the one ahead. "Early joins" are the joins well before the meter fix.

## KATL, landing west on three runways

| Errors | Metering | Too close | Over 1 nm short | Stacks per rush | Miles above minimum, mean ± spread | Early joins too close | Mean delay | Failed checks |
|---|---|---|---|---|---|---|---|---|
| none | off | 24.8% | 20.9% | 9.2 | 0.4 ± 4.6 | 8.0% | 1 s | n/a |
| none | on | 0.1% | 0.1% | 0.1 | 3.1 ± 3.1 | 1.3% | 56 s | 0 of 11705 |
| small | off | 25.3% | 21.5% | 9.9 | 0.3 ± 4.7 | 9.3% | 2 s | n/a |
| small | on | 3.3% | 0.3% | 0.1 | 3.1 ± 3.1 | 4.4% | 69 s | 0 of 11736 |
| medium | off | 24.3% | 20.1% | 9.3 | 0.4 ± 4.7 | 7.5% | 7 s | n/a |
| medium | on | 5.8% | 0.7% | 0.4 | 3.1 ± 3.1 | 3.5% | 73 s | 0 of 11795 |
| large | off | 23.1% | 19.4% | 8.3 | 0.5 ± 4.7 | 5.3% | 22 s | n/a |
| large | on | 6.7% | 1.8% | 0.5 | 3.1 ± 3.1 | 4.4% | 91 s | 0 of 11969 |

| Extra spacing, medium errors | Too close | Over 1 nm short | Mean delay |
|---|---|---|---|
| 0 s | 5.8% | 0.7% | 73 s |
| 10 s | 1.2% | 0.2% | 86 s |
| 20 s | 0.2% | 0.1% | 98 s |
| 30 s | 0.1% | 0.1% | 115 s |

## KDFW, landing south on three runways

| Errors | Metering | Too close | Over 1 nm short | Stacks per rush | Miles above minimum, mean ± spread | Early joins too close | Mean delay | Failed checks |
|---|---|---|---|---|---|---|---|---|
| none | off | 21.5% | 18.9% | 5.7 | 0.7 ± 4.8 | 8.8% | 1 s | n/a |
| none | on | 0.1% | 0.0% | 0.0 | 3.1 ± 3.0 | 0.4% | 30 s | 0 of 11770 |
| small | off | 21.2% | 17.7% | 5.9 | 0.8 ± 4.7 | 9.5% | 2 s | n/a |
| small | on | 2.8% | 0.2% | 0.1 | 3.1 ± 3.0 | 2.6% | 37 s | 0 of 11798 |
| medium | off | 21.2% | 17.5% | 6.8 | 0.9 ± 4.7 | 6.6% | 7 s | n/a |
| medium | on | 5.2% | 0.8% | 0.1 | 3.0 ± 3.0 | 2.9% | 47 s | 0 of 11864 |
| large | off | 19.2% | 15.8% | 5.6 | 1.1 ± 4.7 | 6.1% | 23 s | n/a |
| large | on | 6.2% | 1.5% | 0.5 | 3.3 ± 3.1 | 2.2% | 63 s | 0 of 12044 |

| Extra spacing, medium errors | Too close | Over 1 nm short | Mean delay |
|---|---|---|---|
| 0 s | 5.2% | 0.8% | 47 s |
| 10 s | 1.9% | 0.1% | 53 s |
| 20 s | 0.3% | 0.0% | 64 s |
| 30 s | 0.1% | 0.0% | 78 s |

## What this shows

- **The planned times passed the final check on every update.**
- With no errors, 0.1% of pairs or fewer are too close. Each was traced: pilots who connect
  close in, already too near another flight, their knock-on effects, and three pairs less
  than half a mile short.
- **With errors, a valid schedule is not enough.** Around 5% of pairs still end up too
  close, mostly by under a mile, because these runs add nothing for error.
- Extra spacing removes most of that, at the cost of more delay. **The app now uses 20 s**,
  provisionally. The first tables above use none, to show the effect of the errors alone.
  The value must be checked against measured errors.

## What it does not show

- **Joins far out are weaker.** PUPDG, MLU, MAMEE and PLEZE are 110-254 nm out. Flights can
  cross them before their times are frozen, so in the simulation nobody has worked them yet.
  The app shows the time to cross and warns when live spacing is short.
- Winds, vectors to final, go-arounds and pilots who ignore instructions are not modelled.

## Run it

```bash
npm run simulate -- KATL
```

It takes about three minutes. Add a number for fewer rushes, such as `KDFW 5`.
