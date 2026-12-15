# BananaGuard mobile app

The phone version of the BananaGuard web app, in the same leaf-green and banana-yellow palette. It talks to
the same `bananaguard_server` on the laptop, so the two can be used at the same time.

| Tab | |
|---|---|
| **Live** | Drone camera with the lesion overlay, leaf class with top-3 scores, Black Sigatoka severity and lesion %, Start/Stop scan, latest findings, drone link/GPS/altitude/mode/battery. |
| **Map** | Satellite map with the live drone, its 100 m limit and a **picture-in-picture camera** in the corner (tap it for the Live tab). **Tap to add waypoints**, drag to move, set take-off altitude, speed, per-waypoint altitude/hold, RTL or land; **Upload to drone**, **Load from drone**; Start / Hold / Resume / RTL / Land with the Pi's pre-start checks and drone messages. Overlay a scan's findings, coloured by severity. |
| **Scans** | Scan history → scan detail: totals by severity, findings on a map, every finding with its snapshot, CSV report. |
| **Settings** | The server address (saved on the phone) and the server's status: camera, models, Pi. |

## Run it on your phone (Expo Go)

1. Start the server on the laptop (see `../bananaguard_server/README.md`), e.g.
   `uvicorn main:app --host 0.0.0.0 --port 8001`.
2. Install **Expo Go** (SDK 54) on the phone. Phone and laptop on the same Wi-Fi (or both on the Pi's hotspot).
3. On the laptop:
   ```
   cd BananaGuard_Mobile
   npm install          # only the first time
   npx expo start
   ```
   Scan the QR code with the phone (iPhone: Camera app; Android: Expo Go).
4. In the app, open **Settings** and set the server address to the laptop's Wi-Fi IP and port, e.g.
   `http://192.168.1.2:8001`, then **Save**. (Or put `EXPO_PUBLIC_SERVER_URL=...` in `.env` before starting.)

`npx expo start --web` opens the same app in a browser.

## Safety

Flight commands go through the Pi's mission control, which keeps its rules: waypoints within 100 m and
2–30 m high, and Start is refused until the pilot has armed with the transmitter sticks and every check
passes. On the APM (ArduCopter 3.2.1) raise the throttle to mid after Start to take off. The transmitter can
always take over.

## Code

`App.tsx` (tabs + stack) · `src/theme.ts` (palette, severity colours) · `src/context/ServerContext.tsx` (server
address + one shared `/ws/live` connection) · `src/services/api.ts` · `src/components/` (`LiveVideo`, `MissionMap`
(Leaflet in a WebView), `MissionPanel`, `SeverityBadge`) · `src/screens/`. `MissionMap`, `MissionPanel` and
`src/ui` started as copies of the CacaoGuard app's, recoloured.

## Sign-in

The app opens on a sign-in screen. It uses the same accounts as the web page.

- **Server address:** tap *Change* on the sign-in screen to set it.
- **Staying signed in:** the sign-in is kept on the phone until you sign out, it expires or your password changes.
- **Changing server:** changing the address in Settings signs you out.
- **Viewer and farmer accounts** see everything but have no scan, upload or flight buttons.
- **Settings** shows your account and has *Change password* and *Sign out*.
- **Admins and super admins** have *Settings → Manage users*: add accounts, change roles, reset passwords and remove accounts.
  - Admins manage viewer, farmer and operator accounts; only a super admin manages admins.
  - You can't change your own role or remove yourself.
