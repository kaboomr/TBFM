# Equations and worked examples

Transcribed from page images of the two NASA papers, not from extracted text.
The uploaded PDFs were compared with the copies NTRS serves today: every page
renders identically.

- **TP** = NASA/TP-2014-218302, Erzberger and Itoh, 2014. Page numbers are the
  printed ones; the PDF page is 6 higher.
- **Wong** = NASA/TM-2000-209586, Wong, 2000. The PDF page is 8 higher.

`node docs/checks/equations.mjs` recomputes the examples marked ✔ from this
transcription and compares them with the printed answers. All pass.

**Units.** Times are UTC seconds, distances nautical miles, speeds knots of
groundspeed. The papers leave out the 3600 that converts nm/kt to seconds; it is
written out here.

**Names.** The papers say "meter gate" or "feeder fix" (subscript FF); we say
meter fix.

| Here | TP | Wong | Meaning |
|---|---|---|---|
| ETA_fix | ETA_FF | ETA_mf | Estimated time at the meter fix |
| STA_fit | STA_FFit | preliminary STA_mf | Meter fix time with in-trail spacing only |
| STA_fix | STA_FF | STA_mf | Final scheduled meter fix time |
| T_t | T_t | T_mf->rwy | Undelayed time from meter fix to runway |
| RTA | RTA | PTA_rwy | Earliest runway time, before runway spacing |
| STA_rwy | STA | STA_rwy | Scheduled runway time |
| d | d | Delay_rwy | STA_rwy − RTA |
| t_it / T_it | t_it / T_it | t_sep | Time spacing at the fix / runway |
| dTmax | dTmax | "maximum delay absorbed in the TRACON" | Terminal delay limit |

## 1. Spacing distance to time

**TP eq. 1, p. 6; Wong eq. 6, p. 35** ✔

    t_it = 3600 * d_it / v_g        (meter fix)
    T_it = 3600 * D_it / V_g        (runway)

v_g and V_g are the predicted groundspeed of the **trailing** aircraft (TP
nomenclature, p. 4). Wong does not say which aircraft. At the meter fix, d_it is
"not less than 5 nautical miles" (TP p. 4).

TP Table 2 (130 kt): 2.5 nm = 69 s, 4 = 111, 5 = 138, 6 = 166, 7 = 194, 8 = 222.
TP says the real conversion integrates the speed profile down final (p. 6), so
constant speed is an approximation. TP Table 1's wake distances are obsolete; see
section 9.

**Wake buffer** (Wong p. 36): an optional distance added to every wake value to
cover uncertainty. **Runway occupancy time** (Wong p. 38): seconds *added to* the
time converted from distance, not a separate minimum.

## 2. Freeze

**TP eq. 2, p. 9.** A flight crosses the freeze horizon at t_F, when

    ETA_fix − t_F <= Δ_F            Δ_F typically 15-20 min

**Wong pp. 8-9.** STA-frozen when ETA_fix is M minutes or less away; typically 19
for jets. Sequence-frozen at **N + M** minutes; N is typically 5. So the sequence
freezes at about 24 minutes to go, before the STA does. Both vary by stream and
site.

## 3. Basic method: several meter fixes, one runway (TP sec. 3.2, pp. 13-19)

    ETA_rwy(i) = ETA_fix(i) + T_t(i)                                       (3)

Step 1, spacing at each fix, first come first served:

    STA_fit(1) = ETA_fix(1)
    STA_fit(i) = max{ ETA_fix(i), STA_fit(i−1) + t_it(i−1, i) }            (4)(5)

Step 2, landing order:

    RTA(i) = STA_fit(i) + T_t(i)                                           (6)(7)

Flights from the same fix on the same route must not overtake: raise the faster
one's T_t by the least amount that restores fix order (p. 15). Then merge all RTAs
in time order (8). Break ties with something fixed, such as callsign.

Step 3, runway times, in landing order p = 1, 2, ...:

    STA_rwy(1) = RTA(1)
    STA_rwy(p) = max{ RTA(p), STA_rwy(p−1) + T_it(p−1, p) }                (9)
    d(p) = STA_rwy(p) − RTA(p) = STA_rwy(p) − STA_fit(p) − T_t(p)          (10)

Blocked periods and reserved slots are skipped in the same step (p. 16).

Step 4, delay split ✔ (dTmax may differ by meter fix, p. 18):

    DDF_C(d) = 0 if d <= dTmax, else d − dTmax       (Center)              (11)
    DDF_T(d) = d if d <= dTmax, else dTmax           (terminal)            (12)
    DDF_C(d) + DDF_T(d) = d                                                (13)

Step 5, final meter fix times, for each fix, earliest first:

    first flight at a fix:   STA_fix(1) = ETA_fix(1) + DDF_C(d(1))         (14)
    first flight to land:    STA_fix(1) = STA_rwy(1) − T_t(1) = ETA_fix(1) (17)
    others:                  STA_fix(i) = max{ STA_fix(i−1) + t_it(i−1, i),
                                               STA_fit(i) + DDF_C(d(i)) }  (15)(16)(18)(19)

> **Flaw we must guard against** ✔ When the first term of (16) wins,
> STA_fix + T_t can be later than STA_rwy, which was already set in step 3. The
> flight cannot make its runway time. Example (ours): same fix, 60 s in trail,
> T_t = 600, dTmax = 120. The leader is 320 s late for a busy runway and the
> follower has an empty one. The follower gets fix 260 and runway 660, but
> 260 + 600 = 860.

## 4. Pushback-adjusted method, PAFCFS (TP pp. 20-22)

This is the method operational TMA uses (p. 22). Instead of fixing the landing
order first, schedule one flight at a time:

1. Take the next flight at each fix. Set STA_fit from the leader's **final**
   STA_fix, so pushed-back delay is included:

        STA_fit(A1) = ETA_fix(A1)                                          (20)
        STA_fit(B3) = STA_fix(B2) + t_it(B2, B3)                           (21)

2. RTA = STA_fit + T_t for each (22)(23). Schedule the one with the lowest RTA.
3. Compute its STA_rwy, DDF_C and STA_fix as in section 3. Repeat.

Eq. 21 as printed omits ETA_fix. We use max{ETA_fix(B3), ...} as in eq. 4;
otherwise a late flight could be scheduled before its ETA.

Within one fix this method cannot hit the flaw above, because each STA_fit already
includes the leader's pushback. Frozen flights can bring it back, so we still
check.

**Order difference.** Fig. 3b lands B1 B2 B3 A1 B4 A2; Fig. 4c lands B1 B2 A1 B3.
Our own integer example of the same shape reproduces both ✔

## 5. Several runways (TP sec. 3.3, pp. 22-26)

    RTA_Rj(i) = STA_fit(i) + T_t,Rj(i)         for each runway j           (24)-(27)
    preferred runway RP(i) = the one with the smallest T_t                 (28)(29)
    first-come order = increasing RTA at the preferred runway              (30)(31)
    RTA_R2(i) = RTA_R1(i) + Δ21(i),  Δ21 = T_t,R2 − T_t,R1 > 0              (32)
    STA_Rj(p) = max{ RTA_Rj(p), STA_Rj(p−1) + T_it(p−1, p) }               (33)(34)

With PAFCFS, the flight with the lowest RTA on any eligible runway goes next, and
takes the runway giving the earliest STA (p. 25).

Possible slot loss when STA_R2(i) = RTA_R2(i) and STA_R1(i) > RTA_R2(i) (35)(36).
Its size:

    S_l(i) = RTA_R2(i) − STA_R2(previous on R2) − T_it(previous, i)        (37)

**Fig. 5** ✔ Order (a): total delay 10, slot loss 3. Order (b), swapped: 7 and 0.
The caption gives no units. Positions measured from the drawing give 9.7 / 3.1 and
6.6 for the delays and loss, so the numbers agree with the equations.

## 6. Optimising at the freeze horizon (TP sec. 4, pp. 27-32)

- Optimisation interval: 2-5 min wide, just outside the freeze horizon. The first
  P flights in it are optimised and frozen together.
- Influence horizon: about 10 min beyond the freeze horizon.
- Cost of trial k: `D(k)` = sum of STA_rwy for all flights below the influence
  horizon (38). Lowest wins.
- Number of trials: `K = P! * Q^P` for Q runways (39) ✔ 8 for (2,2), 162 for
  (3,3). Software then in use had P = 1 and three runways, so 3 trials.

**Late arrival** (sec. 4.3, p. 31): insert in ETA order at its fix, behind its
leader; give it the earliest time on any runway that moves no frozen flight; split
the delay; if the fix time now conflicts with a frozen fix time, revise. Flights
not yet frozen may be moved.

## 7. Choosing dTmax (TP sec. 5)

    F = (120 * d_C + 180 * d_T) / 60          extra fuel, lb; delays in s  (40)
    DOC = T * C_T + F * C_F                                                (41)
    F = 10 * DOC − 2 * T                                                   (42)

Rules of thumb: dTmax = N_pc for least delay, 2/3 N_pc for least fuel, with a
practical limit of about 180 s (pp. 37-38). DOC optimum: 120 s for N_pc = 180 and
60 s for N_pc = 90 (p. 40).

Published benchmark (pp. 36-37): one runway, 36 flights/h, 54 per 90-minute rush,
4 fixes with 2 streams each, over 1000 samples. Mean delay 280 s with no error;
with N_pc = 180 the increase is 80 s at dTmax = 0 and 11 s at dTmax = 180.
Eqs. 41 and 42 are recorded but not used.

## 8. Dynamic Planner (Wong)

### 8.1 Delay feedback (p. 23)

    T_mf->rwy = ETA_rwy − ETA_mf                                           (1)
    PTA_rwy = STA_mf + T_mf->rwy                                           (2)
    Delay_rwy = STA_rwy − PTA_rwy                                          (3)
    T_oma->mf = ETA_mf − ETA_oma                                           (4)
    STA_oma = STA_mf − T_oma->mf − AMDT      AMDT = "Amount of Delay Time" (5)

Delay beyond the terminal maximum is added to STA_mf. If that breaks a meter fix
constraint, the flight is **recomputed**, using the times just found as its
earliest allowed times.

### 8.2 Order of consideration (pp. 22-23)

From the flight with the earliest STA_mf in each super stream class, take the one
with the earliest **runway ETA**. TP's PAFCFS uses the earliest **RTA** instead.
They differ once delay builds up.

**Table 4** ✔ 60 s at the fix within a class, 90 s at the runway:

| Flight | Prelim. STA_mf | ETA_rwy | STA_rwy | Order |
|---|---|---|---|---|
| A1 | 12:00:00 | 12:12:00 | 12:12:00 | 2 |
| A2 | 12:02:00 | 12:14:00 | 12:15:00 | 4 |
| B1 | 12:00:00 | 12:15:00 | 12:16:30 | 5 |
| B2 | 12:01:00 | 12:16:00 | 12:18:00 | 6 |
| C1 | 12:00:00 | 12:10:00 | 12:10:00 | 1 |
| C2 | 12:03:00 | 12:13:00 | 12:13:30 | 3 |

### 8.3 Steps for an ordinary flight (pp. 31-33, Fig. 38)

- **1A-1D**, in fix order. If it has crossed the fix, use the crossing time.
  Otherwise PTA = max(ETA_mf, STA_mf of the flight ahead in the class); delay it to
  meet the Center constraints; store as temporary.
- **2A-2D.** Pick the next flight (8.2) and take its temporary STA_mf.
- **2E.** Adjust for flights already final. Take the later of this and the
  temporary time.
- **2F.** PTA_rwy = STA_mf + T.
- **2G.** Apply runway and airport constraints, then delay feedback.
- **2H.** If feedback broke a Center constraint, go back to 2A.
- **2I.** Store as final.

Center constraints: terminal, meter fix and gate acceptance rates, miles-in-trail,
blocked fix intervals. Runway constraints: airport and runway acceptance rates,
wake, wake buffer, occupancy time (pp. 30, 34).

### 8.4 Acceptance rate (pp. 7, 36-38)

30-second bins, each holding a count of flights. For a flight at PTA:

1. Take the window of the site's length that **ends** at PTA's bin; count.
2. If the count is below the rate per window, slide it one bin later and count
   again, until it no longer contains PTA's bin. Then PTA is accepted.
3. If any count reaches the rate, move PTA to the first bin after that window and
   start again.

Window: DFW 10 min, Denver 15 min. 96/h is 16 per 10 min or 24 per 15 min ✔

Uneven rates: 117/h becomes 19 per 10 min, and the 3 left over all went in the
first 10 minutes of each hour. Wong says controllers disliked this (p. 38).

Landed flights keep counting, except in modes 2-5 (p. 36).

**Fig. 40** ✔ 20 per 10 minutes. Bins from latest (top) to earliest; PTA is the
30th from the top:

    0 1 0 0 0 0 0 1 0 0 0 0 0 0 1 0 0 0 0 0 2 1 0 2 2 1 1 1 1
    0 <- PTA
    0 0 2 1 1 1 1 1 1 1 1 1 1 1 1 0 0 0 1

(A) first window holds 15. (B) a window reaches 20, so PTA moves to PTA′, 23rd from
the top. (C) 20 again, so to PTA″, 20th from the top. (D) never reaches 20:
accepted.

> **Limit of the method** ✔ Bins do not protect *every* 10-minute window. Flights
> at 29 s, one in each of the next 19 bins, and 600 s give at most 20 in any set of
> 20 bins, but 21 in the 600 s starting at 29 s. design.md adds an exact check.

### 8.5 Other constraints

- **Blocked interval** (p. 38): a PTA between start and end, inclusive, moves to
  the end time.
- **Constraint start times** (p. 34): the constraint in force depends on the
  flight's current time and can change as delay moves it.
- **Dependent runways** (p. 36): spaced as if they were one runway.

### 8.6 Freeze behaviour and special flights

Table 2 (p. 9), in short. "From" means only flights at or after a reference time.

| Mode | Flights | STA-frozen | Sequence-frozen | Other |
|---|---|---|---|---|
| 1 | one | re-sequence | re-sequence | re-sequence |
| 2 / 3 | all / from | re-sequence | re-sequence | re-sequence |
| 4 / 5 | all / from | keep order | keep order | re-sequence |
| 6 / 7 | all / from | keep STA | re-sequence | re-sequence |
| 8 / 9 | all / from | keep STA | keep order | re-sequence |
| 10 / 11 | all / from | keep STA | keep STA | re-sequence |

- Periodic update (at least 6 s since the last): mode 8. New flight, runway change
  or "find slot": 9. Rate, spacing or blocked-interval change: 5, which **moves
  frozen STAs** (Tables 3 and 10).
- Priority sets (Table 7, p. 28), first to last: flights before the reschedule
  time; manually scheduled; STA-frozen priority; STA-frozen; other priority; the
  rest.
- Proposed (not yet departed) flights are **not** scheduled until a controller
  enters a departure time (pp. 9, 26).
- A manual STA is frozen at once. Conflicts with other frozen flights are **left
  unresolved** (p. 10). We warn instead.
- ETA hovering (pp. 46-47): expected flights with no track yet are held outside the
  freeze horizon, from 180 s beyond it.

### 8.7 Runway allocation (pp. 38-45)

System Schedule Time = sum of runway STAs of **all** flights. Starting from the
default runway, switch only if it drops by more than D minutes.

**Worked example** (p. 45): 13R is the default at 45000.0 min; 18R with D = 0.0
gives 44996.0, so 18R leads; 17C with D = 1.0 gives 44995.5, only 0.5 better, so
18R stays; 17L is considered only from 17C. Result: 18R.

After a runway rate change, reconsider (p. 42):

1. Exactly one runway's rate rises: flights on runways with falling rates, plus
   flights not STA-frozen on steady ones.
2. More than one rises: flights on falling or rising runways, plus flights not
   STA-frozen on steady ones.
3. One or more fall and none rise: flights on falling runways only.

Flights with a manually locked runway are never moved.

### 8.8 Miles-in-Trail Advisor (pp. 45-46), recorded but not used in v1

    AR_i = s̄_i / d_i                                                      (7)
    α = AR_TRACON − ΣAR_i;  β = 0.1 AR_TRACON;  AR_req = max(α, β)         (8)-(10)
    d_j = s̄_j / AR_req                                                    (11)

s̄ is a class's mean groundspeed. The text shares AR_req between classes by traffic
count, so eq. 11 should use each class's share, AR_j.

## 9. FAA wake spacing on approach

**JO 7110.65BB para 5-5-4h**, checked on faa.gov on 22 Dec 2026. Minimum nm when
the leader is over the landing threshold. Blank means no wake minimum, so radar
separation applies.

| Leader ↓ Follower → | A | B | C | D | E | F | G | H | I |
|---|---|---|---|---|---|---|---|---|---|
| **A** | | 5 | 6 | 6 | 7 | 7 | 7 | 8 | 8 |
| **B** | | 3 | 4 | 4 | 5 | 5 | 5 | 5 | 6 |
| **C** | | | | | 3.5 | 3.5 | 3.5 | 5 | 6 |
| **D** | | 3 | 4 | 4 | 5 | 5 | 5 | 6 | 6 |
| **E** | | | | | | | | | 4 |
| **F** | | | | | | | | | 4 |
| **G, H, I** | | | | | | | | | |

The text calls this TBL 5-5-2, but its caption says TBL 5-5-4. TBL 5-5-3 beside it
is for "directly behind" and differs in five cells (B-I, C-I, D-H, D-I, F-I); do
not mix them up.

Runways less than 2,500 ft apart count as one. Terminal radar minimum is 3 nm; the
order allows 2.5 nm close to the runway under conditions.

## 10. Miles-in-trail gap (from PROMPT.md, ours)

    gap >= 3600 * S / min(Vl, Vf)
    gap >= 3600 * (S / Vl + d * (1/Vl − 1/Vf))          when Vf > Vl

The gap is timed between the two crossings of the fix. The second line leaves
exactly S nm when the follower reaches the point d nm past the fix.
S = 20, d = 100, Vl = 420, Vf = 460 gives 245.96 s ✔

tbfm-build-data.pdf's formula gives 224.6 s when measured as the leader crosses,
which leaves only 17.5 nm ✔

## 11. CAS to TAS (tbfm-reference.pdf E8)

    TAS = sqrt( 7RΘ * [ ( (1/δ) * { (1 + CAS² / (7RΘs))^3.5 − 1 } + 1 )^(2/7) − 1 ] )

R = 287.05287 J/(kg·K), Θ = air temperature in K, Θs = 288.15 K, δ = pressure
ratio, speeds in m/s. Secondary source. Tested in `packages/engine/test/atmosphere.test.ts`:
CAS equals TAS at sea level, and at low speed it matches the density rule
TAS = CAS / sqrt(σ). The atmosphere matches ICAO values at 0, 11 and 20 km.

## Please check

No equation or table was illegible. These are the places where the paper itself is
ambiguous or looks wrong, with the reading I chose:

1. **N_pc** (TP pp. 34-37). The text calls 90 and 180 s standard deviations, but
   the simulation uses a sum of three uniform variables and never says whether N_pc
   is that sum's standard deviation or its limit. **Decided 22 Dec 2026:
   standard deviation**, because those values match the 180 and 90 s the paper quotes
   for measured errors. It only affects comparison with the published benchmark.
2. **TP Fig. 3e is not drawn to its own equations.** As drawn, A1, A2, B2 and B3
   reach the fix too late to make their runway times. No figure in 3, 4 or 6 has
   numbers. **Decided 22 Dec 2026:** test the landing **order**,
   plus our own integer example, not the drawn positions.
3. **TP eq. 14** prints DDF_c(A1). Read as DDF_C(d(A1)).
4. **TP eq. 5** ends in B_M. Read as B_N.
5. **TP p. 31 and Fig. 4** write T_it at the meter fix. Read as t_it.
6. **Wong eq. 11**: see 8.8.

## Corrections to tbfm-reference.pdf

Its S1-S15 match TP, apart from S8 below.

| Item | Reference says | Paper says |
|---|---|---|
| S8 | Only the first-to-land flight is special | The first flight at each *other* fix also gets DDF_C (eq. 14) |
| S16 | Constant not extracted | F = (120 d_C + 180 d_T)/60 (eq. 40) |
| Slot loss | Not extracted | Eq. 37 |
| AMDT | Undefined | Amount of Delay Time |
| Runway configuration change | Pending event | Immediate (Table 10, event 3). Only event 16 is pending |
| Rate-change condition 1 | "Presumably exactly one" | Confirmed (p. 42) |
| Acceptance rate | 3600/R, or a cap per bin | Section 8.4 |
| Wake tables | "Directly behind" differs in four cells | Five; it missed D-I (faa.gov, 22 Dec 2026) |
| Schedule Time | Sum over the flight and those behind it | Sum over all flights (p. 44) |
