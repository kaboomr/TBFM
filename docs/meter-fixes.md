# Proposed meter fixes: KDFW and KATL

**Status: proposal, not approved. Nothing uses these yet.** Needed before milestone 4.
The change to BRDJE in the KDFW north-east was agreed on 22 December 2026. The rest of
the table is still to be approved.

Real TBFM meter fix lists are not public. These are our substitute. Every fix and
STAR below was checked against two FAA sources of the same cycle, **2613, effective
24 December 2026 to 21 January 2027**:

- **Charts** (linked in the tables): which aircraft, which landing direction, which
  fixes. I read the notes and route text of all 23 KDFW and 8 KATL arrivals, and looked at the images
  of SITTH, JJEDI, CEDAR CREEK, CAINE and YEAGR.
- **CIFP** volume 2613: coordinates and leg order. WILBR ONE is not in the CIFP, so
  its position is from NASR `FIX_BASE.csv`.

Distance and true bearing are from the airport reference point.

**Rule used:** the last point, about 40-50 nm out, that every STAR of a corner
crosses.

## What the charts changed

1. **KDFW north-east: BRDJE instead of SEEVR.** WILBR ONE joins the route at WILBR,
   2.1 nm *past* SEEVR, then goes to BRDJE. Spacing at SEEVR alone would miss it.
   SEEVR4, BRDJE5 and WILBR1 all cross BRDJE.
2. **Three KDFW STARs were missing:** WILBR1, BOWIE8 and CEDAR CREEK3. They are not
   listed for KDFW in the CIFP.
3. **Eight KDFW STARs are "ATC assigned only"**, so pilots should not file them.
   Their fixes are now optional, not part of the main set. FINGR1 is also ATC assigned
   for DFW; its chart is filed under Dallas Love Field.
4. **All KATL landing directions are confirmed**, including GNDLF3 and JJEDI4, which I
   had only inferred.
5. **Every KATL STAR is for jets only.** Props and turboprops have no KATL STAR, so
   they will need another way into the schedule. Until then they are listed as
   unscheduled, never hidden.

## SITTH and JJEDI

**Confirmed: the same place, 67 ft apart.** They are two named waypoints on two
charts, not one:

| Fix | CIFP position | Used by |
|---|---|---|
| SITTH | N33 11 25.84, W083 49 21.15 | SITTH3, landing east, at or above 14,000 ft |
| JJEDI | N33 11 25.42, W083 49 21.76 | JJEDI4, landing west, 10,000 ft |

They must share one constraint point, or two flights could get the same time there
during a runway change or if someone files the wrong STAR.

## KDFW main fixes

| Corner | Meter fix | STAR | Aircraft | Landing | Source |
|---|---|---|---|---|---|
| NE | **BRDJE** 40 nm, 050° | SEEVR4 | Turbojet | South | [chart](https://aeronav.faa.gov/d-tpp/2613/06039SEEVR.PDF), CIFP |
| | | BRDJE5 | Jet | North | [chart](https://aeronav.faa.gov/d-tpp/2613/06039BRDJE.PDF), CIFP |
| | | WILBR1 | All | Both | [chart](https://aeronav.faa.gov/d-tpp/2613/06039WILBR.PDF), [routes](https://aeronav.faa.gov/d-tpp/2613/06039WILBR_C2.PDF), NASR |
| SE | **BEREE** 52 nm, 136° | BEREE3 | Jet | South | [chart](https://aeronav.faa.gov/d-tpp/2613/06039BEREE.PDF), CIFP |
| | | WHINY4 | Turbojet | North | [chart](https://aeronav.faa.gov/d-tpp/2613/06039WHINY.PDF), CIFP |
| | | CEDAR CREEK3 (1) | All; props only when landing north | Both | [chart](https://aeronav.faa.gov/d-tpp/2613/06039CEDARCREEK.PDF), [routes](https://aeronav.faa.gov/d-tpp/2613/06039CEDARCREEK_C.PDF) |
| SW | **BOOVE** 43 nm, 224° | BOOVE7 | Jet | South | [chart](https://aeronav.faa.gov/d-tpp/2613/06039BOOVE.PDF), CIFP |
| | | SOCKK4 | Turbojet | North | [chart](https://aeronav.faa.gov/d-tpp/2613/06039SOCKK.PDF), CIFP |
| | | SHMPP3 | Jet | Both | [chart](https://aeronav.faa.gov/d-tpp/2613/06039SHMPP.PDF), CIFP |
| | | ZROBA1 | Prop, turboprop | Both | [chart](https://aeronav.faa.gov/d-tpp/2613/06039ZROBA.PDF), CIFP |
| NW | **VKTRY** 42 nm, 314° | VKTRY2 | Turbojet | South | [chart](https://aeronav.faa.gov/d-tpp/2613/06039VKTRY.PDF), CIFP |
| | | JOVEM6 | Jet | North | [chart](https://aeronav.faa.gov/d-tpp/2613/06039JOVEM.PDF), CIFP |
| | | BOWIE8 (2) | All | Both | [chart](https://aeronav.faa.gov/d-tpp/2613/06039BOWIE.PDF), [routes](https://aeronav.faa.gov/d-tpp/2613/06039BOWIE_C2.PDF) |

1. The chart does not name BEREE. The route from Cedar Creek passes 0.1 nm from it
   (my calculation), so flights must be matched by position.
2. Jets landing south go to BEWTS and the chart does not name VKTRY, but it lies on
   that line (my calculation).

One fix per corner works in both landing directions, so a runway change does not move
flights to a different meter fix.

## KDFW optional fixes

I suggest adding one only if recordings show it in use.

| Corner | Fix | STARs | Aircraft | Landing | Source |
|---|---|---|---|---|---|
| NE | CAINE 56 nm, 036° | CAINE2, DAWGZ2 | Turbojet, ATC assigned only | Not on chart | [CAINE](https://aeronav.faa.gov/d-tpp/2613/06039CAINE.PDF), [DAWGZ](https://aeronav.faa.gov/d-tpp/2613/06039DAWGZ.PDF), CIFP |
| NE | FINGR 42 nm, 058° | FINGR1 | ATC assigned only for DFW | Not on chart | [chart](https://aeronav.faa.gov/d-tpp/2613/00106FINGR.PDF), CIFP |
| SE | DODJE 43 nm, 148° | CABBY2, FORNY3 | Turbojet, ATC assigned only | Not on chart | [CABBY](https://aeronav.faa.gov/d-tpp/2613/06039CABBY.PDF), [FORNY](https://aeronav.faa.gov/d-tpp/2613/06039FORNY.PDF), CIFP |
| SE | **YEAGR** 41 nm, 119° | YEAGR4 | DFW props, not ATC assigned | South | [chart](https://aeronav.faa.gov/d-tpp/2613/06039YEAGR.PDF), CIFP |
| SW | KNEAD 44 nm, 212° | TILLA3, PAWLZ3 | Turbojet, ATC assigned only | Not on chart | [TILLA](https://aeronav.faa.gov/d-tpp/2613/06039TILLA.PDF), [PAWLZ](https://aeronav.faa.gov/d-tpp/2613/06039PAWLZ.PDF), CIFP |
| NW | GREGS 40 nm, 327° | GIBBI2, SHAAM2 | Turbojet, ATC assigned only | Not on chart | [GIBBI](https://aeronav.faa.gov/d-tpp/2613/06039GIBBI.PDF), [SHAAM](https://aeronav.faa.gov/d-tpp/2613/06039SHAAM.PDF), CIFP |

**YEAGR is the exception: I propose including it from the start**, because props can
file it when DFW lands south.

## KATL

All STARs are for jets only.

| Corner | Meter fix | STAR | Landing | Source |
|---|---|---|---|---|
| NW | **CHPPR** 41 nm, 319° | CHPPR1 | Both | [chart](https://aeronav.faa.gov/d-tpp/2613/00026CHPPR.PDF), [routes](https://aeronav.faa.gov/d-tpp/2613/00026CHPPR_C2.PDF), CIFP |
| NW | **GLAVN** 40 nm, 309° | GLAVN2 | Both | [chart](https://aeronav.faa.gov/d-tpp/2613/00026GLAVN.PDF), [routes](https://aeronav.faa.gov/d-tpp/2613/00026GLAVN_C2.PDF), CIFP |
| NE | **ONDRE** 40 nm, 034° | ONDRE1 | Both | [chart](https://aeronav.faa.gov/d-tpp/2613/00026ONDRE.PDF), [routes](https://aeronav.faa.gov/d-tpp/2613/00026ONDRE_C2.PDF), CIFP |
| NE | **OZZZI** 40 nm, 047° | OZZZI2 | Both | [chart](https://aeronav.faa.gov/d-tpp/2613/00026OZZZI.PDF), [routes](https://aeronav.faa.gov/d-tpp/2613/00026OZZZI_C2.PDF), CIFP |
| SW | **HOBTT** 40 nm, 227° | HOBTT3 | West | [chart](https://aeronav.faa.gov/d-tpp/2613/00026HOBTT.PDF), CIFP |
| SW | **GNDLF** 45 nm, 226° | GNDLF3 | East | [chart](https://aeronav.faa.gov/d-tpp/2613/00026GNDLF.PDF), CIFP |
| SE | **SITTH + JJEDI** 40 nm, 131° | SITTH3 | East | [chart](https://aeronav.faa.gov/d-tpp/2613/00026SITTH.PDF), CIFP |
| | | JJEDI4 | West | [chart](https://aeronav.faa.gov/d-tpp/2613/00026JJEDI.PDF), CIFP |

- **HOBTT and GNDLF** both follow SMAWG, 54 nm out. If one pilot files each STAR,
  they could meet there, so I propose spacing both at **SMAWG** too.
- **CHPPR and GLAVN**, and **ONDRE and OZZZI**, merge closer in: for example ONDRE1 and
  OZZZI2 both cross GAASS or FRYES when landing east. Runway spacing alone may not
  cover those merges, so milestone 4 must check spacing there.

## Not yet verified

- **How close pilots fly to these fixes.** The recorder will show this.
- **Transition times to the runway.** Most STARs end in vectors, so these must be
  measured.
- **The two days before 24 December.** CHPPR1 and GLAVN2 are marked as changed in this
  cycle; the charts in force until then may differ.
