import React, { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { api, SprayStatus } from "../services/api";
import { Badge, Button, Card, ToggleRow } from "../ui";
import { colors, radius, type } from "../theme";

// The sprayer pump on the Pi (GPIO relay). During a scan the server sprays by itself when Black Sigatoka is
// at min_severity or worse and the drone is armed; operators can switch that off, spray now, test or stop.
export default function SprayCard({ spray, operator }: { spray: SprayStatus | undefined; operator: boolean }) {
	const [busy, setBusy] = useState<string | null>(null);
	const [note, setNote] = useState<{ text: string; error?: boolean } | null>(null);
	const [autoOverride, setAutoOverride] = useState<boolean | null>(null); // shown until the server confirms

	if (!spray) {
		return (
			<Card>
				<Text style={type.small}>Waiting for the server…</Text>
			</Card>
		);
	}
	const pump = spray.pump;
	const auto = autoOverride ?? spray.auto;
	const pumpLabel = !spray.available
		? "No Pi key"
		: !pump
			? "Pi unknown"
			: pump.on
				? `Spraying · ${pump.left}s`
				: pump.mode === "simulated"
					? "Off (simulated)"
					: "Off";

	const run = async (name: string, fn: () => Promise<SprayStatus & { spray?: { seconds: number } }>) => {
		setBusy(name);
		setNote(null);
		try {
			const r = await fn();
			setNote({ text: r.spray ? `Pump ran ${r.spray.seconds}s${r.pump?.mode === "simulated" ? " (simulated on the Pi)" : ""}.` : "Done." });
		} catch (e: any) {
			setNote({ text: e.message, error: true });
		} finally {
			setBusy(null);
		}
	};
	const setAuto = async (on: boolean) => {
		setAutoOverride(on);
		try {
			await api.setAutoSpray(on);
		} catch (e: any) {
			setNote({ text: e.message, error: true });
		} finally {
			setAutoOverride(null);
		}
	};
	const l = spray.last;

	return (
		<Card>
			<View style={styles.between}>
				<View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
					<Ionicons name="water" size={18} color={colors.spray} />
					<Text style={type.subtitle}>Pump</Text>
				</View>
				<Badge label={pumpLabel} tone={pump?.on ? "info" : spray.available && pump ? "neutral" : "warning"} dot={pump?.on} />
			</View>

			{operator ? (
				<ToggleRow
					title="Spray automatically"
					description={`During a scan, Black Sigatoka at ${spray.min_severity} or worse runs the pump ${spray.seconds}s while the drone keeps flying.`}
					value={auto}
					onChange={setAuto}
					last
				/>
			) : (
				<Text style={[type.body, { marginTop: 8 }]}>
					{spray.auto ? `Automatic spraying is on (${spray.min_severity} or worse)` : "Automatic spraying is off"}
				</Text>
			)}

			<View style={[styles.reason, spray.ready && { backgroundColor: colors.primarySoft }]}>
				<Ionicons name={spray.ready ? "checkmark-circle" : "information-circle-outline"} size={15} color={spray.ready ? colors.primary : colors.textMuted} />
				<Text style={[type.small, { flex: 1, color: spray.ready ? colors.primary : colors.textMuted }]}>{spray.reason}</Text>
			</View>

			{l ? (
				<Text style={[type.small, { marginTop: 6 }]}>
					Last: {l.ok ? "sprayed" : "refused"} {l.seconds}s at {new Date(l.t * 1000).toLocaleTimeString()} · {l.reason}
					{l.severity ? ` · ${l.severity}` : ""}
					{!l.ok && l.error ? ` · ${l.error}` : ""}
				</Text>
			) : null}

			{operator ? (
				<View style={styles.actions}>
					<Button
						title="Spray"
						icon="water-outline"
						size="sm"
						variant="secondary"
						style={{ flex: 1 }}
						loading={busy === "now"}
						disabled={!!busy}
						onPress={() => run("now", () => api.sprayNow())}
					/>
					<Button
						title="Test"
						icon="flask-outline"
						size="sm"
						variant="outline"
						style={{ flex: 1 }}
						loading={busy === "test"}
						disabled={!!busy}
						onPress={() => run("test", () => api.sprayNow(true))}
					/>
					<Button
						title="Stop"
						icon="stop-circle-outline"
						size="sm"
						variant="danger"
						style={{ flex: 1 }}
						loading={busy === "stop"}
						disabled={busy === "stop"}
						onPress={() => run("stop", api.stopSpray)}
					/>
				</View>
			) : null}
			{note ? <Text style={[type.small, { marginTop: 8, color: note.error ? colors.danger : colors.textMuted }]}>{note.text}</Text> : null}
		</Card>
	);
}

const styles = StyleSheet.create({
	between: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 },
	reason: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 8, padding: 8, borderRadius: radius.sm, backgroundColor: colors.surfaceAlt },
	actions: { flexDirection: "row", gap: 8, marginTop: 10 },
});
