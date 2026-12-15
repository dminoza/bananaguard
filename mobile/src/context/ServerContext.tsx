// The BananaGuard server address and the sign-in (both saved on the phone), and ONE live connection shared by
// every screen. The sign-in belongs to one server: changing the address signs out.
import React, { createContext, ReactNode, useCallback, useContext, useEffect, useRef, useState } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import {
	api,
	DEFAULT_SERVER_URL,
	Finding,
	getServerUrl,
	LiveMessage,
	normalizeUrl,
	setAuthToken,
	setServerUrl,
	setUnauthorizedHandler,
	User,
	wsUrl,
} from "../services/api";

const STORAGE_KEY = "bananaguard.serverUrl";
const SESSION_KEY = "bananaguard.session"; // { url, token, user }
const MAX_RECENT = 20;

export type LiveFeed = {
	connected: boolean; // WebSocket to the server is open
	frameUri: string | null; // newest annotated frame as a data: URI
	message: LiveMessage | null; // newest message (result, telemetry, status, scan, mission)
	recent: Finding[]; // findings of the running scan, newest first
};

type ServerCtx = {
	url: string;
	ready: boolean; // the saved address and sign-in have been loaded
	setUrl: (url: string) => Promise<void>;
	user: User | null; // null = signed out: the app shows the sign-in screen
	authNote: string | null; // why the user was signed out (shown on the sign-in screen)
	signIn: (url: string, username: string, password: string) => Promise<void>;
	signOut: (note?: string) => Promise<void>;
	feed: LiveFeed;
};

const Ctx = createContext<ServerCtx | null>(null);

export function ServerProvider({ children }: { children: ReactNode }) {
	const [url, setUrlState] = useState(getServerUrl());
	const [ready, setReady] = useState(false);
	const [user, setUser] = useState<User | null>(null);
	const [authNote, setAuthNote] = useState<string | null>(null);

	const clearSession = useCallback(async (note?: string) => {
		setAuthToken("");
		setUser(null);
		setAuthNote(note ?? null);
		await AsyncStorage.removeItem(SESSION_KEY);
	}, []);

	useEffect(() => {
		(async () => {
			try {
				const saved = await AsyncStorage.getItem(STORAGE_KEY);
				if (saved) setServerUrl(saved);
				setUrlState(getServerUrl());
				const raw = await AsyncStorage.getItem(SESSION_KEY);
				const session = raw ? JSON.parse(raw) : null;
				if (session?.token && session.url === getServerUrl()) {
					setAuthToken(session.token);
					setUser(session.user);
					// still valid? (offline: keep it; the server says 401 later if not)
					api.me().then(
						(r) => setUser(r.user),
						(e) => e?.status === 401 && clearSession("Your sign-in ended. Sign in again."),
					);
				}
			} catch {}
			setReady(true);
		})();
	}, [clearSession]);

	// any request answered 401 = the session is gone (expired, password changed, account removed)
	useEffect(() => {
		setUnauthorizedHandler(() => clearSession("Your sign-in ended. Sign in again."));
		return () => setUnauthorizedHandler(null);
	}, [clearSession]);

	const setUrl = useCallback(
		async (next: string) => {
			const u = normalizeUrl(next) || DEFAULT_SERVER_URL;
			if (u !== getServerUrl()) await clearSession();
			setServerUrl(u);
			setUrlState(u);
			await AsyncStorage.setItem(STORAGE_KEY, u);
		},
		[clearSession],
	);

	const signIn = useCallback(async (address: string, username: string, password: string) => {
		const u = normalizeUrl(address) || DEFAULT_SERVER_URL;
		const r = await api.login(u, username.trim(), password);
		setServerUrl(u);
		setUrlState(u);
		setAuthToken(r.token);
		setAuthNote(null);
		setUser(r.user);
		await AsyncStorage.setItem(STORAGE_KEY, u);
		await AsyncStorage.setItem(SESSION_KEY, JSON.stringify({ url: u, token: r.token, user: r.user }));
	}, []);

	const signOut = useCallback(
		async (note?: string) => {
			await api.logout().catch(() => {});
			await clearSession(note);
		},
		[clearSession],
	);

	const feed = useLiveSocket(ready && user ? url : null, () => clearSession("Your sign-in ended. Sign in again."));
	return <Ctx.Provider value={{ url, ready, setUrl, user, authNote, signIn, signOut, feed }}>{children}</Ctx.Provider>;
}

export function useServer() {
	const c = useContext(Ctx);
	if (!c) throw new Error("useServer outside ServerProvider");
	return c;
}

export const useLiveFeed = () => useServer().feed;

// /ws/live from the server. Reconnects by itself, and starts over when the address changes.
function useLiveSocket(url: string | null, onAuthLost: () => void): LiveFeed {
	const authLost = useRef(onAuthLost);
	authLost.current = onAuthLost;
	const [connected, setConnected] = useState(false);
	const [frameUri, setFrameUri] = useState<string | null>(null);
	const [message, setMessage] = useState<LiveMessage | null>(null);
	const [recent, setRecent] = useState<Finding[]>([]);
	const scanId = useRef<number | null>(null);

	useEffect(() => {
		if (!url) return;
		let ws: WebSocket | null = null;
		let timer: ReturnType<typeof setTimeout> | null = null;
		let delay = 1000;
		let closed = false;
		setConnected(false);
		setFrameUri(null);
		setMessage(null);

		const connect = () => {
			ws = new WebSocket(wsUrl());
			ws.onopen = () => {
				setConnected(true);
				delay = 1000;
			};
			ws.onmessage = (e) => {
				let msg: LiveMessage;
				try {
					msg = JSON.parse(e.data as string);
				} catch {
					return;
				}
				const id = msg.scan?.id ?? null;
				if (id !== scanId.current) {
					scanId.current = id;
					setRecent([]);
				}
				if (msg.frame) setFrameUri("data:image/jpeg;base64," + msg.frame);
				const f = msg.new_finding;
				if (f) setRecent((prev) => [f, ...prev.filter((p) => p.id !== f.replaces)].slice(0, MAX_RECENT));
				setMessage(msg);
			};
			ws.onclose = (e) => {
				setConnected(false);
				if (closed) return;
				if (e.code === 4401) {
					authLost.current();
					return;
				}
				timer = setTimeout(connect, delay);
				delay = Math.min(delay * 2, 8000);
			};
			ws.onerror = () => ws?.close();
		};

		connect();
		return () => {
			closed = true;
			if (timer) clearTimeout(timer);
			ws?.close();
		};
	}, [url]);

	return { connected, frameUri, message, recent };
}
