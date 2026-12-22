"""Builds config/performance/aircraft.json from the FAA Aircraft Characteristics Database.

    pip install openpyxl==3.1.5
    python3 tools/performance/build.py aircraft_data.xlsx

Download: https://www.faa.gov/airports/engineering/aircraft_char_database
Only FAA columns are read. The column of BADA model names is never touched.
"""
import json
import pathlib
import sys
import warnings

import openpyxl

warnings.filterwarnings("ignore")
rows = openpyxl.load_workbook(sys.argv[1], read_only=True)["ACD_Data"].iter_rows(values_only=True)
header = next(rows)
col = {name: header.index(name) for name in ("ICAO_Code", "Physical_Class_Engine", "Approach_Speed_knot", "CWT", "Class")}
engines = {"Jet": "jet", "Turboprop": "turboprop", "Turboshaft": "turboprop", "Piston": "piston", "Electric": "piston"}
types = {}
skipped = []
for r in rows:
    code, engine, speed, cwt, kind = (r[col[k]] for k in ("ICAO_Code", "Physical_Class_Engine", "Approach_Speed_knot", "CWT", "Class"))
    if not code or str(code).strip() in ("N/A", "tbd"):
        continue
    code = str(code).strip()
    if engine not in engines or str(cwt).strip() not in tuple("ABCDEFGHI"):
        skipped.append((code, engine, cwt))
        continue
    speed = int(speed) if isinstance(speed, (int, float)) and speed > 0 else None
    # Several rows can share a code. Keep the values that need the most room.
    old = types.get(code)
    if old and old[2] != cwt.strip():
        cwt = min(old[2], cwt.strip())  # earlier letter = heavier
    if old and old[1] and speed:
        speed = min(old[1], speed)  # slower needs more time for the same distance
    types[code] = [engines[engine], speed, cwt.strip()]
out = {
    "source": "FAA Aircraft Characteristics Database, downloaded 22 Dec 2026. Applies to every row.",
    "licence": "US Government work, public domain",
    "note": "Each row is [engine, approach speed in kt at maximum landing weight, CWT category]",
    "types": dict(sorted(types.items())),
}
path = pathlib.Path(__file__).parents[2] / "config/performance/aircraft.json"
body = ",\n".join(f"    {json.dumps(k)}: {json.dumps(v)}" for k, v in out.pop("types").items())
path.write_text(json.dumps(out, indent=2)[:-2] + ',\n  "types": {\n' + body + "\n  }\n}\n")
print(len(types), "types; skipped", skipped)
