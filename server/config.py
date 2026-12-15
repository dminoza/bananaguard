"""Settings, read from the environment and from .env next to this file (shell variables win)."""

import os
from pathlib import Path

HERE = Path(__file__).resolve().parent


def _load_env(path=HERE / ".env"):
    if not path.exists():
        return
    for line in path.read_text().splitlines():
        line = line.split(" #")[0].strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        os.environ.setdefault(key.strip(), value.strip().strip("\"'"))


_load_env()


def _env(name, default=""):
    return os.environ.get(name, default).strip()


def _path(name):
    """A path setting; relative paths are relative to this folder, not to where uvicorn was started."""
    value = _env(name)
    if not value:
        return ""
    p = Path(value).expanduser()
    return str(p if p.is_absolute() else HERE / p)


def _pi_key():
    key = _env("PI_KEY")
    if key:
        return key
    # same folder layout as the drone project: ../pi/mission_control/access_key
    try:
        return (HERE.parent / "pi" / "mission_control" / "access_key").read_text().strip()
    except OSError:
        return ""


# ---- video ---------------------------------------------------------------------------------------
# the drone camera: the Pi's udpcam-send streams JPEG frames to us over UDP
PI_HOST = _env("PI_HOST", "raspberrypi.local")   # where udpcam-send listens for our hello
VIDEO_PORT = int(_env("VIDEO_PORT", "5008"))     # UDP port we receive frames on ("hello 5008")
HELLO_PORT = int(_env("HELLO_PORT", "5006"))     # udpcam-send's hello port

# ---- telemetry (optional, read-only) from the Pi mission-control server ----------------------------
PI_URL = _env("PI_URL", "http://raspberrypi.local:8080").rstrip("/")
PI_KEY = _pi_key()

# ---- models ----------------------------------------------------------------------------------------
CLS_MODEL = _path("CLS_MODEL")       # Tier 2: YOLO classification weights, one leaf crop -> class
SEG_MODEL = _path("SEG_MODEL")       # Tier 1: YOLO segmentation weights, finds each banana leaf
CLS_IMGSZ = int(_env("CLS_IMGSZ", "224"))
SEG_IMGSZ = int(_env("SEG_IMGSZ", "640"))
SEG_CONF = float(_env("SEG_CONF", "0.25"))
DEVICE = _env("DEVICE")              # blank = mps on Apple silicon, else cpu

# classifier labels that count as healthy (a label containing any of these words)
HEALTHY_KEYWORDS = [k.strip().lower() for k in _env("HEALTHY_KEYWORDS", "healthy,normal").split(",") if k.strip()]
# classifier labels that are Black Sigatoka (what severity and the sprayer act on)
SIGATOKA_KEYWORDS = [k.strip().lower() for k in _env("SIGATOKA_KEYWORDS", "sigatoka").split(",") if k.strip()]
# a Tier 1 leaf smaller than this % of the frame is ignored (too few pixels to classify)
MIN_LEAF_PCT = float(_env("MIN_LEAF_PCT", "0.5"))
# each leaf's crop for Tier 2 is its box widened by this fraction of its size on every side
CROP_PAD = float(_env("CROP_PAD", "0.05"))

# severity bands: Black Sigatoka leaves' % of all leaf area below each edge -> Low, Moderate, High; above -> Severe
SEVERITY_EDGES = [float(x) for x in _env("SEVERITY_EDGES", "5,15,33").split(",")]

INFER_FPS = float(_env("INFER_FPS", "4"))
JPEG_QUALITY = int(_env("JPEG_QUALITY", "75"))

# ---- scans -----------------------------------------------------------------------------------------
DEDUP_METERS = float(_env("DEDUP_METERS", "3"))
NO_GPS_INTERVAL = float(_env("NO_GPS_INTERVAL", "3"))
DATA_DIR = Path(_path("DATA_DIR") or HERE / "data")
SNAPSHOT_DIR = DATA_DIR / "snapshots"
DB_PATH = DATA_DIR / "bananaguard.db"


def is_healthy(label: str) -> bool:
    n = label.strip().lower()
    if "unhealthy" in n or "not" in n.replace("_", " ").split():
        return False
    return any(k in n for k in HEALTHY_KEYWORDS)


def is_sigatoka(label: str) -> bool:
    n = label.strip().lower()
    return any(k in n for k in SIGATOKA_KEYWORDS)


def severity_band(pct: float) -> str:
    if pct <= 0:
        return "None"
    names = ["Low", "Moderate", "High"]
    for edge, name in zip(SEVERITY_EDGES, names):
        if pct < edge:
            return name
    return "Severe"


# ---- sprayer ----------------------------------------------------------------------------------------
# during a scan, Black Sigatoka at SPRAY_MIN_SEVERITY or worse makes the Pi run its sprayer pump (GPIO relay)
# for SPRAY_SECONDS, while the drone keeps flying. The Pi only sprays while the drone is armed.
AUTO_SPRAY = _env("AUTO_SPRAY", "true").lower() in ("1", "true", "yes", "on")   # switch at startup
SPRAY_MIN_SEVERITY = _env("SPRAY_MIN_SEVERITY", "Moderate").strip().capitalize()   # Low, Moderate, High, Severe
SPRAY_SECONDS = float(_env("SPRAY_SECONDS", "2"))
SPRAY_COOLDOWN = float(_env("SPRAY_COOLDOWN", "5"))    # seconds between sprays
SPRAY_FRAMES = int(_env("SPRAY_FRAMES", "2"))          # frames in a row that must agree (one bad frame won't spray)
SPRAY_METERS = float(_env("SPRAY_METERS", "3"))        # with GPS: one spray per spot this size per scan

# ---- sign-in ---------------------------------------------------------------------------------------
# false = no sign-in at all (bench testing only: anyone on the network could fly the drone)
AUTH_ENABLED = _env("AUTH_ENABLED", "true").lower() in ("1", "true", "yes", "on")
# first account, created when there are none; blank password = a random one printed in the server log
ADMIN_USER = _env("ADMIN_USER", "admin")
ADMIN_PASSWORD = _env("ADMIN_PASSWORD")
SESSION_DAYS = float(_env("SESSION_DAYS", "30"))
LOGIN_MAX_FAILURES = int(_env("LOGIN_MAX_FAILURES", "5"))     # wrong passwords per user and device ...
LOGIN_LOCK_SECONDS = float(_env("LOGIN_LOCK_SECONDS", "300"))  # ... within this time locks sign-in this long
