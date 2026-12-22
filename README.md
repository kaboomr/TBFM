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

Milestone 1 of 8: design only. There is no app yet.

| Document | What it is |
|---|---|
| [docs/design.md](docs/design.md) | Plan, architecture, formulas, how stacks are prevented, open decisions |
| [docs/equations.md](docs/equations.md) | Equations, tables and worked examples from the two NASA papers |
| [docs/meter-fixes.md](docs/meter-fixes.md) | Proposed KDFW and KATL meter fixes, **awaiting approval** |
| [PROMPT.md](PROMPT.md) | The full brief |

Check the transcribed equations against the papers' printed numbers (Node 22, no
install needed):

```bash
node docs/checks/equations.mjs
```

## Source papers

These are not in the repository. Put them in `docs/sources/`:

- `wong-2000.pdf`: <https://ntrs.nasa.gov/api/citations/20010039032/downloads/20010039032.pdf>
- `tp-2014-218302.pdf`: <https://ntrs.nasa.gov/api/citations/20140010277/downloads/20140010277.pdf>
