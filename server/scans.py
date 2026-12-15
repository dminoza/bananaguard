"""Scan sessions and geotagged Black Sigatoka findings in SQLite.

While a scan runs, every analysed frame that is diseased (classifier says not healthy, or lesions found)
can become a finding. The same leaf is seen in many frames, so with GPS a finding is stored once per
~DEDUP_METERS grid cell (the worst severity seen in that cell wins); without GPS at most one every
NO_GPS_INTERVAL seconds. Each finding keeps the annotated frame as a snapshot.
"""

import csv
import io
import math
import sqlite3
import threading
import time
import uuid

import cv2

import config

SCHEMA = """
CREATE TABLE IF NOT EXISTS scans (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    farm TEXT NOT NULL DEFAULT '',
    started REAL NOT NULL,
    ended REAL
);
CREATE TABLE IF NOT EXISTS findings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    scan_id INTEGER NOT NULL REFERENCES scans(id),
    t REAL NOT NULL,
    leaf_class TEXT,
    cls_conf REAL,
    lesion_count INTEGER NOT NULL DEFAULT 0,
    lesion_pct REAL NOT NULL DEFAULT 0,
    severity TEXT,
    lat REAL, lon REAL, alt REAL,
    snapshot TEXT
);
CREATE INDEX IF NOT EXISTS findings_scan ON findings(scan_id);
CREATE TABLE IF NOT EXISTS sprays (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    scan_id INTEGER REFERENCES scans(id),
    finding_id INTEGER,
    t REAL NOT NULL,
    seconds REAL NOT NULL,
    reason TEXT NOT NULL DEFAULT 'auto',
    severity TEXT, lesion_pct REAL,
    lat REAL, lon REAL, alt REAL,
    ok INTEGER NOT NULL,
    error TEXT,
    by_user TEXT
);
CREATE INDEX IF NOT EXISTS sprays_scan ON sprays(scan_id);
"""

SEVERITY_ORDER = ["None", "Low", "Moderate", "High", "Severe"]
COLUMNS = ["id", "scan_id", "t", "leaf_class", "cls_conf", "lesion_count", "lesion_pct", "severity",
           "lat", "lon", "alt", "snapshot"]


def is_diseased(result):
    return result["healthy"] is False or result["lesion_count"] > 0


class ScanStore:
    def __init__(self, db_path=config.DB_PATH, snapshot_dir=config.SNAPSHOT_DIR):
        snapshot_dir.mkdir(parents=True, exist_ok=True)
        self.snapshot_dir = snapshot_dir
        self.db = sqlite3.connect(str(db_path), check_same_thread=False)
        self.db.row_factory = sqlite3.Row
        self.db.executescript(SCHEMA)
        self.lock = threading.Lock()
        self.active_id = None
        self._cells = {}       # GPS cell -> (finding id, lesion_pct)
        self._last_nogps = 0.0
        self._totals = None
        with self.lock:        # a scan left open by a crash is closed now
            self.db.execute("UPDATE scans SET ended = started WHERE ended IS NULL")
            self.db.commit()

    # ---- scan lifecycle -----------------------------------------------------------------
    def start(self, farm=""):
        with self.lock:
            if self.active_id is not None:
                self._end_locked()
            cur = self.db.execute("INSERT INTO scans (farm, started) VALUES (?, ?)", (farm, time.time()))
            self.db.commit()
            self.active_id = cur.lastrowid
            self._cells, self._last_nogps = {}, 0.0
            self._totals = {"frames": 0, "diseased_frames": 0, "findings": 0, "by_severity": {}, "max_pct": 0.0,
                            "sprays": 0}
            return self.active_id

    def stop(self, scan_id):
        with self.lock:
            if self.active_id != scan_id:
                return False
            self._end_locked()
            return True

    def _end_locked(self):
        self.db.execute("UPDATE scans SET ended = ? WHERE id = ?", (time.time(), self.active_id))
        self.db.commit()
        self.active_id, self._totals = None, None

    def live(self):
        with self.lock:
            if self.active_id is None:
                return None
            return {"id": self.active_id,
                    "totals": {**self._totals, "by_severity": dict(self._totals["by_severity"])}}

    # ---- recording ------------------------------------------------------------------------
    def record(self, annotated, result, telem):
        """Store a finding for the active scan if this frame is new and diseased. Returns the stored row or None."""
        with self.lock:
            if self.active_id is None:
                return None
            t = self._totals
            t["frames"] += 1
            if not is_diseased(result):
                return None
            t["diseased_frames"] += 1
            now = time.time()
            lat, lon, alt = telem.get("lat"), telem.get("lon"), telem.get("alt")
            has_gps = lat is not None and lon is not None and (telem.get("fix") or 0) >= 3
            if not has_gps:
                lat = lon = None
            pct = result["lesion_pct"]
            replaces = None

            if has_gps:
                cell = _cell(lat, lon)
                prev = self._cells.get(cell)
                if prev is not None:
                    fid, prev_pct = prev
                    if pct <= prev_pct:
                        return None
                    # worse view of the same spot: replace that finding
                    old = self.db.execute("SELECT severity, snapshot FROM findings WHERE id = ?", (fid,)).fetchone()
                    self._count(old["severity"], -1)
                    self._remove_snapshot(old["snapshot"])
                    self.db.execute("DELETE FROM findings WHERE id = ?", (fid,))
                    t["findings"] -= 1
                    replaces = fid
            elif now - self._last_nogps < config.NO_GPS_INTERVAL:
                return None
            else:
                self._last_nogps = now

            snap = self._save(annotated)
            sev = result["severity"] or ("Unknown" if result["healthy"] is not False else "Diseased")
            row = {"scan_id": self.active_id, "t": now, "leaf_class": result["leaf_class"],
                   "cls_conf": result["cls_conf"], "lesion_count": result["lesion_count"],
                   "lesion_pct": pct, "severity": sev, "lat": lat, "lon": lon, "alt": alt, "snapshot": snap}
            cur = self.db.execute(
                "INSERT INTO findings (%s) VALUES (%s)" % (", ".join(row), ", ".join("?" * len(row))),
                tuple(row.values()))
            self.db.commit()
            row["id"] = cur.lastrowid
            row["replaces"] = replaces
            if replaces is not None:   # a spray of the old view belongs to the new one
                self.db.execute("UPDATE sprays SET finding_id = ? WHERE finding_id = ?", (row["id"], replaces))
                self.db.commit()
            if has_gps:
                self._cells[cell] = (row["id"], pct)
            t["findings"] += 1
            t["max_pct"] = max(t["max_pct"], pct)
            self._count(sev, +1)
            return row

    def finding_at(self, lat, lon):
        """The active scan's finding for this GPS spot (None without GPS or none stored)."""
        if lat is None or lon is None:
            return None
        with self.lock:
            prev = self._cells.get(_cell(lat, lon))
        return prev[0] if prev else None

    def last_finding(self):
        """The active scan's newest finding id (used to link a spray without GPS)."""
        with self.lock:
            if self.active_id is None:
                return None
            r = self.db.execute("SELECT id FROM findings WHERE scan_id = ? ORDER BY t DESC LIMIT 1",
                                (self.active_id,)).fetchone()
        return r["id"] if r else None

    def add_spray(self, row):
        """Store a spray (sent to the Pi, whether it worked or not). Returns it with its id."""
        with self.lock:
            cur = self.db.execute(
                "INSERT INTO sprays (%s) VALUES (%s)" % (", ".join(row), ", ".join("?" * len(row))),
                tuple(row.values()))
            self.db.commit()
            if self._totals is not None and row.get("scan_id") == self.active_id and row["ok"]:
                self._totals["sprays"] = self._totals.get("sprays", 0) + 1
            return {**row, "id": cur.lastrowid}

    def _count(self, sev, n):
        by = self._totals["by_severity"]
        by[sev] = by.get(sev, 0) + n
        if by[sev] <= 0:
            del by[sev]

    def _save(self, img):
        name = "%s.jpg" % uuid.uuid4().hex
        cv2.imwrite(str(self.snapshot_dir / name), img, [cv2.IMWRITE_JPEG_QUALITY, 85])
        return name

    def _remove_snapshot(self, name):
        if name:
            try:
                (self.snapshot_dir / name).unlink()
            except OSError:
                pass

    # ---- reading --------------------------------------------------------------------------
    def list(self):
        with self.lock:
            rows = self.db.execute(
                "SELECT s.id, s.farm, s.started, s.ended, COUNT(f.id) AS findings,"
                " COALESCE(MAX(f.lesion_pct), 0) AS max_pct,"
                " (SELECT COUNT(*) FROM sprays p WHERE p.scan_id = s.id AND p.ok) AS sprays"
                " FROM scans s LEFT JOIN findings f ON f.scan_id = s.id"
                " GROUP BY s.id ORDER BY s.started DESC").fetchall()
            active = self.active_id
        return [dict(r, active=r["id"] == active) for r in rows]

    def get(self, scan_id):
        with self.lock:
            scan = self.db.execute("SELECT * FROM scans WHERE id = ?", (scan_id,)).fetchone()
            if scan is None:
                return None
            rows = self.db.execute("SELECT * FROM findings WHERE scan_id = ? ORDER BY t", (scan_id,)).fetchall()
            sprays = [dict(r) for r in self.db.execute("SELECT * FROM sprays WHERE scan_id = ? ORDER BY t",
                                                      (scan_id,)).fetchall()]
            active = self.active_id
        sprayed = {}
        for p in sprays:
            if p["ok"] and p["finding_id"] is not None:
                sprayed[p["finding_id"]] = sprayed.get(p["finding_id"], 0) + 1
        findings = [dict(r, sprayed=sprayed.get(r["id"], 0)) for r in rows]
        by_sev = {}
        for f in findings:
            by_sev[f["severity"]] = by_sev.get(f["severity"], 0) + 1
        pcts = [f["lesion_pct"] for f in findings]
        return {**dict(scan), "active": scan_id == active,
                "totals": {"findings": len(findings), "by_severity": by_sev,
                           "max_pct": max(pcts, default=0.0),
                           "mean_pct": round(sum(pcts) / len(pcts), 2) if pcts else 0.0,
                           "geotagged": sum(1 for f in findings if f["lat"] is not None),
                           "sprays": sum(1 for p in sprays if p["ok"]),
                           "sprays_failed": sum(1 for p in sprays if not p["ok"])},
                "findings": findings, "sprays": sprays}

    def csv(self, scan_id):
        scan = self.get(scan_id)
        if scan is None:
            return None
        buf = io.StringIO()
        w = csv.writer(buf)
        w.writerow(["finding", "time", "farm", "leaf_class", "class_conf", "lesions", "lesion_pct", "severity",
                    "lat", "lon", "alt_m", "sprayed", "snapshot"])
        for f in scan["findings"]:
            w.writerow([f["id"], time.strftime("%Y-%m-%d %H:%M:%S", time.localtime(f["t"])), scan["farm"],
                        f["leaf_class"] or "", f["cls_conf"] if f["cls_conf"] is not None else "",
                        f["lesion_count"], f["lesion_pct"], f["severity"],
                        f["lat"] if f["lat"] is not None else "", f["lon"] if f["lon"] is not None else "",
                        round(f["alt"], 1) if f["alt"] is not None else "", f["sprayed"], f["snapshot"] or ""])
        return buf.getvalue()


def _cell(lat, lon):
    size = config.DEDUP_METERS
    y = lat * 111_320.0
    x = lon * 111_320.0 * math.cos(math.radians(lat))
    return int(math.floor(y / size)), int(math.floor(x / size))
