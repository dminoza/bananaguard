import React, { useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useNavigation } from "@react-navigation/native";
import { useServer } from "../context/ServerContext";
import { api, Health, isAdmin } from "../services/api";
import { Badge, Button, Card, confirm, Field, Header, notify, Screen, Section } from "../ui";
import { colors, radius, space, type } from "../theme";

const ROLE_TEXT = {
	viewer: "Watches the live video, scans and map.",
	operator: "Starts scans, sends missions and flight commands.",
	farmer: "Sees the live view, scans, reports and map of the farm.",
	admin: "Operator, and manages viewer, farmer and operator accounts.",
	superadmin: "Manages every account, including admins.",
};

// Settings: the signed-in account, where the BananaGuard server is, and what it reports (video, models, Pi).
export default function SettingsScreen() {
	const nav = useNavigation<any>();
	const { url, setUrl, feed, user, signOut } = useServer();
	const [draft, setDraft] = useState(url);
	const [health, setHealth] = useState<Health | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [testing, setTesting] = useState(false);

	useEffect(() => setDraft(url), [url]);

	const test = async () => {
		setTesting(true);
		setError(null);
		try {
			setHealth(await api.health());
		} catch (e: any) {
			setHealth(null);
			setError(e.message);
		} finally {
			setTesting(false);
		}
	};
	useEffect(() => {
		test();
	}, [url]);

	const save = () =>
		confirm("Change the server?", "You will be signed out and sign in again on the new server.", "Change", () => {
			setUrl(draft);
		});

	const st = health;
	return (
		<Screen>
			<Header title="Settings" subtitle="Your account and the BananaGuard server on your laptop" />

			{user ? (
				<Card>
					<View style={styles.account}>
						<View style={styles.avatar}>
							<Text style={styles.avatarText}>{user.username.slice(0, 2).toUpperCase()}</Text>
						</View>
						<View style={{ flex: 1 }}>
							<Text style={type.subtitle}>{user.username}</Text>
							<Text style={type.small}>{ROLE_TEXT[user.role] ?? user.role}</Text>
						</View>
						<Badge label={user.role} tone={user.role === "viewer" || user.role === "farmer" ? "neutral" : "accent"} />
					</View>
					{isAdmin(user) ? (
						<Button title="Manage users" icon="people-outline" variant="secondary" onPress={() => nav.navigate("Users")} style={{ marginTop: space.lg }} />
					) : null}
					<PasswordChange />
					<Button title="Sign out" icon="log-out-outline" variant="outline" onPress={() => signOut()} style={{ marginTop: space.sm }} />
				</Card>
			) : null}

			<Section title="Server">
				<Card>
					<Field
						label="Server address"
						icon="server-outline"
						value={draft}
						onChangeText={setDraft}
						autoCapitalize="none"
						autoCorrect={false}
						keyboardType="url"
						placeholder="http://192.168.1.2:8001"
						hint="The laptop's Wi-Fi IP and port, shown when the server starts. The phone must be on the same Wi-Fi or the Pi's hotspot."
					/>
					<View style={{ flexDirection: "row", gap: space.sm }}>
						<Button title="Save" icon="checkmark" onPress={save} disabled={draft.trim() === url} style={{ flex: 1 }} />
						<Button title="Test" icon="pulse-outline" variant="outline" onPress={test} loading={testing} style={{ flex: 1 }} />
					</View>
					<View style={[styles.status, { backgroundColor: feed.connected ? colors.successSoft : colors.dangerSoft }]}>
						<Ionicons name={feed.connected ? "checkmark-circle" : "close-circle"} size={16} color={feed.connected ? colors.success : colors.danger} />
						<Text style={[type.small, { color: colors.text, flex: 1 }]}>
							{feed.connected ? `Connected to ${url}` : error ? `Not connected: ${error}` : `Connecting to ${url}…`}
						</Text>
					</View>
				</Card>
			</Section>

			{st?.signed_in ? (
				<Section title="Server status">
					<Card>
						<Line label="Drone camera" ok={st.video_live} value={st.video_live ? `${st.camera_fps} fps from ${st.sender}` : st.video_error || "no video"} />
						<Line label="Leaf classifier" ok={st.cls_loaded} value={st.cls_loaded ? st.cls_classes.join(", ") : st.cls_error || "not loaded"} />
						<Line label="Lesion segmentation" ok={st.seg_loaded} value={st.seg_loaded ? st.seg_classes.join(", ") : st.seg_error || "not loaded"} />
						<Line
							label="Pi mission control"
							ok={!!st.telemetry?.pi_reachable}
							value={
								st.telemetry?.pi_reachable
									? st.telemetry.link
										? "flight controller linked"
										: "no flight controller link"
									: st.telemetry_error || "not reachable"
							}
						/>
						<Line label="Analysis" ok value={`${st.fps} fps · ${st.infer_ms} ms${st.device ? ` · ${st.device}` : ""}`} last />
					</Card>
				</Section>
			) : null}

			<Section title="About">
				<Card>
					<Text style={type.body}>
						BananaGuard detects Black Sigatoka on Cavendish banana leaves from the drone camera. The Pi streams video to the server on your laptop, which
						classifies the leaf and segments the lesions; this app shows the results, records scans and plans the drone's waypoint missions.
					</Text>
					<View style={{ flexDirection: "row", gap: 6, marginTop: space.md, flexWrap: "wrap" }}>
						<Badge label="Version 1.0" tone="neutral" />
						<Badge label="Same server as the web app" tone="primary" />
					</View>
				</Card>
			</Section>
		</Screen>
	);
}

// Change your own password; the server signs your other devices out.
function PasswordChange() {
	const [open, setOpen] = useState(false);
	const [current, setCurrent] = useState("");
	const [next, setNext] = useState("");
	const [again, setAgain] = useState("");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);

	if (!open) return <Button title="Change password" icon="key-outline" variant="secondary" onPress={() => setOpen(true)} style={{ marginTop: space.lg }} />;

	const submit = async () => {
		if (next.length < 8) return setError("The new password needs at least 8 characters.");
		if (next !== again) return setError("The new passwords differ.");
		setBusy(true);
		setError(null);
		try {
			await api.changePassword(current, next);
			setOpen(false);
			setCurrent("");
			setNext("");
			setAgain("");
			notify("Password changed", "Your other devices were signed out.");
		} catch (e: any) {
			setError(e.message);
		} finally {
			setBusy(false);
		}
	};
	return (
		<View style={{ marginTop: space.lg }}>
			<Field label="Current password" icon="lock-closed-outline" value={current} onChangeText={setCurrent} secureTextEntry autoCapitalize="none" />
			<Field label="New password" icon="key-outline" value={next} onChangeText={setNext} secureTextEntry autoCapitalize="none" hint="At least 8 characters." />
			<Field label="New password again" icon="key-outline" value={again} onChangeText={setAgain} secureTextEntry autoCapitalize="none" />
			{error ? (
				<View style={[styles.status, { backgroundColor: colors.dangerSoft, marginTop: 0, marginBottom: space.md }]}>
					<Ionicons name="alert-circle" size={16} color={colors.danger} />
					<Text style={[type.small, { color: colors.text, flex: 1 }]}>{error}</Text>
				</View>
			) : null}
			<View style={{ flexDirection: "row", gap: space.sm }}>
				<Button title="Cancel" variant="outline" onPress={() => (setOpen(false), setError(null))} style={{ flex: 1 }} />
				<Button title="Save password" icon="checkmark" onPress={submit} loading={busy} style={{ flex: 1 }} />
			</View>
		</View>
	);
}

function Line({ label, value, ok, last }: { label: string; value: string; ok: boolean; last?: boolean }) {
	return (
		<View style={[styles.line, last && { borderBottomWidth: 0 }]}>
			<Ionicons name={ok ? "checkmark-circle" : "alert-circle"} size={18} color={ok ? colors.success : colors.warning} />
			<View style={{ flex: 1 }}>
				<Text style={[type.body, { fontWeight: "700" }]}>{label}</Text>
				<Text style={type.small}>{value}</Text>
			</View>
		</View>
	);
}

const styles = StyleSheet.create({
	account: { flexDirection: "row", alignItems: "center", gap: space.md },
	avatar: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.primary, alignItems: "center", justifyContent: "center" },
	avatarText: { color: "#fff", fontWeight: "800", fontSize: 15 },
	status: { flexDirection: "row", alignItems: "center", gap: 8, borderRadius: radius.sm, padding: 10, marginTop: space.md },
	line: { flexDirection: "row", gap: 10, alignItems: "flex-start", paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: colors.border },
});
