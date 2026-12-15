// Client for bananaguard_server (the laptop): live analysis, scans, and waypoint missions relayed to the Pi.
// The server address can change at runtime (Settings), so every call reads it from getServerUrl().

let serverUrl = (process.env.EXPO_PUBLIC_SERVER_URL || "http://192.168.1.2:8001").replace(/\/+$/, "");

export const DEFAULT_SERVER_URL = serverUrl;
export const getServerUrl = () => serverUrl;
export const setServerUrl = (url: string) => {
	serverUrl = normalizeUrl(url);
};
export function normalizeUrl(url: string) {
	let u = url.trim().replace(/\/+$/, "");
	if (u && !/^https?:\/\//i.test(u)) u = "http://" + u;
	return u;
}
// Sign-in token from /auth/login. Sent as a Bearer header; links the phone opens without headers (photos,
// the CSV report, the live WebSocket) carry it as ?token=.
let authToken = "";
let onUnauthorized: (() => void) | null = null;
export const setAuthToken = (token: string) => {
	authToken = token;
};
export const setUnauthorizedHandler = (fn: (() => void) | null) => {
	onUnauthorized = fn;
};
const withToken = (url: string) => (authToken ? `${url}${url.includes("?") ? "&" : "?"}token=${encodeURIComponent(authToken)}` : url);

export const wsUrl = () => withToken(serverUrl.replace(/^http/, "ws") + "/ws/live");

// viewer, farmer < operator (scans, missions, flight) < admin (manages viewer/farmer/operator) < superadmin (manages all)
export type Role = "viewer" | "farmer" | "operator" | "admin" | "superadmin";
export type User = {
	id: number;
	username: string;
	role: Role;
	created: number;
	last_login: number | null;
	can_manage?: boolean; // in the Users list: whether you may change this account
};
export const ROLE_LEVEL: Record<Role, number> = { viewer: 0, farmer: 0, operator: 1, admin: 2, superadmin: 3 };
const level = (u: User | null) => (u ? (ROLE_LEVEL[u.role] ?? 0) : 0);
export const canOperate = (u: User | null) => level(u) >= 1;
export const isAdmin = (u: User | null) => level(u) >= 2;
export const ALL_ROLES: Role[] = ["viewer", "farmer", "operator", "admin", "superadmin"];
// roles this user may give to accounts (admins: up to operator; superadmins: all)
export const assignableRoles = (u: User | null): Role[] =>
	u?.role === "superadmin" ? ALL_ROLES : u?.role === "admin" ? ALL_ROLES.filter((r) => ROLE_LEVEL[r] < 2) : [];

export type Telemetry = {
	pi_reachable: boolean;
	link?: boolean;
	lat?: number | null;
	lon?: number | null;
	alt?: number | null;
	heading?: number | null;
	groundspeed?: number | null;
	mode?: string | null;
	armed?: boolean | null;
	fix?: number | null;
	sats?: number | null;
	voltage?: number | null;
	battery_percent?: number | null;
	battery_level?: string | null;
	wp_current?: number | null; // mission item being flown (0 home, 1 takeoff, 2 speed, 3.. waypoints)
};

export type MissionWaypoint = { lat: number; lon: number; alt: number; hold: number };

export type MissionPlan = {
	alt: number; // take-off altitude, metres
	speed: number; // m/s
	end: "RTL" | "LAND";
	waypoints: MissionWaypoint[];
};

export type MissionCheck = { ok: boolean; level: "block" | "warn"; text: string };

export type MissionAction = "start" | "resume" | "hold" | "rtl" | "land";

// The Pi's waypoint-mission state, relayed by the server.
export type MissionState = {
	pi_reachable: boolean;
	error: string | null;
	onboard?: MissionPlan | null;
	onboard_count?: number | null;
	limits?: { max_dist: number; max_alt: number } | null;
	checks?: MissionCheck[];
	messages?: { t: number; text: string }[];
};

// One analysed frame: leaf classification + Black Sigatoka segmentation + severity.
export type AnalysisResult = {
	leaf_class: string | null;
	cls_conf: number | null;
	healthy: boolean | null;
	top: { label: string; conf: number }[];
	segmented: boolean;
	lesions: { cls: string; conf: number; box: number[]; area_px: number }[];
	lesion_count: number;
	lesion_pct: number;
	leaf_pct: number | null;
	severity: string | null; // None | Low | Moderate | High | Severe
};

export type ServerStatus = {
	pi_host: string;
	video_port: number;
	sender: string | null;
	video_live: boolean;
	video_age: number | null;
	video_error: string | null;
	camera_fps: number;
	telemetry_error: string | null;
	fps: number;
	infer_ms: number;
	cls_loaded: boolean;
	seg_loaded: boolean;
	cls_error: string | null;
	seg_error: string | null;
	runtime_error: string | null;
	cls_classes: string[];
	seg_classes: string[];
	device: string | null;
	segment_always: boolean;
};

export type Finding = {
	id: number;
	scan_id: number;
	t: number;
	leaf_class: string | null;
	cls_conf: number | null;
	lesion_count: number;
	lesion_pct: number;
	severity: string;
	lat: number | null;
	lon: number | null;
	alt: number | null;
	snapshot: string | null;
	replaces?: number | null; // a worse view of the same spot replaced this earlier finding
	sprayed?: number; // sprays that hit this spot (scan detail only)
};

// One pump run the server asked the Pi for (ok 0 = the Pi refused, see error).
export type Spray = {
	id: number;
	scan_id: number | null;
	finding_id: number | null;
	t: number;
	seconds: number;
	reason: "auto" | "manual" | "test";
	severity: string | null;
	lesion_pct: number | null;
	lat: number | null;
	lon: number | null;
	ok: number;
	error: string | null;
	by_user: string | null;
};

// The pump on the Pi's GPIO relay, as the Pi reports it.
export type Pump = { mode: "gpio" | "simulated"; pin: number; on: boolean; left: number; count: number; error: string | null };

export type SprayStatus = {
	auto: boolean; // spray by itself during a scan when Black Sigatoka is min_severity or worse
	available: boolean; // the server has the Pi key
	ready: boolean;
	reason: string; // why it would or wouldn't spray now
	min_severity: string;
	seconds: number;
	cooldown: number;
	busy: boolean;
	last: Spray | null;
	pump: Pump | null; // null: the Pi isn't reachable or runs mission control without the sprayer
};

export type LiveScan = {
	id: number;
	totals: { frames: number; diseased_frames: number; findings: number; by_severity: Record<string, number>; max_pct: number; sprays?: number };
};

export type LiveMessage = {
	type: "frame" | "status";
	t: number;
	frame?: string; // base64 JPEG with lesions drawn in
	width?: number;
	height?: number;
	result?: AnalysisResult | null;
	new_finding?: Finding | null;
	telemetry: Telemetry;
	status: ServerStatus;
	scan: LiveScan | null;
	mission?: MissionState;
	spray?: SprayStatus;
};

export type ScanSummary = {
	id: number;
	farm: string;
	started: number;
	ended: number | null;
	findings: number;
	max_pct: number;
	sprays?: number;
	active: boolean;
};

export type ScanDetail = {
	id: number;
	farm: string;
	started: number;
	ended: number | null;
	active: boolean;
	totals: {
		findings: number;
		by_severity: Record<string, number>;
		max_pct: number;
		mean_pct: number;
		geotagged: number;
		sprays?: number;
		sprays_failed?: number;
	};
	findings: Finding[];
	sprays?: Spray[];
};

export type Health = ServerStatus & {
	ok: boolean;
	auth: boolean;
	signed_in: boolean; // false: only "ok" (the server is up); the rest needs a sign-in
	telemetry: Telemetry;
	scan: LiveScan | null;
	result: AnalysisResult | null;
};

async function request<T>(path: string, init?: RequestInit, timeoutMs = 70000, base = serverUrl): Promise<T> {
	const ctrl = new AbortController();
	const timer = setTimeout(() => ctrl.abort(), timeoutMs);
	let res: Response;
	try {
		res = await fetch(base + path, {
			...init,
			signal: ctrl.signal,
			headers: {
				"Content-Type": "application/json",
				...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
				...(init?.headers || {}),
			},
		});
	} catch (e: any) {
		throw new Error(e?.name === "AbortError" ? "the server did not answer in time" : `can't reach ${base}`);
	} finally {
		clearTimeout(timer);
	}
	if (res.status === 401 && !path.startsWith("/auth/")) onUnauthorized?.();
	if (!res.ok) {
		let detail = res.statusText;
		try {
			detail = (await res.json()).detail ?? detail;
		} catch {}
		const err: Error & { status?: number } = new Error(res.status < 500 ? String(detail) : `${res.status}: ${detail}`);
		err.status = res.status;
		throw err;
	}
	return res.json();
}

export const api = {
	health: () => request<Health>("/health", undefined, 5000),
	// sign-in against a given server address (the login screen can change it before saving)
	login: (base: string, username: string, password: string) =>
		request<{ token: string; user: User; auth: boolean }>(
			"/auth/login",
			{ method: "POST", body: JSON.stringify({ username, password, client: "BananaGuard mobile" }) },
			10000,
			normalizeUrl(base),
		),
	logout: () => request<{ ok: boolean }>("/auth/logout", { method: "POST" }, 5000),
	me: () => request<{ user: User; auth: boolean }>("/auth/me", undefined, 8000),
	changePassword: (current: string, next: string) =>
		request<{ ok: boolean }>("/auth/password", { method: "POST", body: JSON.stringify({ current, new: next }) }),
	// user accounts (admin only)
	listUsers: () => request<User[]>("/users"),
	addUser: (username: string, password: string, role: Role) => request<User>("/users", { method: "POST", body: JSON.stringify({ username, password, role }) }),
	updateUser: (id: number, change: { role?: Role; password?: string }) => request<User>(`/users/${id}`, { method: "PATCH", body: JSON.stringify(change) }),
	removeUser: (id: number) => request<{ ok: boolean }>(`/users/${id}`, { method: "DELETE" }),
	startScan: (farm: string) => request<ScanDetail>("/scans", { method: "POST", body: JSON.stringify({ farm }) }),
	stopScan: (id: number) => request<ScanDetail>(`/scans/${id}/stop`, { method: "POST" }),
	listScans: () => request<ScanSummary[]>("/scans"),
	getScan: (id: number) => request<ScanDetail>(`/scans/${id}`),
	missionState: () => request<MissionState>("/mission"),
	uploadMission: (plan: MissionPlan) => request<MissionState>("/mission", { method: "POST", body: JSON.stringify(plan) }),
	readMission: () => request<MissionState>("/mission/read", { method: "POST" }),
	missionCommand: (action: MissionAction) => request<MissionState>("/mission/command", { method: "POST", body: JSON.stringify({ action }) }),
	// sprayer (operator): automatic on/off, spray now, a short bench test with the drone disarmed, stop
	sprayStatus: () => request<SprayStatus>("/spray"),
	setAutoSpray: (on: boolean) => request<SprayStatus>("/spray/auto", { method: "POST", body: JSON.stringify({ on }) }),
	sprayNow: (test = false) => request<SprayStatus & { spray: Spray }>("/spray", { method: "POST", body: JSON.stringify({ test }) }, 15000),
	stopSpray: () => request<SprayStatus>("/spray/stop", { method: "POST" }, 15000),
	snapshotUrl: (name: string) => withToken(`${serverUrl}/snapshots/${encodeURIComponent(name)}`),
	reportUrl: (id: number) => withToken(`${serverUrl}/scans/${id}/report.csv`),
};
