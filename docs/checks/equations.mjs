// Checks the hand transcription in docs/equations.md against the numbers printed
// in the source papers, and backs up the claims made in docs/design.md.
// This is a documentation check, not the engine. No dependencies.
//
//   node docs/checks/equations.mjs

let failed = 0;
const near = (a, b, tol) => Math.abs(a - b) <= tol;
function check(name, ok, detail = "") {
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${name}${detail ? `  [${detail}]` : ""}`);
}
const section = (s) => console.log(`\n${s}`);

// ---------------------------------------------------------------------------
section("TP-2014 eq. (1): distance to time, against Table 2 (130 kt)");
const secs = (nm, kt) => (3600 * nm) / kt;
for (const [nm, printed] of [[2.5, 69], [4, 111], [5, 138], [6, 166], [7, 194], [8, 222]])
  check(`${nm} nm at 130 kt = ${printed} s`, Math.round(secs(nm, 130)) === printed, secs(nm, 130).toFixed(2));

section("TP-2014 eqs. (11)-(13): delay distribution");
const ddfC = (d, max) => Math.max(0, d - max);
const ddfT = (d, max) => Math.min(d, max);
check("DDF_C + DDF_T = d", [0, 59, 60, 61, 400].every((d) => ddfC(d, 60) + ddfT(d, 60) === d));

section("TP-2014 eq. (39): trial schedules K = P! * Q^P");
const K = (p, q) => [...Array(p)].reduce((f, _, i) => f * (i + 1), 1) * q ** p;
check("P=2, Q=2 gives 8", K(2, 2) === 8);
check("P=3, Q=3 gives 162", K(3, 3) === 162);
check("P=1, Q=3 gives 3", K(1, 3) === 3);

// ---------------------------------------------------------------------------
section("TP-2014 Fig. 5: positions measured from the drawing, in caption units");
{
  // Pixels in the embedded image (y grows downwards), 19.5 px per caption unit.
  const u = (y) => (297 - y) / 19.5;
  const rtaR1Ai = u(297), rtaR2Bj = u(273), prevR1 = u(244), prevR2 = u(297);
  const d12 = 92 / 19.5, d21 = 97 / 19.5, sep = 50 / 19.5;
  const aOnR2 = Math.max(rtaR1Ai + d12, prevR2 + sep);
  const bOnR1 = Math.max(rtaR2Bj + d21, prevR1 + sep);
  const delayA = bOnR1 - rtaR2Bj + (aOnR2 - rtaR1Ai);
  const slotA = rtaR1Ai + d12 - prevR2 - sep + (rtaR2Bj + d21 - prevR1 - sep); // eq. (37), both flights
  const aOnR1 = Math.max(rtaR1Ai, prevR1 + sep);
  const bOnR2 = Math.max(rtaR2Bj, prevR2 + sep);
  const delayB = aOnR1 - rtaR1Ai + (bOnR2 - rtaR2Bj);
  check("(a) total delay rounds to 10", Math.round(delayA) === 10, delayA.toFixed(1));
  check("(a) total slot loss rounds to 3", Math.round(slotA) === 3, slotA.toFixed(1));
  check("(b) total delay rounds to 7", Math.round(delayB) === 7, delayB.toFixed(1));
  check("(a) FCFS really does pick R2 for A_i", aOnR2 < aOnR1);
}

section("TP-2014 Fig. 3e: is the drawing consistent with eqs. (6) and (10)-(16)?");
{
  // Pixels above the baseline in the embedded image.
  const f = { A1: [127.5, 86, 191.5], B2: [71.5, 45.5, 112.5], B3: [108.5, 45.5, 150.5], B4: [161.5, 45.5, 229.5], A2: [184.5, 86, 267.5] };
  const bad = Object.entries(f).filter(([, [fix, tt, rwy]]) => fix + tt > rwy + 2).map(([k]) => k);
  check("A1, A2, B2, B3 are drawn with STA_FF + T_t later than STA", bad.sort().join() === "A1,A2,B2,B3", bad.join());
}

// ---------------------------------------------------------------------------
section("Basic order vs PAFCFS (our integer fixture, same shape as Figs. 3 and 4)");
const fx = {
  eta: { A: [68, 87], B: [22, 34, 49, 60] }, tt: { A: 86, B: 45 }, tit: 38, Tit: 50, dmax: 0,
};
function ffit(etas, tit) {
  const o = [];
  etas.forEach((e, i) => o.push(i ? Math.max(e, o[i - 1] + tit) : e));
  return o;
}
function basicOrder({ eta, tt, tit }) {
  return Object.keys(eta).flatMap((g) => ffit(eta[g], tit).map((t, i) => [t + tt[g], g + (i + 1)]))
    .sort((a, b) => a[0] - b[0] || (a[1] < b[1] ? -1 : 1)).map((x) => x[1]).join(" ");
}
function pafcfs({ eta, tt, tit, Tit, dmax }) {
  const next = {}, lastFix = {}, out = [];
  let lastRwy = -Infinity;
  for (const g in eta) next[g] = 0;
  while (Object.keys(eta).some((g) => next[g] < eta[g].length)) {
    const c = Object.keys(eta).filter((g) => next[g] < eta[g].length).map((g) => {
      const fit = Math.max(eta[g][next[g]], (lastFix[g] ?? -Infinity) + tit); // eqs. (4)/(20)/(21)
      return { g, fit, rta: fit + tt[g] };                                    // eqs. (22)/(23)
    }).sort((a, b) => a.rta - b.rta || (a.g < b.g ? -1 : 1))[0];
    const sta = Math.max(c.rta, lastRwy + Tit);                               // eq. (9)
    const fix = c.fit + ddfC(sta - c.rta, dmax);                              // eqs. (10), (11), (15)
    out.push({ id: c.g + ++next[c.g], fix, sta, tt: tt[c.g] });
    lastFix[c.g] = fix; lastRwy = sta;
  }
  return out;
}
{
  check("basic method: B1 B2 B3 A1 B4 A2 (as Fig. 3b)", basicOrder(fx) === "B1 B2 B3 A1 B4 A2", basicOrder(fx));
  const p = pafcfs(fx);
  check("PAFCFS: A1 moves ahead of B3 (as Fig. 4c)", p.slice(0, 4).map((x) => x.id).join(" ") === "B1 B2 A1 B3", p.map((x) => x.id).join(" "));
  check("PAFCFS: STA >= STA_FF + T_t for every flight", p.every((x) => x.sta >= x.fix + x.tt));
}

section("Why the meter fix time must be rechecked against the runway time (step 5 of the basic method)");
{
  // Same gate, 60 s in trail. Leader to busy R1 (320 s late), follower to empty R2. T_t = 600, dTmax = 120.
  const lead = { fit: 0, sta: 0 + 600 + 320 }, trail = { fit: 60, sta: 60 + 600 };
  const leadFix = lead.fit + ddfC(320, 120);            // 200
  const trailFix = Math.max(leadFix + 60, trail.fit);   // eq. (16) gives 260
  check("eq. (16) gives a fix time that makes the runway time impossible", trailFix + 600 > trail.sta,
    `fix ${trailFix} + 600 = ${trailFix + 600} > runway ${trail.sta}`);
}

// ---------------------------------------------------------------------------
section("Wong Table 4: order of consideration");
{
  const m = (h, mm, s = 0) => (h * 60 + mm) * 60 + s;
  const flights = { A: [["A1", m(12, 0), m(12, 12)], ["A2", m(12, 2), m(12, 14)]], B: [["B1", m(12, 0), m(12, 15)], ["B2", m(12, 1), m(12, 16)]], C: [["C1", m(12, 0), m(12, 10)], ["C2", m(12, 3), m(12, 13)]] };
  const want = { C1: m(12, 10), A1: m(12, 12), C2: m(12, 13, 30), A2: m(12, 15), B1: m(12, 16, 30), B2: m(12, 18) };
  const got = {}, order = []; let last = -Infinity;
  while (Object.values(flights).some((q) => q.length)) {
    const q = Object.values(flights).filter((x) => x.length).sort((a, b) => a[0][2] - b[0][2])[0];
    const [id, , eta] = q.shift(); last = Math.max(eta, last + 90); got[id] = last; order.push(id);
  }
  check("order C1 A1 C2 A2 B1 B2", order.join(" ") === "C1 A1 C2 A2 B1 B2", order.join(" "));
  check("all six runway STAs match the table", Object.keys(want).every((k) => want[k] === got[k]));
}

section("Wong Fig. 40: acceptance-rate bins");
const top = [0,1,0,0,0,0,0,1,0,0,0,0,0,0,1,0,0,0,0,0,2,1,0,2,2,1,1,1,1,0,0,0,2,1,1,1,1,1,1,1,1,1,1,1,1,0,0,0,1];
const bins = [...top].reverse(); // earliest first
/** Wong sec. II.I.11. Returns the bin that is accepted, plus a trace. */
function wongRate(b, pta, N, W) {
  const trace = [];
  for (;;) {
    let full = -1;
    for (let end = pta; end < pta + W; end++) {
      let n = 0; for (let i = Math.max(0, end - W + 1); i <= end; i++) n += b[i] ?? 0;
      if (end === pta) trace.push(`first=${n}`);
      if (n >= N) { full = end; trace.push(`full=${n}`); break; }
    }
    if (full < 0) return { bin: pta, trace };
    pta = full + 1;
  }
}
{
  const r = wongRate(bins, 19, 20, 20);
  check("49 bins read", top.length === 49);
  check("(A) first window count is 15", r.trace[0] === "first=15");
  check("(B) and (C) stop at a count of 20", r.trace.filter((x) => x === "full=20").length === 2, r.trace.join(" "));
  check("accepted at PTA'' (20th bin from the top)", top.length - 1 - r.bin === 19);
}

section("Hourly rate to rate per window (Wong pp. 7, 38)");
const perWindow = (rate, min) => Math.floor((rate * min) / 60);
check("96/h = 24 per 15 min, 16 per 10 min", perWindow(96, 15) === 24 && perWindow(96, 10) === 16);
check("120/h = 20 per 10 min; 117/h = 19 per 10 min (114/h, 3 left over)", perWindow(120, 10) === 20 && perWindow(117, 10) === 19);

section("Bins alone do not protect ANY window (why design.md adds an exact check)");
{
  // N = 20 per 600 s. One flight at 29 s, one per bin in bins 1-19, one at 600 s.
  const t = [29, ...[...Array(19)].map((_, i) => 30 * (i + 1)), 600];
  const b = []; t.forEach((x) => (b[Math.floor(x / 30)] = (b[Math.floor(x / 30)] ?? 0) + 1));
  let maxBin = 0;
  for (let e = 0; e < 40; e++) { let n = 0; for (let i = Math.max(0, e - 19); i <= e; i++) n += b[i] ?? 0; maxBin = Math.max(maxBin, n); }
  const maxAny = Math.max(...t.map((s) => t.filter((x) => x >= s && x < s + 600).length));
  check("every 20-bin window holds 20, but a real 600 s window holds 21", maxBin === 20 && maxAny === 21, `${maxBin} vs ${maxAny}`);
}

// ---------------------------------------------------------------------------
section("Miles-in-trail gap (PROMPT.md formula)");
const gap = (S, d, Vl, Vf) => Math.max((3600 * S) / Math.min(Vl, Vf), Vf > Vl ? 3600 * (S / Vl + d * (1 / Vl - 1 / Vf)) : 0);
{
  const g = gap(20, 100, 420, 460);
  check("S=20 d=100 Vl=420 Vf=460 is about 246 s", near(g, 246, 0.5), g.toFixed(2));
  const milesAtD = (x) => ((x / 3600 - 100 * (1 / 420 - 1 / 460)) * 420);
  check("that gap leaves exactly 20 nm when the follower reaches d", near(milesAtD(g), 20, 1e-9));
  const pack = secs(20 + 100 * (1 - 420 / 460), 460); // build-data formula, measured as the leader crosses
  check("the build-data formula leaves less than 20 nm", milesAtD(pack) < 20, `${pack.toFixed(1)} s, ${milesAtD(pack).toFixed(1)} nm`);
}

section("Release window arithmetic: 20 MIT at 450 kt, FAA window -120/+60 s");
{
  const g = secs(20, 450), row = (n, b) => console.log(`      ${n.padEnd(44)} ${String(g + b).padStart(4)} s  ${(3600 / (g + b)).toFixed(1).padStart(5)}/h  ${((g + b) * 450 / 3600).toFixed(1)} nm`);
  row("overflight, overflight", 0);
  row("overflight, departure (120 ahead)", 120);
  row("departure, overflight (60 behind)", 60);
  row("departure, departure (60 + 120)", 180);
  row("departure, departure with a -30/+30 s window", 60);
  check("1 minute at 450 kt is 7.5 nm", (450 / 60) === 7.5);
}

section("Chance that spacing holds (ILLUSTRATION: assumed errors, nothing measured)");
{
  // Overflight leader error N(0,20 s); departure follower: uniform in the window + N(0,40 s).
  const Phi = (z) => { const t = 1 / (1 + 0.2316419 * Math.abs(z)); const p = 0.3989422804 * Math.exp(-z * z / 2) * t * (0.319381530 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429)))); return z > 0 ? 1 - p : p; };
  const sigma = Math.hypot(20, 40);
  const hold = (early, late, buf) => { let s = 0; const n = 2000; for (let i = 0; i < n; i++) s += Phi((-early + ((i + 0.5) / n) * (early + late) + buf) / sigma); return s / n; };
  for (const [e, l] of [[120, 60], [60, 60], [30, 30]])
    console.log(`      window -${e}/+${l}: ` + [0, 30, 60, 120, 180].map((b) => `buffer ${b} s ${(100 * hold(e, l, b)).toFixed(0)}%`).join(", "));
}

console.log(failed ? `\n${failed} check(s) FAILED` : "\nAll checks passed");
process.exit(failed ? 1 : 0);
