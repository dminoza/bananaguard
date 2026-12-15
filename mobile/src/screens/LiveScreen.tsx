import React, { useState } from "react";
import { Image, Linking, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useNavigation } from "@react-navigation/native";
import { useServer } from "../context/ServerContext";
import LiveVideo from "../components/LiveVideo";
import SeverityBadge from "../components/SeverityBadge";
import SprayCard from "../components/SprayCard";
import { api, canOperate } from "../services/api";
import { Badge, Button, Card, Field, Header, notify, ProgressBar, Row, Screen, Section } from "../ui";
import { colors, radius, space, type } from "../theme";
import { fmtLatLon, fmtPct } from "../format";

// Live: the drone camera with the lesion overlay, the leaf class, Black Sigatoka severity, scan recording
// and drone telemetry.
export default function LiveScreen() {
	const nav = useNavigation<any>();
	const { feed, url, user } = useServer();
	const operator = canOperate(user);
	const { connected, message, recent } = feed;
	const st = message?.status;
	const t = message?.telemetry;
	const r = message?.result;
	const scan = message?.scan ?? null;
	const [farm, setFarm] = useState("");
	const [busy, setBusy] = useState(false);

	const startScan = async () => {
		setBusy(true);
		try {
			await api.startScan(farm.trim());
		} catch (e: any) {
			notify("Could not start the scan", e.message);
		} finally {
			setBusy(false);
		}
	};
	const stopScan = async () => {
		if (!scan) return;
		setBusy(true);
		try {
			const id = scan.id;
			await api.stopScan(id);
			nav.navigate("ScanDetail", { id });
		} catch (e: any) {
			notify("Could not stop the scan", e.message);
		} finally {
			setBusy(false);
		}
	};

	const warnings = [st?.cls_error, st?.seg_error, st?.runtime_error, st && !st.video_live ? st.video_error : null].filter(Boolean) as string[];

	return (
		<Screen>
			<Header
				title="Live scan"
				subtitle="Drone camera · leaf classification · Black Sigatoka severity"
				right={
					<Badge
						label={!connected ? "Server offline" : st?.video_live ? "Camera live" : "No video"}
						tone={!connected ? "danger" : st?.video_live ? "success" : "warning"}
						dot
					/>
				}
			/>

			<LiveVideo feed={feed} serverUrl={url} />
			<Text style={[type.small, { marginTop: 6 }]}>
				{st?.video_live ? `${message?.width ?? ""}×${message?.height ?? ""} · camera ${st.camera_fps} fps · analysed ${st.fps} fps · ${st.infer_ms} ms` : " "}
			</Text>

			<Row style={{ marginTop: space.md }}>
				<Card style={{ flex: 1 }}>
					<Text style={type.overline}>Leaf class</Text>
					<Text style={[styles.big, { color: r?.healthy === false ? colors.danger : colors.primaryLight }]} numberOfLines={2}>
						{r?.leaf_class ?? "–"}
					</Text>
					<Text style={type.small}>
						{r?.cls_conf != null
							? `${Math.round(r.cls_conf * 100)}% · ${r.healthy ? "healthy" : "not healthy"}`
							: st && !st.cls_loaded
								? "classifier not loaded"
								: " "}
					</Text>
					{(r?.top ?? []).map((x) => (
						<View key={x.label} style={{ marginTop: 6 }}>
							<View style={styles.between}>
								<Text style={[type.small, { color: colors.text }]} numberOfLines={1}>
									{x.label}
								</Text>
								<Text style={type.small}>{Math.round(x.conf * 100)}%</Text>
							</View>
							<ProgressBar value={x.conf * 100} tone="primary" height={5} />
						</View>
					))}
				</Card>
				<Card style={{ flex: 1 }}>
					<Text style={type.overline}>Severity</Text>
					<View style={{ marginTop: 6 }}>
						<SeverityBadge severity={r?.severity} big />
					</View>
					<Text style={[styles.big, { marginTop: 6 }]}>{r?.segmented ? fmtPct(r.lesion_pct) : "–"}</Text>
					<Text style={type.small}>
						{r?.segmented
							? `${r.lesion_count} lesion${r.lesion_count === 1 ? "" : "s"} of leaf area`
							: st && !st.seg_loaded
								? "segmentation not loaded"
								: r?.healthy
									? "healthy leaf"
									: " "}
					</Text>
					<View style={{ marginTop: 8 }}>
						<ProgressBar value={Math.min(100, (r?.lesion_pct ?? 0) * 2)} tone="danger" height={6} />
					</View>
				</Card>
			</Row>

			<Section title="Scan">
				<Card>
					{scan ? (
						<>
							<View style={styles.between}>
								<View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
									<View style={styles.recDot} />
									<Text style={type.subtitle}>Scan #{scan.id} recording</Text>
								</View>
								<Badge label={fmtLatLon(t?.lat ?? null, t?.lon ?? null)} tone={t?.lat != null ? "primary" : "warning"} />
							</View>
							<View style={styles.stats}>
								<Stat label="frames" value={String(scan.totals.frames)} />
								<Stat label="diseased" value={String(scan.totals.diseased_frames)} />
								<Stat label="findings" value={String(scan.totals.findings)} />
								<Stat label="worst" value={fmtPct(scan.totals.max_pct)} />
								<Stat label="sprayed" value={String(scan.totals.sprays ?? 0)} />
							</View>
							{operator ? <Button title="Stop scan" icon="stop-circle-outline" variant="danger" onPress={stopScan} loading={busy} /> : null}
						</>
					) : !operator ? (
						<Text style={type.small}>Your account can watch only. An operator starts and stops scans.</Text>
					) : (
						<>
							<Field label="Farm / block" icon="leaf-outline" placeholder="e.g. Block A, Cavendish" value={farm} onChangeText={setFarm} />
							<Button title="Start scan" icon="radio-button-on" variant="banana" onPress={startScan} loading={busy} disabled={!connected} />
							<Text style={[type.small, { marginTop: 8 }]}>Diseased leaves seen during a scan are saved with the drone's GPS position and a snapshot.</Text>
						</>
					)}
				</Card>
			</Section>

			<Section title="Sprayer">
				<SprayCard spray={message?.spray} operator={operator} />
			</Section>

			{scan ? (
				<Section title="Latest findings">
					{recent.length ? (
						<ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10 }}>
							{recent.map((f) => (
								<Pressable key={f.id} onPress={() => nav.navigate("ScanDetail", { id: f.scan_id })} style={styles.finding}>
									{f.snapshot ? <Image source={{ uri: api.snapshotUrl(f.snapshot) }} style={styles.findingImg} /> : <View style={styles.findingImg} />}
									<View style={{ padding: 8, gap: 4 }}>
										<View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
											<SeverityBadge severity={f.severity} />
											<Text style={[type.small, { color: colors.text, fontWeight: "700" }]}>{fmtPct(f.lesion_pct)}</Text>
										</View>
										<Text style={[type.small, { fontSize: 11 }]}>{fmtLatLon(f.lat, f.lon)}</Text>
									</View>
								</Pressable>
							))}
						</ScrollView>
					) : (
						<Text style={type.small}>No diseased leaves yet.</Text>
					)}
				</Section>
			) : null}

			<Section title="Drone">
				<Card>
					<KV label="Link" value={!t?.pi_reachable ? "Pi telemetry off" : t.link ? "Flight controller OK" : "Pi OK, no FC link"} />
					<KV label="GPS" value={t?.fix != null ? `fix ${t.fix} · ${t.sats ?? 0} sats` : "–"} />
					<Pressable
						disabled={t?.lat == null || t?.lon == null}
						onPress={() => Linking.openURL(`https://www.google.com/maps/search/?api=1&query=${t!.lat},${t!.lon}`)}
						accessibilityLabel="Drone position, open in maps"
					>
						<KV label="Position" value={t?.lat != null && t?.lon != null ? `${fmtLatLon(t.lat, t.lon, 6)}  ↗` : t?.link ? "waiting for GPS fix" : "no GPS"} />
					</Pressable>
					<KV label="Altitude" value={t?.alt != null ? `${t.alt.toFixed(1)} m` : "–"} />
					<KV label="Mode" value={t?.mode ? `${t.mode}${t.armed ? " · armed" : ""}` : "–"} />
					<KV
						label="Battery"
						value={t?.voltage != null ? `${t.voltage.toFixed(1)} V${t.battery_percent != null ? ` · ${t.battery_percent}%` : ""}` : "–"}
						last
					/>
				</Card>
			</Section>

			{warnings.length ? (
				<View style={{ marginTop: space.lg, gap: 6 }}>
					{warnings.map((w) => (
						<View key={w} style={styles.warn}>
							<Ionicons name="alert-circle" size={15} color={colors.warning} />
							<Text style={[type.small, { color: colors.text, flex: 1 }]}>{w}</Text>
						</View>
					))}
				</View>
			) : null}
		</Screen>
	);
}

function Stat({ label, value }: { label: string; value: string }) {
	return (
		<View style={{ flex: 1, alignItems: "center" }}>
			<Text style={[type.title, { fontSize: 17 }]}>{value}</Text>
			<Text style={[type.small, { fontSize: 11 }]}>{label}</Text>
		</View>
	);
}

function KV({ label, value, last }: { label: string; value: string; last?: boolean }) {
	return (
		<View style={[styles.kv, last && { borderBottomWidth: 0 }]}>
			<Text style={[type.body, { color: colors.textMuted }]}>{label}</Text>
			<Text style={[type.body, { fontWeight: "700", fontVariant: ["tabular-nums"] }]}>{value}</Text>
		</View>
	);
}

const styles = StyleSheet.create({
	big: { fontSize: 22, fontWeight: "800", color: colors.text, marginTop: 4 },
	between: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 },
	recDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.danger },
	stats: {
		flexDirection: "row",
		marginVertical: space.md,
		backgroundColor: colors.surfaceAlt,
		borderRadius: radius.md,
		paddingVertical: 10,
		borderWidth: 1,
		borderColor: colors.border,
	},
	finding: { width: 160, backgroundColor: colors.surface, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, overflow: "hidden" },
	findingImg: { width: "100%", height: 100, backgroundColor: colors.border },
	kv: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 9, borderBottomWidth: 1, borderBottomColor: colors.border },
	warn: { flexDirection: "row", gap: 8, alignItems: "flex-start", backgroundColor: colors.warningSoft, borderRadius: radius.sm, padding: 10 },
});
