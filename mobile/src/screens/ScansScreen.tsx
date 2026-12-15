import React, { useCallback, useState } from "react";
import { RefreshControl, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect, useNavigation } from "@react-navigation/native";
import { useServer } from "../context/ServerContext";
import { api, ScanSummary } from "../services/api";
import { Badge, Card, EmptyState, Header, Screen } from "../ui";
import { colors, space, type } from "../theme";
import { fmtDateTime, fmtPct } from "../format";

// Scan history: every recorded scan, newest first.
export default function ScansScreen() {
	const nav = useNavigation<any>();
	const { url } = useServer();
	const [scans, setScans] = useState<ScanSummary[] | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [refreshing, setRefreshing] = useState(false);

	const load = useCallback(async () => {
		try {
			setScans(await api.listScans());
			setError(null);
		} catch (e: any) {
			setError(e.message);
		}
	}, [url]);

	useFocusEffect(
		useCallback(() => {
			load();
		}, [load]),
	);

	const onRefresh = async () => {
		setRefreshing(true);
		await load();
		setRefreshing(false);
	};

	return (
		<Screen refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.primary} />}>
			<Header title="Scans" subtitle="Recorded flights with geotagged Black Sigatoka findings" />
			{error ? (
				<EmptyState icon="cloud-offline-outline" title="Can't load scans" message={error} />
			) : scans && !scans.length ? (
				<EmptyState icon="leaf-outline" title="No scans yet" message="Start a scan on the Live tab while the drone flies over the farm." />
			) : (
				<View style={{ gap: space.md }}>
					{(scans ?? []).map((s) => (
						<Card key={s.id} onPress={() => nav.navigate("ScanDetail", { id: s.id })}>
							<View style={styles.row}>
								<View style={styles.icon}>
									<Ionicons name="leaf" size={18} color={colors.primary} />
								</View>
								<View style={{ flex: 1 }}>
									<Text style={type.subtitle} numberOfLines={1}>
										{s.farm || `Scan #${s.id}`}
									</Text>
									<Text style={type.small}>
										#{s.id} · {fmtDateTime(s.started)}
									</Text>
								</View>
								{s.active ? <Badge label="Recording" tone="danger" dot /> : <Ionicons name="chevron-forward" size={18} color={colors.textSubtle} />}
							</View>
							<View style={styles.meta}>
								<Badge label={`${s.findings} finding${s.findings === 1 ? "" : "s"}`} tone={s.findings ? "warning" : "success"} />
								<Badge label={`worst ${fmtPct(s.max_pct)}`} tone="neutral" />
							</View>
						</Card>
					))}
				</View>
			)}
		</Screen>
	);
}

const styles = StyleSheet.create({
	row: { flexDirection: "row", alignItems: "center", gap: 12 },
	icon: { width: 38, height: 38, borderRadius: 12, backgroundColor: colors.primarySoft, alignItems: "center", justifyContent: "center" },
	meta: { flexDirection: "row", gap: 8, marginTop: space.md },
});
