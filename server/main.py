"""BananaGuard server.

Receives the drone camera from the Pi over UDP (udpcam-send), runs the banana leaf classifier and the
Black Sigatoka segmentation model on the newest frame, and serves the BananaGuard web app: live annotated
video, severity, telemetry, scans with geotagged findings, CSV reports, and a map where waypoint missions are
planned by clicking and sent to the drone through the Pi mission-control server.

    uvicorn main:app --host 0.0.0.0 --port 8000
"""

import asyncio
import base64
import json
import threading
import time
from contextlib import asynccontextmanager

import cv2
from fastapi import Depends, FastAPI, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

import config
from analyzer import Analyzer
from auth import ROLES, Auth, AuthError, assignable_roles, can_manage, role_at_least
from scans import ScanStore
from sources import UdpSource
from spray import SprayController
from telemetry import PiMission, PiMissionError, Telemetry

STATIC = config.HERE / "static"


class Hub:
    """Hands the newest message to every connected WebSocket. Slow clients skip frames instead of lagging."""

    def __init__(self):
        self.queues = set()

    def publish(self, text):
        for q in list(self.queues):
            if q.full():
                try:
                    q.get_nowait()
                except asyncio.QueueEmpty:
                    pass
            q.put_nowait(text)


class Pipeline:
    def __init__(self):
        self.source = UdpSource(config.PI_HOST, config.VIDEO_PORT, config.HELLO_PORT).start()
        self.telemetry = Telemetry(config.PI_URL, config.PI_KEY, enabled=bool(config.PI_KEY)).start()
        if not config.PI_KEY:
            self.telemetry.error = "no PI_KEY: findings are stored without GPS"
        self.analyzer = Analyzer()
        self.scans = ScanStore()
        self.spray = SprayController(config.PI_URL, config.PI_KEY, self.scans)
        self.hub = Hub()
        self.loop = None
        self.jpeg_lock = threading.Lock()
        self.jpeg, self.jpeg_seq = None, 0
        self.fps = 0.0
        self.infer_ms = 0.0
        self.last_result = None

    def start(self, loop):
        self.loop = loop
        threading.Thread(target=self._run, daemon=True, name="pipeline").start()

    def status(self):
        age = self.source.age()
        return {
            "pi_host": config.PI_HOST,
            "video_port": config.VIDEO_PORT,
            "sender": self.source.sender,
            "video_live": age is not None and age < 3,
            "video_age": round(age, 1) if age is not None else None,
            "video_error": self.source.error,
            "camera_fps": round(self.source.fps(), 1),
            "telemetry_error": self.telemetry.error,
            "fps": round(self.fps, 1),
            "infer_ms": round(self.infer_ms),
            **self.analyzer.status(),
        }

    def _run(self):
        period = 1.0 / max(config.INFER_FPS, 0.5)
        last_seq, last_sent, frames, fps_t = -1, 0.0, 0, time.time()
        while True:
            t0 = time.time()
            frame, seq = self.source.get()
            telem = self.telemetry.latest()
            msg = None
            if frame is not None and seq != last_seq:
                last_seq = seq
                ti = time.time()
                try:
                    result, shown = self.analyzer.analyze(frame)
                    self.analyzer.runtime_error = None
                except Exception as e:
                    self.analyzer.runtime_error = "analysis failed: %s" % e
                    result, shown = None, frame
                self.infer_ms = (time.time() - ti) * 1000
                finding = self.scans.record(shown, result, telem) if result else None
                self.spray.consider(result, telem, self.scans.active_id)
                self.last_result = result
                ok, buf = cv2.imencode(".jpg", shown, [cv2.IMWRITE_JPEG_QUALITY, config.JPEG_QUALITY])
                if ok:
                    jpg = buf.tobytes()
                    with self.jpeg_lock:
                        self.jpeg, self.jpeg_seq = jpg, self.jpeg_seq + 1
                    h, w = frame.shape[:2]
                    msg = {"type": "frame", "t": time.time(),
                           "frame": base64.b64encode(jpg).decode("ascii"), "width": w, "height": h,
                           "result": result, "new_finding": finding}
                frames += 1
            elif time.time() - last_sent > 1.0:
                msg = {"type": "status", "t": time.time()}   # no new video: still send telemetry and errors
            if time.time() - fps_t >= 2.0:
                self.fps, frames, fps_t = frames / (time.time() - fps_t), 0, time.time()
            if msg is not None:
                msg["telemetry"] = telem
                msg["status"] = self.status()
                msg["scan"] = self.scans.live()
                msg["mission"] = self.telemetry.mission()
                msg["spray"] = self.spray.status(telem)
                text = json.dumps(msg)
                self.loop.call_soon_threadsafe(self.hub.publish, text)
                last_sent = time.time()
            time.sleep(max(0.0, period - (time.time() - t0)))


pipeline = Pipeline()
pi_mission = PiMission(config.PI_URL, config.PI_KEY)
auth = Auth()
COOKIE = "bg_session"


@asynccontextmanager
async def lifespan(app):
    if config.AUTH_ENABLED:
        password = auth.ensure_admin()
        if password:
            print("\n" + "=" * 64 + "\n BananaGuard: created the first account\n   username: %s\n   password: %s\n"
                  " Sign in and change it (user menu > Change password).\n" % (config.ADMIN_USER, password)
                  + "=" * 64 + "\n", flush=True)
    else:
        print("BananaGuard: AUTH_ENABLED=false, no sign-in required", flush=True)
    pipeline.start(asyncio.get_running_loop())
    yield


app = FastAPI(title="BananaGuard server", lifespan=lifespan)
# the mobile app signs in with a bearer token, not cookies, so no credentials are allowed cross-origin
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])


@app.exception_handler(AuthError)
async def auth_error(request, e: AuthError):
    return JSONResponse({"detail": e.detail}, status_code=e.status)


# ---- sign-in ---------------------------------------------------------------------------------------
# the token comes from "Authorization: Bearer" (mobile app), the session cookie (web page),
# or ?token= (links the phone opens without headers: snapshots, CSV, the live WebSocket)

OPEN_USER = {"id": 0, "username": "local", "role": "superadmin", "created": 0, "last_login": None}


def _token(request):
    h = request.headers.get("authorization", "")
    if h.lower().startswith("bearer "):
        return h[7:].strip()
    return request.cookies.get(COOKIE) or request.query_params.get("token") or ""


def _user(request):
    if not config.AUTH_ENABLED:
        return OPEN_USER
    return auth.user_for_token(_token(request))


def need(role):
    def dep(request: Request):
        user = _user(request)
        if user is None:
            raise HTTPException(401, "sign in first")
        if not role_at_least(user["role"], role):
            raise HTTPException(403, "your account (%s) can't do this; it needs %s" % (user["role"], role))
        return user
    return dep


viewer, operator, admin = Depends(need("viewer")), Depends(need("operator")), Depends(need("admin"))


class Login(BaseModel):
    username: str
    password: str
    client: str = ""


class PasswordChange(BaseModel):
    current: str
    new: str


class NewUser(BaseModel):
    username: str
    password: str
    role: str = "operator"


class UserUpdate(BaseModel):
    role: str | None = None
    password: str | None = None


@app.post("/auth/login")
def login(body: Login, request: Request):
    if not config.AUTH_ENABLED:
        return {"token": "", "user": OPEN_USER, "auth": False}
    ip = request.client.host if request.client else ""
    token, user = auth.login(body.username, body.password, ip, body.client or request.headers.get("user-agent", ""))
    resp = JSONResponse({"token": token, "user": user, "auth": True})
    resp.set_cookie(COOKIE, token, max_age=int(config.SESSION_DAYS * 86400), httponly=True, samesite="strict",
                    secure=request.url.scheme == "https")
    return resp


@app.post("/auth/logout")
def logout(request: Request):
    token = _token(request)
    if token and config.AUTH_ENABLED:
        auth.logout(token)
    resp = JSONResponse({"ok": True})
    resp.delete_cookie(COOKIE)
    return resp


@app.get("/auth/me")
def me(user=viewer):
    return {"user": user, "auth": config.AUTH_ENABLED, "roles": ROLES, "assignable_roles": assignable_roles(user)}


@app.post("/auth/password")
def change_password(body: PasswordChange, request: Request, user=viewer):
    if not config.AUTH_ENABLED:
        raise HTTPException(400, "sign-in is turned off (AUTH_ENABLED=false)")
    auth.change_password(user, body.current, body.new, _token(request))
    return {"ok": True}


@app.get("/users")
def list_users(user=admin):
    """Every account, with can_manage: whether you may change it (admins can't touch admins or superadmins)."""
    return [{**u, "can_manage": can_manage(user, u["role"]) and u["id"] != user["id"]} for u in auth.users()]


@app.post("/users")
def add_user(body: NewUser, user=admin):
    return auth.add_user(body.username, body.password, body.role, actor=user)


@app.patch("/users/{user_id}")
def update_user(user_id: int, body: UserUpdate, user=admin):
    if body.role is not None:
        if user_id == user["id"]:
            raise HTTPException(409, "you can't change your own role")
        auth.set_role(user_id, body.role, actor=user)
    if body.password:
        auth.set_password(user_id, body.password, actor=user)
    found = auth.get_user(user_id)
    if not found:
        raise HTTPException(404, "no such user")
    return found


@app.delete("/users/{user_id}")
def delete_user(user_id: int, user=admin):
    if user_id == user["id"]:
        raise HTTPException(409, "you can't remove your own account")
    auth.remove_user(user_id, actor=user)
    return {"ok": True}


@app.get("/", include_in_schema=False)
def index():
    return FileResponse(STATIC / "index.html", headers={"Cache-Control": "no-store"})


app.mount("/static", StaticFiles(directory=STATIC), name="static")


@app.get("/health")
def health(request: Request):
    """Without a sign-in only says the server is up (the app's connection test); signed in, the full status."""
    user = _user(request)
    if user is None:
        return {"ok": True, "auth": True, "signed_in": False}
    return {"ok": True, "auth": config.AUTH_ENABLED, "signed_in": True, **pipeline.status(),
            "telemetry": pipeline.telemetry.latest(), "scan": pipeline.scans.live(), "result": pipeline.last_result}


@app.websocket("/ws/live")
async def ws_live(ws: WebSocket):
    await ws.accept()   # accept first: a close before accept reaches the client as a failed handshake, not 4401
    if _user(ws) is None:
        await ws.close(code=4401, reason="sign in first")
        return
    q = asyncio.Queue(maxsize=1)
    pipeline.hub.queues.add(q)
    token, checked = _token(ws), time.time()
    try:
        while True:
            await ws.send_text(await q.get())
            if config.AUTH_ENABLED and time.time() - checked > 10:   # signed out / password changed: drop it
                checked = time.time()
                if auth.user_for_token(token) is None:
                    await ws.close(code=4401, reason="signed out")
                    break
    except (WebSocketDisconnect, RuntimeError):
        pass
    finally:
        pipeline.hub.queues.discard(q)


def _mjpeg(get):
    async def frames():
        last = -1
        while True:
            jpg, seq = get()
            if jpg is None or seq == last:
                await asyncio.sleep(0.03)
                continue
            last = seq
            yield b"--frame\r\nContent-Type: image/jpeg\r\nContent-Length: %d\r\n\r\n" % len(jpg) + jpg + b"\r\n"

    return StreamingResponse(frames(), media_type="multipart/x-mixed-replace; boundary=frame",
                             headers={"Cache-Control": "no-store"})


def _annotated():
    with pipeline.jpeg_lock:
        return pipeline.jpeg, pipeline.jpeg_seq


@app.get("/video/annotated.mjpg")
async def annotated_mjpeg(user=viewer):
    return _mjpeg(_annotated)


@app.get("/video/raw.mjpg")
async def raw_mjpeg(user=viewer):
    return _mjpeg(pipeline.source.jpeg)


@app.get("/snapshot.jpg")
def snapshot_now(user=viewer):
    jpg, _ = _annotated()
    if jpg is None:
        raise HTTPException(503, "no frame yet")
    return Response(jpg, media_type="image/jpeg", headers={"Cache-Control": "no-store"})


# ---- scans -----------------------------------------------------------------------------------------

class ScanStart(BaseModel):
    farm: str = ""


@app.post("/scans")
def start_scan(body: ScanStart, user=operator):
    return pipeline.scans.get(pipeline.scans.start(body.farm.strip()))


@app.post("/scans/{scan_id}/stop")
def stop_scan(scan_id: int, user=operator):
    if not pipeline.scans.stop(scan_id):
        raise HTTPException(409, "scan %d is not running" % scan_id)
    return pipeline.scans.get(scan_id)


@app.get("/scans")
def list_scans(user=viewer):
    return pipeline.scans.list()


@app.get("/scans/{scan_id}")
def get_scan(scan_id: int, user=viewer):
    scan = pipeline.scans.get(scan_id)
    if scan is None:
        raise HTTPException(404, "no scan %d" % scan_id)
    return scan


@app.get("/scans/{scan_id}/report.csv")
def scan_csv(scan_id: int, user=viewer):
    text = pipeline.scans.csv(scan_id)
    if text is None:
        raise HTTPException(404, "no scan %d" % scan_id)
    return Response(text, media_type="text/csv",
                    headers={"Content-Disposition": 'attachment; filename="bananaguard_scan_%d.csv"' % scan_id})


@app.get("/snapshots/{name}")
def snapshot(name: str, user=viewer):
    path = (config.SNAPSHOT_DIR / name).resolve()
    if path.parent != config.SNAPSHOT_DIR.resolve() or not path.is_file():
        raise HTTPException(404, "no such snapshot")
    return FileResponse(path, media_type="image/jpeg")


# ---- sprayer (pump on the Pi's GPIO relay) -----------------------------------------------------------

class SprayAuto(BaseModel):
    on: bool


class SprayNow(BaseModel):
    seconds: float | None = None
    test: bool = False


@app.get("/spray")
def spray_status(user=viewer):
    return pipeline.spray.status(pipeline.telemetry.latest())


@app.post("/spray/auto")
def spray_auto(body: SprayAuto, user=operator):
    """Turn automatic spraying on or off (it starts as AUTO_SPRAY in .env)."""
    pipeline.spray.set_auto(body.on)
    return pipeline.spray.status(pipeline.telemetry.latest())


@app.post("/spray")
def spray_now(body: SprayNow, user=operator):
    """Spray now. test=true is a short bench check of the pump with the drone disarmed (the Pi enforces both)."""
    seconds = body.seconds if body.seconds is not None else (1.0 if body.test else config.SPRAY_SECONDS)
    pipeline.telemetry.fetch()
    row = pipeline.spray.fire(seconds, reason="manual", telem=pipeline.telemetry.latest(),
                              scan_id=None if body.test else pipeline.scans.active_id,
                              user=user["username"], test=body.test)
    if not row["ok"]:
        raise HTTPException(409, row["error"])
    return {"spray": row, **pipeline.spray.status(pipeline.telemetry.latest())}


@app.post("/spray/stop")
def spray_stop(user=operator):
    try:
        pipeline.spray.stop()
    except Exception as e:
        raise HTTPException(502, "couldn't stop the pump: %s" % e)
    pipeline.telemetry.fetch()
    return pipeline.spray.status(pipeline.telemetry.latest())


# ---- waypoint missions (forwarded to the Pi mission-control server, which checks its limits) ---------

class Waypoint(BaseModel):
    lat: float
    lon: float
    alt: float
    hold: float = 0


class MissionPlan(BaseModel):
    alt: float
    speed: float
    end: str
    waypoints: list[Waypoint]


class MissionCommand(BaseModel):
    action: str


def _pi(call):
    try:
        call()
    except PiMissionError as e:
        raise HTTPException(e.status, e.detail)
    pipeline.telemetry.fetch()   # fresh state, not the last 1 s poll
    return pipeline.telemetry.mission()


@app.get("/mission")
def mission_state(user=viewer):
    """Mission on the drone, the Pi's limits, pre-start checks and recent messages."""
    return pipeline.telemetry.mission()


@app.post("/mission")
def mission_upload(plan: MissionPlan, user=operator):
    """Upload a waypoint mission; the Pi checks its limits and verifies the upload by reading it back."""
    return _pi(lambda: pi_mission.upload(plan.model_dump()))


@app.post("/mission/read")
def mission_read(user=operator):
    return _pi(pi_mission.read)


@app.post("/mission/command")
def mission_command(body: MissionCommand, user=operator):
    """start, hold, resume, rtl or land. Start is refused by the Pi until the pilot has armed with the sticks."""
    return _pi(lambda: pi_mission.command(body.action))
