# SmartBus setup for schools and colleges

This update is based on `main` at `507b672`. It uses the existing Express service, Android driver app, JSON storage, Leaflet maps, ordered stops and ETA calculations.

## Apply the update on Windows

Open PowerShell in your existing `bus_tracker` Git folder. Save the patch in Downloads and check it against your working copy before applying it.

```powershell
git status --short
$patch = Join-Path $HOME 'Downloads\SmartBus.patch'
git apply --check "$patch"
if ($LASTEXITCODE -eq 0) { git apply "$patch" }
git status --short
```

If the check fails, keep your local edits and compare the conflicting files against the changed-files ZIP. The ZIP is an alternative to the patch. It includes only edited and new files with their original folder paths. Avoid overwriting your own unpushed changes. Neither method commits or pushes.

## First run

Use Node.js 22.9+ or 24 LTS. From the project root run the following commands, replacing the example address with your own dedicated super admin email.

```powershell
npm ci
npm test
npm run setup -- you@example.org
npm start
```

1. Run setup once on a private computer. Save the generated password in a password manager. In your authenticator app, choose **Enter a setup key**, enter the displayed key and select **Time based**. The app generates six digits every 30 seconds. Keep a private recovery copy of the key.
2. Open [SmartBus](http://localhost:3001/) and choose **Super admin** in the footer, or use [the super admin page](http://localhost:3001/super.html). Enter the fixed email, password and current authenticator code. A password alone never opens the console. If you just used a code, wait for the next one.
3. In **Institutions**, edit **IIIT Dharwad** to set its initial tracking code. Confirm the campus coordinates. Until the code is set, the institution stays off the public list. Its own existing admin can also set it under **Admin login → Institution settings → Edit settings**.
4. Choose **Add institution** for each new school or college. Enter a distinct name, the campus latitude and longitude in decimal degrees, and a unique tracking code. Use a town or branch name to distinguish similarly named schools.
5. Under **Administrators**, choose **Add admin**. Assign the person to one institution and share their credentials privately. Editing an account can change its name, email, password, institution or access status. Reassignment moves the account only. Its former institution keeps all buses and records.
6. Each campus admin can sign in through **Admin login**, manage their students, drivers, routes, stops and buses, and change the campus code or map coordinates. Make sure a route and bus are linked before testing ETAs.
7. Families open **Track my bus**, select their institution and enter its code to reach the tracking page. No family account is required. Student accounts are optional and are linked to the verified institution. Use **Switch institution** to start again.

Codes accept any nonblank single-line length within the HTTP request size limit. They are case-sensitive and preserve spaces and leading zeros. Choose long random codes and distribute them privately. The database stores a keyed digest. If a code is lost, set a replacement. Changing the code invalidates viewer and student sessions and disconnects their open maps. Drivers can keep sending GPS data.

## Configuration and deployment

The setup command creates a Git-ignored `.env` and refuses to overwrite an existing file. If you already have one, keep a private backup and merge the generated settings with your existing settings. To generate settings separately, run `node "C:\path\to\bus_tracker\scripts\setup.js" you@example.org` from an empty private folder on your computer after installing dependencies.

| Setting | Purpose |
| --- | --- |
| `JWT_SECRET` | Random session signing key. Changing it signs everyone out. |
| `CODE_SECRET` | Independent stable key for institution code digests. Back it up alongside your database. Losing it requires setting all institution codes again. |
| `SUPER_ADMIN_EMAIL` | One fixed super admin email, configured outside the admin UI. |
| `SUPER_ADMIN_PASSWORD_HASH` | Generated bcrypt password hash. Preserve all dollar signs. |
| `SUPER_ADMIN_TOTP_SECRET` | Private Base32 authenticator key. Keep it off the website and out of Git. |
| `SMARTBUS_DB` | Optional path to a writable database file on persistent storage. Default is `data/smartbus.json`. |
| `TRUST_PROXY_HOPS` | Optional number of trusted reverse proxies. Set only after verifying the path to your service so rate limits use the correct client IP. |
| `PORT` | Defaults to 3001 locally. Use the hosting provider’s value on Render. |

For Render, set the five private values in the service environment before deploying. Use `npm ci --omit=dev` to build and `npm start` to run. Use HTTPS and a persistent volume, for example a disk mounted at `/var/data` with `SMARTBUS_DB=/var/data/smartbus.json`. An ephemeral filesystem can lose institutions, code changes and trips after restart or redeployment. Run just one server instance with this JSON store. Keep the same keys between deployments. Never run setup as part of a build or share its terminal output.

For super admin recovery, generate fresh settings privately, replace the three super admin values and JWT_SECRET, **retain the original CODE_SECRET**, and restart the service. Enroll the new key. The server clock and phone should use automatic time.

## Data and clients

- Back up the current live database before deploying. The copy on GitHub can differ from live Render data. To carry over a different live database, place a private copy of the old JSON file at the configured runtime database path before first start. Keep the original backup separately.
- If the runtime database is absent, the server copies the existing `data/database.json` records into the new store on first run. Legacy records without an institution list belong to IIIT Dharwad. Existing IDs and password hashes are preserved. Later launches read the runtime file. Keep runtime data, backups and secrets out of Git.
- Review legacy accounts before inviting schools. Use unique account emails across institutions. Bus numbers can repeat across campuses. Disabling an institution removes it from the selector and blocks its users and open tracking connections. End any active trips before disabling a campus.
- Rebuild the Android app from `android-driver-app` in Android Studio and sign in again. The driver’s account determines the school. The updated client passes its session to Socket.IO. Older builds cannot receive authenticated live events. Confirm the backend URL in `MainActivity.kt` and `LoginViewModel.kt` matches the deployment.
- Sessions last up to 8 hours for viewers and students, 7 days for campus staff and 30 minutes for the super admin. The second sign-in step must be completed within 3 minutes. The super admin session is held in page memory and refreshing the page requires signing in again.

## Before inviting families

**A shared school code grants access to that institution’s fleet.** It does not prove guardianship or identify who boarded. The existing tracking features include driver contact details and bus location history. Review what you share with each school, set location retention and consent policies, and use individual family authorization if access must be restricted to a particular child or route. The app tracks the driver’s device during a trip.

Run `npm test` for isolated institution, trip, account and live update tests. Earlier test scripts assume the retired single-campus setup and should not be pointed at live data. For a device check, use two test schools, start a trip with the rebuilt Android driver app, confirm the correct school’s map moves, lock the phone, check continued updates, end the trip, and rotate the code. Confirm the other school’s map remains independent.

JSON storage rewrites the file on each GPS update. Load-test the expected fleet and move to durable database storage before scaling beyond a small single-instance pilot.
