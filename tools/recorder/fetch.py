"""Downloads finished recordings from GitHub Actions into data/recordings.

    python3 tools/recorder/fetch.py

Needs the GitHub CLI (gh), signed in. Files already here are not downloaded again.
"""
import io
import json
import pathlib
import subprocess
import zipfile

REPO = "kaboomr/TBFM"
OUT = pathlib.Path(__file__).resolve().parents[2] / "data" / "recordings"


def gh(path):
    return subprocess.run(["gh", "api", path], check=True, capture_output=True).stdout


def artifacts():
    page = 1
    while True:
        batch = json.loads(gh(f"repos/{REPO}/actions/artifacts?per_page=100&page={page}"))["artifacts"]
        yield from (a for a in batch if a["name"].startswith("recording-") and not a["expired"])
        if len(batch) < 100:
            return
        page += 1


new = 0
for a in artifacts():
    folder = OUT / a["name"]
    if folder.exists():
        continue
    archive = zipfile.ZipFile(io.BytesIO(gh(f"repos/{REPO}/actions/artifacts/{a['id']}/zip")))
    folder.mkdir(parents=True)
    archive.extractall(folder)
    new += 1
print(f"{new} new recordings in {OUT}")
