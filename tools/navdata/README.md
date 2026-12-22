# Navigation data

Run once per 28-day FAA cycle. Both products are free, public and need no account.

1. **NASR CSV files** for the cycle: APT, FIX, NAV, AWY, ARB, STAR and DP, from the
   [NASR subscription page](https://www.faa.gov/air_traffic/flight_info/aeronav/aero_data/NASR_Subscription/).
   The addresses look like
   `https://nfdc.faa.gov/webContent/28DaySub/extra/24_Dec_2026_FIX_CSV.zip`.
   Unzip them all into one folder.
2. **CIFP** for the same cycle, from the
   [CIFP page](https://www.faa.gov/air_traffic/flight_info/aeronav/digital_products/cifp/download/).
   Unzip it and find `FAACIFP18`.
3. Build:

```bash
node tools/navdata/build.ts --nasr FOLDER --cifp FAACIFP18 --out apps/web/public/nav
```

4. **Airports elsewhere**, from [OurAirports](https://ourairports.com/data/) (public domain): download
   `https://davidmegginson.github.io/ourairports-data/airports.csv` and run

```bash
node tools/navdata/world.ts --csv airports.csv --out apps/web/public/nav
```

The FAA asks users of the CIFP to pass on its error notices. They are on the CIFP page.

**Limits.** US data only. Foreign airways and most foreign fixes are missing,
so only the part of a route the data covers is used.
