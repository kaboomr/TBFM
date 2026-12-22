"""Publishes a compact wind and temperature grid from NOAA RAP.

    pip install -r tools/winds/requirements.txt
    python3 tools/winds/build.py winds.bin [--at 2026-12-22T14:00Z]

Source: NOAA RAP on AWS Open Data (public domain), s3://noaa-rap-pds, 20 km grid 252.
Only the needed fields are read, by byte range.

File layout: 4-byte little-endian header length, JSON header, then one signed byte per
value in the order time, field (u, v, t), level, latitude, longitude. u and v are m/s
towards east and north, t is degrees C, -128 means no data.
"""
import argparse
import concurrent.futures as cf
import datetime as dt
import json
import math
import struct
import sys
import tempfile
import time
import urllib.error
import urllib.request

import eccodes
import numpy as np

BUCKET = "https://noaa-rap-pds.s3.amazonaws.com"
LEVELS = [1000, 925, 850, 775, 700, 600, 500, 400, 350, 300, 250, 200, 150, 100]
LEADS = [0, 3, 6, 9, 12]
LAT0, LON0, STEP, NLAT, NLON = 20, -135, 1, 36, 76
FIELDS = {"UGRD": "u", "VGRD": "v", "TMP": "t"}


def fetch(url, byte_range=None, tries=4):
    request = urllib.request.Request(url, headers={"Range": f"bytes={byte_range}"} if byte_range else {})
    for attempt in range(tries):
        try:
            with urllib.request.urlopen(request, timeout=30) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            if e.code in (403, 404):
                return None
            error = e
        except OSError as e:
            error = e
        time.sleep(2**attempt)
    raise RuntimeError(f"{url}: {error}")


def url(run, lead):
    return f"{BUCKET}/rap.{run:%Y%m%d}/rap.t{run:%H}z.awp252pgrbf{lead:02d}.grib2"


def wanted_ranges(index):
    """Byte ranges of the fields we want. U and V share one message."""
    rows = [line.split(":") for line in index.decode().splitlines()]
    starts = sorted({int(r[1]) for r in rows})
    names = {f"{level} mb" for level in LEVELS}
    picked = sorted({int(r[1]) for r in rows if r[3] in FIELDS and r[4] in names})
    for start in picked:
        after = [s for s in starts if s > start]
        yield f"{start}-{after[0] - 1 if after else ''}"


class Lambert:
    """Lambert conformal grid with one standard parallel, on GRIB's spherical Earth."""

    def __init__(self, message):
        get = lambda k: eccodes.codes_get(message, k)
        if get("gridType") != "lambert" or get("Latin1InDegrees") != get("Latin2InDegrees"):
            raise RuntimeError("Unexpected grid")
        if get("iScansNegatively") or not get("jScansPositively") or not get("uvRelativeToGrid"):
            raise RuntimeError("Unexpected scan order or wind direction")
        self.nx, self.ny = get("Nx"), get("Ny")
        self.dx, self.dy = get("DxInMetres"), get("DyInMetres")
        self.lov = get("LoVInDegrees")
        self.n = math.sin(math.radians(get("Latin1InDegrees")))
        phi = math.radians(get("Latin1InDegrees"))
        self.rf = 6371229 * math.cos(phi) * math.tan(math.pi / 4 + phi / 2) ** self.n / self.n
        self.x0, self.y0 = self.project(get("latitudeOfFirstGridPointInDegrees"), get("longitudeOfFirstGridPointInDegrees"))

    def angle(self, lon):
        return self.n * np.radians((lon - self.lov + 540) % 360 - 180)

    def project(self, lat, lon):
        rho = self.rf / np.tan(np.pi / 4 + np.radians(lat) / 2) ** self.n
        a = self.angle(lon)
        return rho * np.sin(a), -rho * np.cos(a)

    def index(self, lat, lon):
        x, y = self.project(lat, lon)
        return (x - self.x0) / self.dx, (y - self.y0) / self.dy


def read_hour(run, lead, lat, lon):
    address = url(run, lead)
    index = fetch(address + ".idx")
    if index is None:
        raise RuntimeError(f"Missing {address}")
    out = np.full((3, len(LEVELS), NLAT, NLON), np.nan)
    grid = None
    # Several fields can share one message, so read each block as a small GRIB file.
    eccodes.codes_grib_multi_support_on()
    with cf.ThreadPoolExecutor(8) as pool:
        blocks = list(pool.map(lambda r: fetch(address, r), wanted_ranges(index)))
    for block in blocks:
        with tempfile.TemporaryFile() as f:
            f.write(block)
            f.seek(0)
            while (m := eccodes.codes_grib_new_from_file(f)) is not None:
                name, level = eccodes.codes_get(m, "shortName"), eccodes.codes_get(m, "level")
                if name in ("u", "v", "t") and level in LEVELS:
                    grid = grid or Lambert(m)
                    values = eccodes.codes_get_values(m).reshape(grid.ny, grid.nx)
                    values[values == eccodes.codes_get(m, "missingValue")] = np.nan
                    i, j = grid.index(lat, lon)
                    inside = (i >= 0) & (j >= 0) & (i <= grid.nx - 1) & (j <= grid.ny - 1)
                    i0 = np.clip(np.floor(i).astype(int), 0, grid.nx - 2)
                    j0 = np.clip(np.floor(j).astype(int), 0, grid.ny - 2)
                    fi, fj = i - i0, j - j0
                    mixed = (
                        values[j0, i0] * (1 - fi) * (1 - fj)
                        + values[j0, i0 + 1] * fi * (1 - fj)
                        + values[j0 + 1, i0] * (1 - fi) * fj
                        + values[j0 + 1, i0 + 1] * fi * fj
                    )
                    out["uvt".index(name), LEVELS.index(level)] = np.where(inside, mixed, np.nan)
                eccodes.codes_release(m)
    if grid is None or np.isnan(out[:, :, 20, 40]).any():
        raise RuntimeError(f"Fields missing from {address}")
    # Turn grid-relative wind to true north.
    a = grid.angle(lon)
    u, v = out[0].copy(), out[1].copy()
    out[0] = u * np.cos(a) + v * np.sin(a)
    out[1] = -u * np.sin(a) + v * np.cos(a)
    out[2] -= 273.15
    return out


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("out")
    parser.add_argument("--at", help="time wanted, e.g. 2026-12-22T14:00Z (default: now)")
    args = parser.parse_args()
    now = dt.datetime.now(dt.UTC)
    at = dt.datetime.fromisoformat(args.at) if args.at else now
    # Newest run whose last needed hour is out. Never a run made after the time asked for,
    # so a replay sees only what was known then. Runs appear about an hour late.
    run = at.replace(minute=0, second=0, microsecond=0)
    if args.at:
        run -= dt.timedelta(hours=1)
    for _ in range(12):
        if fetch(url(run, LEADS[-1]) + ".idx") is not None:
            break
        run -= dt.timedelta(hours=1)
    else:
        sys.exit("No RAP run found in the last 12 hours")
    lat, lon = np.meshgrid(LAT0 + STEP * np.arange(NLAT), LON0 + STEP * np.arange(NLON), indexing="ij")
    data = np.stack([read_hour(run, lead, lat.astype(float), lon.astype(float)) for lead in LEADS])
    header = json.dumps(
        {
            "source": "NOAA RAP (public domain)",
            "run": int(run.timestamp()),
            "times": [int((run + dt.timedelta(hours=h)).timestamp()) for h in LEADS],
            "levels": LEVELS,
            "lat0": LAT0, "lon0": LON0, "step": STEP, "nLat": NLAT, "nLon": NLON,
        }
    ).encode()
    packed = np.where(np.isnan(data), -128, np.clip(np.rint(np.nan_to_num(data)), -127, 127)).astype(np.int8)
    with open(args.out, "wb") as f:
        f.write(struct.pack("<I", len(header)) + header + packed.tobytes())
    print(f"RAP {run:%Y-%m-%d %H}Z, {packed.size / 1e6:.2f} MB, {np.isnan(data).mean():.0%} outside the RAP area")


if __name__ == "__main__":
    main()
