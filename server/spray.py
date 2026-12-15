"""Automatic spraying: Black Sigatoka at SPRAY_MIN_SEVERITY or worse during a scan runs the Pi's sprayer pump.

The drone keeps flying (no hover); the pump runs SPRAY_SECONDS. To avoid spraying on a single bad frame,
SPRAY_FRAMES analysed frames in a row must qualify. After a spray there is a SPRAY_COOLDOWN pause, and with
GPS each ~SPRAY_METERS spot is sprayed at most once per scan. The Pi refuses unless the drone is armed and
switches the pump off by itself when the time is up or the drone disarms.

Every spray sent (worked or refused) is stored in the scan's sprays table.
"""

import math
import threading
import time

import httpx

import config
from scans import SEVERITY_ORDER, is_diseased


def _rank(sev):
    try:
        return SEVERITY_ORDER.index(sev)
    except ValueError:
        return -1


def _spot(lat, lon):
    size = config.SPRAY_METERS
    return (int(math.floor(lat * 111_320.0 / size)),
            int(math.floor(lon * 111_320.0 * math.cos(math.radians(lat)) / size)))


class SprayController:
    def __init__(self, pi_url, key, scans):
        self.url, self.key, self.scans = pi_url, key, scans
        self.auto = config.AUTO_SPRAY
        self.min_rank = _rank(config.SPRAY_MIN_SEVERITY)
        if self.min_rank < 1:
            self.min_rank = _rank("Moderate")
        self.lock = threading.Lock()
        self.streak = 0
        self.busy = False
        self.last_sent = 0.0
        self.scan_id = None
        self.spots = set()
        self.last = None          # newest spray row (clients show it when its id changes)

    # ---- what to show ------------------------------------------------------------------------
    def _reason(self, telem, scan_id):
        """Why automatic spraying would or wouldn't spray right now (call with the lock held)."""
        if not self.auto:
            return "automatic spraying is off"
        if not self.key:
            return "no PI_KEY: can't reach the Pi sprayer"
        if scan_id is None:
            return "start a scan to spray automatically"
        if not telem.get("pi_reachable"):
            return "Pi not reachable"
        if telem.get("sprayer") is None:
            return "the Pi has no sprayer code: update mission control"
        if not (telem.get("armed") and telem.get("link")):
            return "waiting for the drone to be armed"
        if self.busy:
            return "spraying"
        if time.time() - self.last_sent < config.SPRAY_COOLDOWN:
            return "cooling down"
        return "ready: sprays at %s or worse" % SEVERITY_ORDER[self.min_rank]

    def status(self, telem=None):
        telem = telem or {}
        scan_id = self.scans.active_id
        with self.lock:
            return {"auto": self.auto, "available": bool(self.key), "reason": self._reason(telem, scan_id),
                    "ready": self._reason(telem, scan_id).startswith("ready"),
                    "min_severity": SEVERITY_ORDER[self.min_rank], "seconds": config.SPRAY_SECONDS,
                    "cooldown": config.SPRAY_COOLDOWN, "busy": self.busy, "last": self.last,
                    "pump": telem.get("sprayer")}

    def set_auto(self, on):
        with self.lock:
            self.auto, self.streak = bool(on), 0

    # ---- automatic decision, once per analysed frame ----------------------------------------------
    def consider(self, result, telem, scan_id):
        with self.lock:
            if scan_id != self.scan_id:            # new scan: every spot may be sprayed again
                self.scan_id, self.spots, self.streak = scan_id, set(), 0
            hit = bool(result) and is_diseased(result) and _rank(result.get("severity")) >= self.min_rank
            self.streak = self.streak + 1 if hit else 0
            if not (hit and self.streak >= config.SPRAY_FRAMES and self._reason(telem, scan_id).startswith("ready")):
                return
            lat, lon = telem.get("lat"), telem.get("lon")
            has_gps = lat is not None and lon is not None and (telem.get("fix") or 0) >= 3
            spot = _spot(lat, lon) if has_gps else None
            if spot is not None and spot in self.spots:
                return                              # this spot was already sprayed in this scan
            if spot is not None:
                self.spots.add(spot)
            self.busy, self.last_sent, self.streak = True, time.time(), 0
        threading.Thread(target=self._auto_spray, args=(result, telem, scan_id, spot), daemon=True).start()

    def _auto_spray(self, result, telem, scan_id, spot):
        try:
            row = self.fire(config.SPRAY_SECONDS, reason="auto", result=result, telem=telem, scan_id=scan_id)
            if not row["ok"] and spot is not None:
                with self.lock:
                    self.spots.discard(spot)        # refused (e.g. disarmed): the spot may be tried again
        finally:
            with self.lock:
                self.busy = False

    # ---- talk to the Pi ------------------------------------------------------------------------
    def fire(self, seconds, reason="manual", result=None, telem=None, scan_id=None, user=None, test=False):
        """Ask the Pi to run the pump and store the attempt. Returns the stored spray row (ok 0/1, error)."""
        telem = telem or {}
        lat, lon = telem.get("lat"), telem.get("lon")
        if (telem.get("fix") or 0) < 3:
            lat = lon = None
        ok, error, secs = False, None, seconds
        if not self.key:
            error = "no PI_KEY configured on the server"
        else:
            try:
                r = httpx.post(self.url + "/api/spray", headers={"X-Key": self.key}, timeout=5.0,
                               json={"seconds": seconds, "test": test,
                                     "by": "BananaGuard %s" % (user or reason)})
                data = r.json() if r.headers.get("content-type", "").startswith("application/json") else {}
                if r.status_code == 200:
                    ok, secs = True, data.get("seconds", seconds)
                else:
                    error = data.get("error") or "Pi answered %d" % r.status_code
            except httpx.HTTPError as e:
                error = "can't reach the Pi: %s" % e
        finding = None
        if scan_id is not None:
            finding = self.scans.finding_at(lat, lon) if lat is not None else self.scans.last_finding()
        row = self.scans.add_spray({
            "scan_id": scan_id, "finding_id": finding, "t": time.time(), "seconds": secs,
            "reason": "test" if test else reason,
            "severity": (result or {}).get("severity"), "lesion_pct": (result or {}).get("lesion_pct"),
            "lat": lat, "lon": lon, "alt": telem.get("alt"), "ok": int(ok), "error": error, "by_user": user})
        with self.lock:
            self.last = row
        return row

    def stop(self):
        if not self.key:
            raise RuntimeError("no PI_KEY configured on the server")
        r = httpx.post(self.url + "/api/spray/stop", headers={"X-Key": self.key}, json={}, timeout=5.0)
        if r.status_code != 200:
            raise RuntimeError("Pi answered %d" % r.status_code)
