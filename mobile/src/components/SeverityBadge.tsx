import React from "react";
import { StyleSheet, Text, View } from "react-native";
import { severityColor, severityText } from "../theme";

export default function SeverityBadge({ severity, label, big }: { severity?: string | null; label?: string; big?: boolean }) {
	return (
		<View style={[styles.badge, { backgroundColor: severityColor(severity) }, big && styles.big]}>
			<Text style={[styles.text, { color: severityText(severity) }, big && { fontSize: 15 }]}>{label ?? severity ?? "–"}</Text>
		</View>
	);
}

const styles = StyleSheet.create({
	badge: { alignSelf: "flex-start", borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3 },
	big: { paddingHorizontal: 14, paddingVertical: 6 },
	text: { fontSize: 12, fontWeight: "800" },
});
