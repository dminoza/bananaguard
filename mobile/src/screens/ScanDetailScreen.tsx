import React, { useCallback, useEffect, useState } from "react";
import { Image, Linking, Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useNavigation, useRoute } from "@react-navigation/native";
import MissionMap from "../components/MissionMap";
import SeverityBadge from "../components/SeverityBadge";
import { api, ScanDetail } from "../services/api";
import { Badge, Button, Card, EmptyState, Header, notify, Screen, Section } from "../ui";
import { colors, radius, SEVERITIES, space, type } from "../theme";
import { fmtClock, fmtDateTime, fmtLatLon, fmtPct } from "../format";

// One scan: totals by severity, the findings on a map, every finding with its snapshot, and the CSV report.
export default function ScanDetailScreen() {
	const nav = useNavigation<any>();
	const { id } = useRoute<any>().params as { id: number };
	const [scan, setScan] = useState<ScanDetail | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [photo, setPhoto] = useState<string | null>(null);
	const [mapTouch, setMapTouch] = useState(false);

	const load = useCallback(() => {
		api.getScan(id).then(setScan, (e) => setError(e.message));
	}, [id]);
	useEffect(load, [load]);
	// a scan still recording keeps updating
	useEffect(() => {
		if (!scan?.active) return;
		const t = setInterval(load, 3000);
		return () => clearInterval(t);
	}, [scan?.active, load]);

	if (error) {
		return (
			<Screen tabs={false}>
				<Header title={`Scan #${id}`} onBack={() => nav.goBack()} />
				<EmptyState icon="cloud-offline-outline" title="Can't load the scan" message={error} />
			</Screen>
		);
	}
	const t = scan?.totals;
	const points = (scan?.findings ?? [])
		.filter((f) => f.lat != null && f.lon != null)
		.map((f) => ({ lat: f.lat!, lon: f.lon!, severity: f.severity, pct: f.lesion_pct, sprayed: !!f.sprayed }));
	const minutes = scan ? ((scan.ended ?? Date.now() / 1000) - scan.started) / 60 : 0;
	const sevs = t ? Object.entries(t.by_severity).sort((a, b) => SEVERITIES.indexOf(b[0] as any) - SEVERITIES.indexOf(a[0] as any)) : [];

	const openReport = () => Linking.openURL(api.reportUrl(id)).catch((e) => notify("Could not open the report", String(e)));

	return (
		<Screen tabs={false} scrollEnabled={!mapTouch}>
			<Header
				title={scan?.farm || `Scan #${id}`}
				subtitle={scan ? `#${scan.id} · ${fmtDateTime(scan.started)} · ${minutes.toFixed(1)} min${scan.active ? " · recording" : ""}` : "Loading…"}
				onBack={() => nav.goBack()}
			/>

			{t ? (
				<Card>
					<View style={styles.totals}>
						<Total label="findings" value={String(t.findings)} />
						<Total label="mean" value={fmtPct(t.mean_pct)} />
						<Total label="worst" value={fmtPct(t.max_pct)} />
						<Total label="with GPS" value={String(t.geotagged)} />
						<Total label="sprayed" value={String(t.sprays ?? 0)} />
					</View>
					{t.sprays_failed ? (
						<Text style={[type.small, { marginTop: 6 }]}>
							{t.sprays_failed} spray request{t.sprays_failed === 1 ? " was" : "s were"} refused by the Pi.
						</Text>
					) : null}
					<View style={styles.sevRow}>
						{sevs.length ? (
							sevs.map(([k, v]) => <SeverityBadge key={k} severity={k} label={`${k}: ${v}`} />)
						) : (
							<Badge label="No diseased leaves recorded" tone="success" />
						)}
					</View>
					<Button title="Download CSV report" icon="download-outline" variant="outline" size="sm" onPress={openReport} style={{ marginTop: space.md }} />
				</Card>
			) : null}

			{points.length ? (
				<Section title="Map">
					<Card style={{ padding: 10 }}>
						<MissionMap
							data={{ draft: [], onboard: null, drone: null, target: null, maxDist: null, selected: null, editable: false, findings: points }}
							fitKey={points.length}
							onEvent={(e) => e.type === "touch" && setMapTouch(e.active)}
							height={300}
						/>
					</Card>
				</Section>
			) : null}

			<Section title="Findings">
				{scan && !scan.findings.length ? (
					<Text style={type.small}>Nothing was recorded in this scan.</Text>
				) : (
					<View style={{ gap: space.sm }}>
						{(scan?.findings ?? [])
							.slice()
							.reverse()
							.map((f) => (
								<Card key={f.id} style={styles.finding}>
									<Pressable onPress={() => f.snapshot && setPhoto(api.snapshotUrl(f.snapshot))} accessibilityLabel="Open the snapshot">
										{f.snapshot ? <Image source={{ uri: api.snapshotUrl(f.snapshot) }} style={styles.thumb} /> : <View style={styles.thumb} />}
									</Pressable>
									<View style={{ flex: 1, gap: 4 }}>
										<View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
											<SeverityBadge severity={f.severity} />
											<Text style={[type.body, { fontWeight: "800" }]}>{fmtPct(f.lesion_pct)}</Text>
											<Text style={type.small}>· {f.lesion_count} lesions</Text>
											{f.sprayed ? <Badge label="Sprayed" tone="info" icon="water" /> : null}
										</View>
										<Text style={[type.small, { color: colors.text }]} numberOfLines={1}>
											{f.leaf_class ?? "–"}
											{f.cls_conf != null ? ` (${Math.round(f.cls_conf * 100)}%)` : ""} · {fmtClock(f.t)}
										</Text>
										<Text style={type.small}>
											{fmtLatLon(f.lat, f.lon, 6)}
											{f.alt != null ? ` · ${f.alt.toFixed(1)} m` : ""}
										</Text>
									</View>
								</Card>
							))}
					</View>
				)}
			</Section>

			<Modal visible={!!photo} transparent animationType="fade" onRequestClose={() => setPhoto(null)}>
				<Pressable style={styles.modal} onPress={() => setPhoto(null)} accessibilityLabel="Close the photo">
					{photo ? <Image source={{ uri: photo }} style={styles.full} resizeMode="contain" /> : null}
					<Ionicons name="close" size={30} color="#fff" style={styles.close} />
				</Pressable>
			</Modal>
		</Screen>
	);
}

function Total({ label, value }: { label: string; value: string }) {
	return (
		<View style={{ flex: 1, alignItems: "center" }}>
			<Text style={[type.title, { fontSize: 18 }]}>{value}</Text>
			<Text style={[type.small, { fontSize: 11 }]}>{label}</Text>
		</View>
	);
}

const styles = StyleSheet.create({
	totals: {
		flexDirection: "row",
		backgroundColor: colors.surfaceAlt,
		borderRadius: radius.md,
		paddingVertical: 12,
		borderWidth: 1,
		borderColor: colors.border,
	},
	sevRow: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: space.md },
	finding: { flexDirection: "row", gap: 12, alignItems: "center", padding: 10 },
	thumb: { width: 84, height: 63, borderRadius: radius.sm, backgroundColor: colors.border },
	modal: { flex: 1, backgroundColor: "rgba(0,0,0,0.92)", alignItems: "center", justifyContent: "center" },
	full: { width: "100%", height: "80%" },
	close: { position: "absolute", top: 54, right: 20 },
});
