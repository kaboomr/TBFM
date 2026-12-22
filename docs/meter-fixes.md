# Proposed meter fixes: KDFW and KATL

**Status: proposal, not approved. Nothing uses these yet.**

Real TBFM meter fix lists are not public. These are our substitute, chosen from
the STARs in the FAA CIFP effective **24 December 2026** (volume 2613). Distances
and true bearings are from the airport reference point, computed from CIFP
coordinates.

**How I chose them:** the fix where a STAR's transitions join, about 40-50 nm out.
That is near the terminal boundary, and every flight on the STAR crosses it.

## KDFW

| Corner | Main fix | Distance, bearing | STARs through it |
|---|---|---|---|
| NE | **SEEVR** | 51 nm, 050° | SEEVR4, BRDJE5 |
| SE | **BEREE** | 52 nm, 136° | BEREE3, WHINY4 |
| SW | **BOOVE** | 43 nm, 224° | BOOVE7, SOCKK4, SHMPP3, ZROBA1 |
| NW | **VKTRY** | 42 nm, 314° | VKTRY2, JOVEM6 |

| Corner | Second fix | Distance, bearing | STARs through it |
|---|---|---|---|
| NE | **CAINE** | 56 nm, 036° | CAINE2, DAWGZ2 |
| NE | **FINGR** | 42 nm, 058° | FINGR1 (conventional) |
| SE | **DODJE** | 43 nm, 148° | CABBY2, FORNY3 |
| SE | **YEAGR** | 41 nm, 119° | YEAGR4 (conventional) |
| SW | **KNEAD** | 44 nm, 212° | TILLA3, PAWLZ3 |
| NW | **GREGS** | 40 nm, 327° | GIBBI2, SHAAM2 |

One main fix per corner works in both landing directions, so a runway change does
not move flights to a different meter fix.

## KATL

| Corner | Meter fix | Distance, bearing | STARs through it |
|---|---|---|---|
| NW | **CHPPR** | 41 nm, 319° | CHPPR1 |
| NW | **GLAVN** | 40 nm, 309° | GLAVN2 |
| NE | **ONDRE** | 40 nm, 034° | ONDRE1 |
| NE | **OZZZI** | 40 nm, 047° | OZZZI2 |
| SW | **HOBTT** / **GNDLF** | 40 nm, 227° / 45 nm, 226° | HOBTT3 / GNDLF3 |
| SE | **SITTH** / **JJEDI** | 40 nm, 131°, the same place | SITTH3 / JJEDI4 |

- **SITTH and JJEDI are the same point with two names.** They must share one
  constraint point. Otherwise two flights could get the same time at one place,
  which is a stack.
- **HOBTT and GNDLF** are 4.5 nm apart and both follow SMAWG, 54 nm out. If one
  pilot files each STAR, the two could meet, so I propose spacing both at **SMAWG**
  too.
- CHPPR and GLAVN (7 nm apart) and ONDRE and OZZZI (9 nm) are separate routes that
  meet later. They get separate meter fixes; runway spacing covers where they
  merge.
- The FAA's flow names DALAS, LOGEN, TIROE and HUSKY are also real waypoints, 28-30
  nm out, but no current STAR has them as its joining fix. I suggest them as
  corner labels only.

## Not yet verified

- **Which STARs are for which landing direction.** CIFP runway transitions show
  HOBTT3 is for landing west and SITTH3 for landing east. The opposite direction
  for GNDLF3 and JJEDI4, and all DFW directions, are inferred from altitudes or
  the older notes in tbfm-build-data.pdf. I will check the charts in milestone 3.
- **Jet or prop only.** CIFP does not state this clearly. Also for the charts.
- **How close pilots really fly to these fixes.** Some may be given shortcuts.
  The recorder will show how many flights pass near each one.
- **Transition times to the runway.** Most of these STARs end in radar vectors, so
  the CIFP cannot give a flight time. These must be measured.
