# BananaGuard server

Web app + inference server for the BananaGuard drone. Runs on the laptop during a flight:

- receives the drone camera **from the Pi over UDP** (udpcam protocol; since 2026-12-15 sent by the Pi's shared mission control, `pi/mission_control/install.sh`, so no separate `udpcam` service is needed);
- **Tier 1** (YOLO seg) finds each **banana leaf** in the frame; **Tier 2** (YOLO cls) classifies every leaf
  from its crop as `black_sigatoka`, `healthy` or `other_disease` (since 2026-12-15; before, one classifier
  judged the whole frame and a second model segmented lesions);
- computes **severity** = Black Sigatoka leaves' area ÷ all leaf area in the frame → None / Low (<5 %) /
  Moderate (<15 %) / High (<33 %) / Severe. A frame with no leaf found gets no class and no severity;
- serves the **BananaGuard web app**: live annotated video, leaf class, severity, drone telemetry,
  scans with GPS-tagged findings and a CSV report per scan, and a **map where you click waypoints** and send
  the mission to the drone.

```
Pi  udpcam-send ── JPEG frames, UDP 5008 ──>  bananaguard_server (laptop :8000) ──> browser / phone
                <── "hello 5008", UDP 5006 ──   leaves (Tier 1) → each leaf's class (Tier 2) → severity
Pi  mission_control :8080 <──── waypoint missions, start / hold / resume / RTL / land
                         ────> GPS, altitude, battery, mission progress, pre-start checks
```

The Pi sends video to every receiver that says hello, so this runs **next to** mission control and
`udpcam-serve`; nothing changes on the Pi. Missions go through the Pi's mission control, which keeps all its
safety rules: waypoints within 100 m of the drone and 2–30 m high, and **Start is refused until the pilot has
armed with the transmitter sticks** and every pre-start check passes. Button flight (take-off/move) is not
offered here. Telemetry polling uses `watch=0`, so it never counts as a watching browser for the Pi's
"no browser → LAND" safety. The transmitter can always take over.

## Setup (once)

```
cd bananaguard_server
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
```

**Models** (the BananaGuard tier models, `.pt` and `.onnx` each):
- Tier 1, leaf segmentation (`banana_leaf`): `models/tier1_yolov8n_seg/best.pt` → `SEG_MODEL`
- Tier 2, leaf classifier (`black_sigatoka`, `healthy`, `other_disease`): `models/tier2_yolo26n_cls_3class/best.pt` → `CLS_MODEL`

The server checks that each file is the right kind of model. Either one may be missing: without Tier 1 the
whole frame is classified (no leaf check, no severity); without Tier 2 leaves are only outlined; without both
you get video only.

Check `HEALTHY_KEYWORDS` and `SIGATOKA_KEYWORDS` against Tier 2's class names (shown on `/health` as
`cls_classes`). `MIN_LEAF_PCT` drops leaves smaller than that % of the frame; `CROP_PAD` widens each leaf's
crop before Tier 2 sees it.

## Run

```
source .venv/bin/activate
uvicorn main:app --host 0.0.0.0 --port 8000
```

Open `http://localhost:8000`, or `http://<laptop-ip>:8000` from a phone on the same Wi-Fi / Pi hotspot.
On macOS click **Allow** when asked about incoming connections (Python needs UDP 5008 and TCP 8000).

On the Pi's hotspot set `PI_HOST=192.168.4.1` and `PI_URL=http://192.168.4.1:8080`.

### Testing on the bench

The only video input is the Pi's UDP stream. To check the laptop side without flying, run the Pi's
sender with a test pattern instead of the camera (on the Pi, or on the laptop itself):

```
udpcam-send --test-pattern                       # on the Pi (stop the udpcam service first)
pip install ./udpcam && udpcam-send --test-pattern   # or on the laptop, then start the server with:
PI_HOST=127.0.0.1 uvicorn main:app --port 8000
```

## Web app

| Tab | |
|---|---|
| **Live** | Annotated video (each leaf outlined: green healthy, red Black Sigatoka, orange other disease), the worst leaf class with each class's share of leaf area, Black Sigatoka %, severity badge, drone link/GPS/altitude/battery, Start/Stop scan, the sprayer, latest findings. |
| **Scans** | Every scan: totals by severity, mean/worst Black Sigatoka % of leaf area, findings table with snapshots, **CSV report**. |
| **Map** | Satellite map with the live drone (arrow + trail) and its 100 m limit circle. **Click to add waypoints**, drag to move them, set altitude / speed / hold per waypoint and RTL or land at the end, then **Send mission to drone** (verified by reading it back) or **Load mission from drone**. Flight buttons: Start mission, Hold, Resume, Return home, Land now, with the Pi's pre-start checks and messages. The mission on the drone is drawn in blue with the current waypoint in yellow. A scan's findings can be overlaid, coloured by severity. The plan is kept in the browser. Tiles need internet. |

**How findings are counted:** while a scan runs, a frame becomes a finding when Tier 2 says at least one leaf in it
is not healthy. With a 3D GPS fix, one finding is kept per `DEDUP_METERS` grid cell
(the worst view of that spot wins). Without GPS, at most one finding every `NO_GPS_INTERVAL` seconds.

## Spraying

During a scan, when Black Sigatoka is seen at `SPRAY_MIN_SEVERITY` (Moderate) or worse, the server asks the Pi to
run the sprayer pump for `SPRAY_SECONDS` (2 s). The drone keeps flying; it doesn't stop to spray.

- **When it sprays:** a scan is running, *Spray automatically* is on, and the drone is armed. `SPRAY_FRAMES` (2)
  analysed frames in a row must qualify, so a single bad frame doesn't spray.
- **How often:** at most once every `SPRAY_COOLDOWN` (5 s). With a 3D GPS fix, each `SPRAY_METERS` (3 m) spot is
  sprayed at most once per scan.
- **The switch:** the Live tab's *Sprayer* card turns automatic spraying on or off (operators and up; it starts as
  `AUTO_SPRAY` in `.env`). It also shows why it would or wouldn't spray right now, and has *Spray now*, *Test pump*
  (1 s bench check, drone disarmed) and *Stop*.
- **Records:** every spray is stored with its time, position and the severity that caused it, including sprays the
  Pi refused. Sprayed findings are marked in the scan detail and the CSV (`sprayed` column), and drawn with a blue
  ring on the map.
- **On the Pi:** the pump is a relay on a GPIO pin (see `pi/README.md`, *Sprayer pump*). The Pi refuses a flight
  spray unless the drone is armed, switches the pump off when the time is up, and cuts it at once if the drone
  disarms or the flight controller link drops.
- **Aim:** from camera frame to pump takes roughly the video delay plus one analysis plus one Wi-Fi request,
  often 0.5-1 s. At 5 m/s the drone has moved 2.5-5 m by then. Scan at 1-2 m/s (mission speed), or set the
  camera so it looks a little ahead, so the spray lands on the plant it saw.

## API

| | |
|---|---|
| `GET /` | the web app |
| `GET /health` | video, models, classes, errors, telemetry, last result |
| `WS /ws/live` | about `INFER_FPS` JSON messages/s: `frame` (base64 annotated JPEG), `result` (`leaf_class` (the worst leaf's class), `cls_conf`, `healthy`, `top` (each class's share of leaf area), `leaves`, `leaf_count`, `lesions` (the Black Sigatoka leaves), `lesion_count`, `lesion_pct` (their % of leaf area), `leaf_pct`, `severity`), `telemetry`, `status`, `scan`, `new_finding` |
| `GET /video/annotated.mjpg`, `/video/raw.mjpg`, `/snapshot.jpg` | video for VLC / `<img>` |
| `POST /scans` `{"farm"}`, `POST /scans/{id}/stop` | start / stop a scan |
| `GET /scans`, `GET /scans/{id}`, `GET /scans/{id}/report.csv` | history, detail, CSV |
| `GET /snapshots/{name}` | a finding's annotated frame |
| `GET /mission` | mission on the drone (`onboard`), the Pi's `limits`, pre-start `checks`, recent `messages` (also in every `/ws/live` message as `mission`) |
| `POST /mission` `{"alt", "speed", "end": "RTL"\|"LAND", "waypoints": [{"lat", "lon", "alt", "hold"}]}` | upload; the Pi checks its limits and verifies it |
| `POST /mission/read` | read the mission back from the drone |
| `POST /mission/command` `{"action"}` | `start`, `hold`, `resume`, `rtl`, `land` |
| `GET /spray` | sprayer status: `auto`, `ready`, `reason`, `last` spray, the Pi's `pump` (also in `/ws/live` as `spray`) |
| `POST /spray/auto` `{"on"}` | automatic spraying on or off |
| `POST /spray` `{"seconds"?, "test"?}` | spray now (armed), or `test: true` for a short bench check (disarmed) |
| `POST /spray/stop` | switch the pump off |

Data lives in `data/bananaguard.db` and `data/snapshots/`.

## Sign-in

Every page, video stream, photo, report and command needs a sign-in (`/health` only answers "up" without one).

- **First start:** with no accounts, the server creates `admin` with `ADMIN_PASSWORD` from `.env`. If that is blank, it uses a random password printed once in the server log. Sign in, then use *user menu → Change password*.
- **Roles** (each includes the ones above it):
  - **viewer**: watches the live view, scans, reports and the map.
  - **farmer**: the same rights as a viewer, as the farm owner's account.
  - **operator**: also starts and stops scans and sends missions and flight commands.
  - **admin**: also manages viewer, farmer and operator accounts.
  - **superadmin**: also manages admin and superadmin accounts. A fresh database's first account is a superadmin.
- **Seeder:** `.venv/bin/python seed.py` creates a `superadmin` and a `farmer` account with random passwords, printed once.
  - It skips accounts that already exist.
  - `--reset` gives the seeded accounts new passwords.
  - `--farmer NAME` and `--superadmin NAME` change the usernames.
- **Terminal:** `.venv/bin/python auth.py list | add NAME --role operator | passwd NAME | role NAME viewer | remove NAME`.
- **Lockout:** 5 wrong passwords within 5 minutes lock that username on that device for the rest of the 5 minutes.
- **Changing a password** signs that user out on every other device.
- **Turning sign-in off:** `AUTH_ENABLED=false` in `.env`. Bench testing only, because anyone on the Wi-Fi could then fly the drone.
- **Sessions:** the web page keeps the sign-in in an HttpOnly cookie. The mobile app sends `Authorization: Bearer <token>` and adds `?token=` to photo, CSV and WebSocket links. Sessions last `SESSION_DAYS` (30).
- **API:** `POST /auth/login`, `POST /auth/logout`, `GET /auth/me`, `POST /auth/password`; for admins `GET|POST /users`, `PATCH|DELETE /users/{id}`.
