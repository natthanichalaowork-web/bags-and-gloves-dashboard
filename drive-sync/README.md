# Design drive weekly scan

The dashboard's **Design drive** tab and the storage cards on the Overview are filled in by an office PC.
Once a week it scans the Design share and posts the result to the dashboard's Apps Script. The script
shows it only to people signed in on the marketing list. GitHub and Google cannot reach the office
file server, so the scan has to run on a PC inside the office network.

## Files

| File | In git | What it is |
|---|---|---|
| `Sync-DesignDrive.ps1` | yes | Scans the share and uploads. `-DryRun` writes `payload.json` instead of uploading. |
| `Install-WeeklyTask.ps1` | yes | Adds the weekly Task Scheduler job (Monday 07:30 by default). |
| `config.json` | **no** | Share path, Apps Script URL and the sync key. Private. |
| `guide.json` | **no** | Optional "What's inside" notes and Quick find links shown in the tab. |
| `last-run.log` | no | One line per step of each run. Check it if the dashboard looks out of date. |

`config.json`:

```json
{ "sharePath": "\\\\192.168.x.x\\Design", "apiUrl": "https://script.google.com/macros/s/…/exec", "key": "…" }
```

## Set up (once)

1. **Apps Script:** paste the new `Code.gs`, run **`setupDriveSync`** and allow Google Drive access when asked.
   The log shows the sync key. Then **Deploy → Manage deployments → ✏️ → New version → Deploy**.
2. **Office PC:** copy this folder to the PC (for example `C:\DesignDriveSync`), with `config.json` holding that key
   and `guide.json` if you have one. The Windows account must be able to open the Design share.
3. In that folder, run `powershell -ExecutionPolicy Bypass -File .\Install-WeeklyTask.ps1`.
4. Run it once now: `Start-ScheduledTask -TaskName 'Design drive weekly scan'`. After about 3 minutes
   `last-run.log` should end with "Uploaded", and the dashboard shows the new scan date.

## When something goes wrong

- **The dashboard says "the weekly scan may have stopped"** (no scan for 9+ days): open `last-run.log` on the office PC.
  The last line says why: share unreachable, wrong key, upload failed (it retries 3 times), and so on.
- **"Scan found … files, under half of last time"**: the share was probably only partly reachable, so the old list was
  kept. If files really were deleted, run `.\Sync-DesignDrive.ps1 -Force` once.
- **"Wrong sync key"**: run `setupDriveSync` again in the Apps Script and copy the key from its log into `config.json`.
- `?action=health` on the Apps Script URL has a "Design drive weekly scan" line that shows how many days ago the last scan was.

The job runs as the signed-in Windows user, so that user needs to stay signed in (a locked screen is fine).
To run it with nobody signed in, open Task Scheduler → the task → *Run whether user is logged on or not*.
