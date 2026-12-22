# Meter fixes and joins: KDFW and KATL

**Status: approved on 22 December 2026 as a starting point**, with the joins below added.
Everything is in `config/airports/KDFW.json` and `config/airports/KATL.json`: change a
file and the app follows it. No code changes are needed.

Real TBFM meter fix lists are not public, so these are our substitute. Fixes, STARs and
joins come from FAA cycle **2613, effective 24 December 2026 to 21 January 2027**: the
chart of each STAR, and the CIFP for positions and leg order. WILBR1, CQY3 and UKW8 are
not in the CIFP for KDFW, so their legs are from the NASR. Distances are from the airport
reference point.

## The rule

1. All transitions of a STAR are one sequence from the place where the last of them joins.
2. The meter fix is at that join or after it, about 40-60 nm out.
3. Spacing is also checked at **every** earlier join, at the old corner fix, and where
   different STARs merge after the meter fix. `buildNetwork` finds these from the FAA data
   by itself, so a new cycle needs no hand-made list.
4. The landing direction in use chooses the STAR. In a change of direction, flights on the
   old and the new STAR share one sequence at every place both STARs cross.

Spacing is 5 nm at fixes 30 nm out or more, 3 nm at closer joins, and more behind a super.

## KATL

| STAR | Landing | Joins, from the outside in | Meter fix | Moved? |
|---|---|---|---|---|
| CHPPR1 | Both | CHPPR 41 nm (from LEMKE, OWNNS) | CHPPR | No |
| GLAVN2 | Both | GLAVN 40 (from MADDX, AAARN) | GLAVN | No |
| ONDRE1 | Both | PUPDG 145 (ADEIN, THERZ); STRWY 50 (ZPPLN, KNOWW) | **STRWY** | **Yes, from ONDRE.** ONDRE still checked |
| OZZZI2 | Both | WINNG 56 (DNIKK, GBAKE) | **WINNG** | **Yes, from OZZZI.** OZZZI still checked |
| HOBTT3 | West only | AZZOG 66 (GIMLY, ROHUN); SMAWG 54 (six legs) | **SMAWG** | **Yes, from HOBTT.** HOBTT still checked |
| GNDLF3 | East only | the same as HOBTT3 | **SMAWG** | **Yes, from GNDLF.** GNDLF still checked |
| JJEDI4 | West only | LAYUH 80 (EEWOK, MELNM, SKWKR); NEWHP 88 (LARZZ, TYFTR); JJEDI 40 (CHWEE, BBFET, WOKIE) | JJEDI | No |
| SITTH3 | East only | LAYUH 80; NEWHP 88; SITTH 40 (LAYUH, AATAT, FORCC) | SITTH | No |

SITTH and JJEDI are 67 ft apart, so the app treats them as one place.

**Merges after the meter fix, also checked:**

| Landing | Place | STARs |
|---|---|---|
| West | RAIIN (26s), EAGYL (27s, 28) | CHPPR1, GLAVN2, HOBTT3 |
| West | POSEY | ONDRE1, OZZZI2 |
| East | NAVVY (09s, 10) | CHPPR1, GLAVN2 |
| East | GAASS (08s), FRYES (09s, 10) | ONDRE1, OZZZI2, SITTH3 |

KLOWD and SHURT are found the same way.

## KDFW

| STAR | Landing | Joins, from the outside in | Meter fix | Moved? |
|---|---|---|---|---|
| SEEVR4 | South | PLEZE 130; PROWD 110; SEEVR 51 | **SEEVR** | **Yes, from BRDJE.** BRDJE still checked |
| BRDJE5 | North | the same as SEEVR4 | **SEEVR** | **Yes, from BRDJE.** BRDJE still checked |
| WILBR1 | Both | MAMEE 131; GLOVE 113; OKUCI 60; BYP 56; WILBR 49 | **SEEVR** (1) | **Yes, from BRDJE.** WILBR and BRDJE checked |
| BEREE3 | South | POWND 82; BEREE 52 | BEREE | No |
| WHINY4 | North | the same as BEREE3 | BEREE | No |
| CQY3 | Both | MLU 254; FZT 91; CQY 60 | **CQY** | **Yes, from BEREE.** BEREE checked by position |
| YEAGR4 | South | MLU 254; FZT 91; SNOWE 74; CQY 60; YEAGR 41 | YEAGR | No |
| BOOVE7, SHMPP3 | South; both | BOOVE 43 | BOOVE | No |
| SOCKK4, ZROBA1 | North; both | BOOVE 43 | BOOVE | No |
| VKTRY2 | South | KWANA 139; FAWNT 82; VKTRY 42 | VKTRY | No |
| JOVEM6 | North | the same as VKTRY2 | VKTRY | No |
| UKW8 | Both | MOOSE 88; UKW 55 | **UKW** | **Yes, from VKTRY.** VKTRY checked by position |

1. **The one exception to the rule.** The last join, WILBR, is 2.1 nm *after* SEEVR. WILBR1
   passes within 1 nm of SEEVR without naming it. Using SEEVR keeps one meter fix for the
   whole corner, and WILBR is checked as well, so no join is missed.

**ATC assigned STARs** use their own fix when a pilot has one:

| STAR | Joins | Meter fix |
|---|---|---|
| FINGR1 | MAMEE 131; GLOVE 113; MONTE 69; BYP 56; FINGR 42 | FINGR |
| TILLA3, PAWLZ3 | KNEAD 43 | KNEAD |
| CAINE2, DAWGZ2 | none: one transition | CAINE |
| CABBY2, FORNY3 | none: one transition | DODJE |
| GIBBI2, SHAAM2 | none: a single line | GREGS |

Places where **different** KDFW STARs merge are found and checked too, such as PRIZZ, OUTLN,
POPSY, GLOKK and COWNE, and closer in CURLE, DIETZ, SILER and TACKE.

## Old, wrong or missing STARs

| What the pilot filed | What the app does |
|---|---|
| An old number, such as OZZZI1 | Uses the current one and says so |
| The STAR for the other landing direction | Uses the one for the same corner in use now, and says so. If the flight is already on a part only the filed STAR has, it stays on it and is spaced at every shared place |
| No STAR, or one we do not know | Matched by position: a path within 5 nm of a meter fix counts |
| Nothing that crosses a meter fix | Gets a runway time only, and says so |
| No usable plan or position | Listed under "Not scheduled" with the reason |

**KATL has no STAR for props or turboprops**, so they usually get a runway time only.

## Charts

| Airport | STARs |
|---|---|
| KATL | [CHPPR](https://aeronav.faa.gov/d-tpp/2613/00026CHPPR.PDF), [GLAVN](https://aeronav.faa.gov/d-tpp/2613/00026GLAVN.PDF), [ONDRE](https://aeronav.faa.gov/d-tpp/2613/00026ONDRE.PDF), [OZZZI](https://aeronav.faa.gov/d-tpp/2613/00026OZZZI.PDF), [HOBTT](https://aeronav.faa.gov/d-tpp/2613/00026HOBTT.PDF), [GNDLF](https://aeronav.faa.gov/d-tpp/2613/00026GNDLF.PDF), [JJEDI](https://aeronav.faa.gov/d-tpp/2613/00026JJEDI.PDF), [SITTH](https://aeronav.faa.gov/d-tpp/2613/00026SITTH.PDF) |
| KDFW | [SEEVR](https://aeronav.faa.gov/d-tpp/2613/06039SEEVR.PDF), [BRDJE](https://aeronav.faa.gov/d-tpp/2613/06039BRDJE.PDF), [WILBR](https://aeronav.faa.gov/d-tpp/2613/06039WILBR.PDF), [BEREE](https://aeronav.faa.gov/d-tpp/2613/06039BEREE.PDF), [WHINY](https://aeronav.faa.gov/d-tpp/2613/06039WHINY.PDF), [CQY](https://aeronav.faa.gov/d-tpp/2613/06039CEDARCREEK.PDF), [YEAGR](https://aeronav.faa.gov/d-tpp/2613/06039YEAGR.PDF), [BOOVE](https://aeronav.faa.gov/d-tpp/2613/06039BOOVE.PDF), [SOCKK](https://aeronav.faa.gov/d-tpp/2613/06039SOCKK.PDF), [SHMPP](https://aeronav.faa.gov/d-tpp/2613/06039SHMPP.PDF), [ZROBA](https://aeronav.faa.gov/d-tpp/2613/06039ZROBA.PDF), [VKTRY](https://aeronav.faa.gov/d-tpp/2613/06039VKTRY.PDF), [JOVEM](https://aeronav.faa.gov/d-tpp/2613/06039JOVEM.PDF), [UKW](https://aeronav.faa.gov/d-tpp/2613/06039BOWIE.PDF), [CAINE](https://aeronav.faa.gov/d-tpp/2613/06039CAINE.PDF), [DAWGZ](https://aeronav.faa.gov/d-tpp/2613/06039DAWGZ.PDF), [FINGR](https://aeronav.faa.gov/d-tpp/2613/00106FINGR.PDF), [CABBY](https://aeronav.faa.gov/d-tpp/2613/06039CABBY.PDF), [FORNY](https://aeronav.faa.gov/d-tpp/2613/06039FORNY.PDF), [TILLA](https://aeronav.faa.gov/d-tpp/2613/06039TILLA.PDF), [PAWLZ](https://aeronav.faa.gov/d-tpp/2613/06039PAWLZ.PDF), [GIBBI](https://aeronav.faa.gov/d-tpp/2613/06039GIBBI.PDF), [SHAAM](https://aeronav.faa.gov/d-tpp/2613/06039SHAAM.PDF) |

## Not yet verified

- **How close pilots fly to these fixes.** Recordings will show this.
- **Times from the meter fix to the runway.** Most STARs end in vectors. The app assumes the
  flight joins final 10 nm out, by the shortest sensible path. Ours.
- **5 nm at the fixes.** The smallest value in the NASA paper. Real ones are not public.
- **The two days before 24 December.** CHPPR1 and GLAVN2 changed in this cycle.
