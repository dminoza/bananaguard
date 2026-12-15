import React, { useCallback, useEffect, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useFocusEffect, useNavigation } from "@react-navigation/native";
import { useServer } from "../context/ServerContext";
import LiveVideo from "../components/LiveVideo";
import MissionPanel from "../components/MissionPanel";
import { api, canOperate, ScanSummary } from "../services/api";
import { Header, Screen } from "../ui";
import { colors, radius, SEVERITIES, severityColors, space, type } from "../theme";

type FindingPoint = { lat: number; lon: number; severity: string; pct: number; sprayed: boolean };

// Map: the live camera on top, then the waypoint planner (tap to add, drag to move, upload, start/hold/RTL/land)
// with the drone's live position. A scan's findings can be overlaid, coloured by severity.
export default function MapScreen() {
	const nav = useNavigation<any>();
	const { feed, url, user } = useServer();
	const [mapTouch, setMapTouch] = useState(false);
	const [scans, setScans] = useState<ScanSummary[]>([]);
	const [scanId, setScanId] = useState<number | null>(null);
	const [findings, setFindings] = useState<FindingPoint[]>([]);
	const [findingsKey, setFindingsKey] = useState(0);

	useFocusEffect(
		useCallback(() => {
			api
				.listScans()
				.then(setScans)
				.catch(() => {});
		}, [url]),
	);

	useEffect(() => {
		if (scanId == null) {
			setFindings([]);
			return;
		}
		api
			.getScan(scanId)
			.then((s) => {
				setFindings(
					s.findings
						.filter((f) => f.lat != null && f.lon != null)
						.map((f) => ({ lat: f.lat!, lon: f.lon!, severity: f.severity, pct: f.lesion_pct, sprayed: !!f.sprayed })),
				);
				setFindingsKey((k) => k + 1);
			})
			.catch(() => setFindings([]));
	}, [scanId]);

	// the live camera, picture-in-picture in the map's corner; tap it for the full Live screen
	const video = (
		<View style={{ width: 150 }}>
			<LiveVideo feed={feed} serverUrl={url} compact onPress={() => nav.navigate("Live")} />
		</View>
	);

	return (
		<Screen scrollEnabled={!mapTouch}>
			<Header title="Mission map" subtitle="Plan waypoints, fly the drone and watch the camera" />

			<MissionPanel
				telemetry={feed.message?.telemetry}
				serverConnected={feed.connected}
				onMapTouch={setMapTouch}
				findings={findings}
				findingsKey={findingsKey}
				mapOverlay={video}
				mapHeight={440}
				readOnly={!canOperate(user)}
			/>

			<View style={{ marginTop: space.xl }}>
				<Text style={type.title}>Findings on the map</Text>
				<ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingVertical: space.sm }}>
					<Chip label="None" active={scanId == null} onPress={() => setScanId(null)} />
					{scans.slice(0, 10).map((s) => (
						<Chip key={s.id} label={`#${s.id} ${s.farm || ""} · ${s.findings}`} active={scanId === s.id} onPress={() => setScanId(s.id)} />
					))}
				</ScrollView>
				{scanId != null ? (
					<>
						<View style={styles.legend}>
							{SEVERITIES.map((s) => (
								<View key={s} style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
									<View style={[styles.dot, { backgroundColor: severityColors[s] }]} />
									<Text style={[type.small, { fontSize: 11 }]}>{s}</Text>
								</View>
							))}
						</View>
						<Text style={type.small}>
							{findings.length} geotagged finding{findings.length === 1 ? "" : "s"} shown on the map above
							{findings.some((f) => f.sprayed) ? `; ${findings.filter((f) => f.sprayed).length} sprayed (blue ring)` : ""}.
						</Text>
					</>
				) : (
					<Text style={type.small}>Pick a scan to show its diseased leaves on the map.</Text>
				)}
			</View>
		</Screen>
	);
}

function Chip({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
	return (
		<Pressable onPress={onPress} style={[styles.chip, active && styles.chipActive]} accessibilityRole="button" accessibilityState={{ selected: active }}>
			<Text style={[styles.chipText, active && { color: colors.onAccent }]} numberOfLines={1}>
				{label}
			</Text>
		</Pressable>
	);
}

const styles = StyleSheet.create({
	chip: {
		borderRadius: radius.pill,
		borderWidth: 1,
		borderColor: colors.borderStrong,
		backgroundColor: colors.surface,
		paddingHorizontal: 12,
		paddingVertical: 7,
		maxWidth: 220,
	},
	chipActive: { backgroundColor: colors.accent, borderColor: colors.accent },
	chipText: { fontSize: 12, fontWeight: "700", color: colors.text },
	legend: { flexDirection: "row", flexWrap: "wrap", gap: 10, marginBottom: 4 },
	dot: { width: 10, height: 10, borderRadius: 5 },
});
