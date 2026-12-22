# TBFM-style metering for VATSIM

**For flight simulation only.** Unofficial, and not affiliated with or endorsed
by the FAA or VATSIM. Never use it for real-world air traffic control or
navigation.

An open-source web app for virtual controllers, using live VATSIM traffic:

- **Arrival metering**: ETA, STA, delay, sequence, meter fix and runway for each
  arrival. KDFW first, then KATL.
- **Flows and departure releases**: miles-in-trail rules, with a wheels-up time
  for each departure that fits it into a real gap. ZTL first.

## Status

**Live: <https://kaboomr.github.io/TBFM/>**

Milestone 4 of 8: arrival metering for KDFW and KATL. Each flight gets a time at its meter
fix and runway, spaced from every other flight at every place where paths join. A separate
check of the whole schedule is always on screen. **Do not rely on these times yet:** the
error of the ETAs has not been measured, and climb and descent speeds are still our guesses.
Each controller has a separate schedule until milestone 7. Flows and releases come in
milestone 5.

| Document | What it is |
|---|---|
| [docs/design.md](docs/design.md) | Plan, architecture, formulas, how stacks are prevented, open decisions |
| [docs/eta.md](docs/eta.md) | How ETAs are made, what is approximate, and measured error |
| [docs/equations.md](docs/equations.md) | Equations, tables and worked examples from the two NASA papers |
| [docs/meter-fixes.md](docs/meter-fixes.md) | KDFW and KATL meter fixes, and every place where transitions join |
| [docs/simulation.md](docs/simulation.md) | What metering does in simulated rushes, with assumed errors |
| [PROMPT.md](PROMPT.md) | The full brief |
| [docs/recorder.md](docs/recorder.md) | How to record traffic for days, free |

## Run it yourself

Needs Node.js 22.18 or later.

```bash
npm ci
```

Start the app, then open the address it prints:

```bash
npm run dev
```

Run every check: types, lint, tests, and the equations against the papers' printed
numbers:

```bash
npm run check
```

Simulate rushes, with and without metering:

```bash
npm run simulate -- KATL
```

## Privacy

The VATSIM feed contains real names and CIDs. They are dropped as the feed is read, and
are never shown, logged or saved.

## Source papers

These are not in the repository. Put them in `docs/sources/`:

- `wong-2000.pdf`: <https://ntrs.nasa.gov/api/citations/20010039032/downloads/20010039032.pdf>
- `tp-2014-218302.pdf`: <https://ntrs.nasa.gov/api/citations/20140010277/downloads/20140010277.pdf>

## Data and licence

Traffic is from [VATSIM](https://vatsim.dev/api/data-api/). Airports, routes
and STAR limits are from the FAA
[NASR subscription](https://www.faa.gov/air_traffic/flight_info/aeronav/aero_data/NASR_Subscription/)
and [CIFP](https://www.faa.gov/air_traffic/flight_info/aeronav/digital_products/cifp/download/),
which carries error notices for its users. Winds are from
[NOAA RAP](https://registry.opendata.aws/noaa-rap/). Aircraft approach speeds are from the FAA
aircraft characteristics database.
The code is under the [MIT licence](LICENSE).
