# Recording traffic

The recorder saves VATSIM positions so we can measure ETA errors and tune climbs.
It must run for days, mostly across US evenings and events.

## Recommended: GitHub Actions (free, nothing to install)

**Start**

1. Open [Actions variables](https://github.com/kaboomr/TBFM/settings/variables/actions).
2. Click **New repository variable**. Name: `RECORDER`. Value: `on`. Click **Add variable**.

It should start by itself within about three hours and then keep going. On the first day
GitHub had not started any scheduled run after two and a half hours, so check that it has. To start now as
well: **Actions > Record traffic > Run workflow > Run workflow**.

**Check it:** [Record traffic runs](https://github.com/kaboomr/TBFM/actions/workflows/record.yml).
One run should be in progress. Some show as *cancelled*: these were waiting runs
replaced by a newer one, and nothing is lost.

**Stop:** delete the `RECORDER` variable, then cancel the run in progress. What it has
recorded so far is still saved.

**Get the files:** they are kept for 90 days. With the GitHub CLI installed and signed in:

```bash
python3 tools/recorder/fetch.py
```

Or open a finished run, download its `recording-...` files and unzip them into
`data/recordings/`, which git ignores.

Good to know:

- Each run lasts about 5 h 45 min, because GitHub stops jobs at 6 hours. Expect a
  short gap between runs, and longer ones if GitHub is busy. Replay reports the gaps.
- GitHub only runs schedules from the **default branch**, and turns them off after 60
  days without repository activity.
- The repository is public, so **any signed-in GitHub user can download the files.**
- GitHub's terms limit Actions to work on the project itself, and forbid a
  disproportionate load. Recording test data for a few weeks fits my reading of that.
  Do not leave it on for good.

## Alternative: your own computer (free, but it must stay on)

Needs [Node.js](https://nodejs.org) 22.18 or later. In the project folder:

```bash
node tools/recorder/record.ts
```

Files go to `data/recordings/`, one per hour. Stop with Ctrl+C. The computer must not
sleep.

## What is saved

- Arrivals to KDFW and KATL from anywhere, and every flight over or near ZTL. Once a
  flight is picked up it is followed until it disconnects.
- Position, altitude, groundspeed, report time, aircraft type and filed plan.
- **Never saved:** names, CIDs, callsigns or remarks. Each flight gets a random id made
  with a secret that is never saved with the recording and is destroyed with GitHub's
  machine.

Someone could still match a flight to other public VATSIM history by its time and
position. The format is described in `tools/recorder/format.ts`.

## Replay

Plays recordings through the same engine as the web app:

```bash
node tools/recorder/replay.ts data/recordings --every 10
```
