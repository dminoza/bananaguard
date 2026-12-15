import React from "react";
import { ActivityIndicator, Image, Pressable, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { LiveFeed } from "../context/ServerContext";
import { colors, radius, severityColor, severityText } from "../theme";

type Props = {
	feed: LiveFeed;
	serverUrl: string;
	compact?: boolean; // small view for the map screen
	onPress?: () => void;
};

// The drone camera with the lesion overlay drawn by the server, a LIVE tag and the current severity.
export default function LiveVideo({ feed, serverUrl, compact, onPress }: Props) {
	const { connected, frameUri, message } = feed;
	const status = message?.status;
	const live = connected && !!status?.video_live;
	const r = message?.result;
	const ratio = message?.width && message?.height ? message.width / message.height : 4 / 3;

	let offline: { icon: keyof typeof Ionicons.glyphMap; title: string; detail: string } | null = null;
	if (!connected) offline = { icon: "cloud-offline-outline", title: "BananaGuard server unreachable", detail: `Check Settings · ${serverUrl}` };
	else if (!live) offline = { icon: "videocam-off-outline", title: "Drone camera off", detail: status?.video_error || "Waiting for video from the Pi…" };

	const body = (
		<View style={[styles.video, { aspectRatio: ratio }, compact && styles.compact]}>
			{frameUri && live ? (
				<Image source={{ uri: frameUri }} style={StyleSheet.absoluteFill} resizeMode="contain" fadeDuration={0} />
			) : (
				<View style={styles.placeholder}>
					{offline ? <Ionicons name={offline.icon} size={compact ? 20 : 32} color={colors.accentSoft} /> : <ActivityIndicator color={colors.accentSoft} />}
					<Text style={[styles.placeholderTitle, compact && { fontSize: 10 }]}>{compact ? (connected ? "No video" : "Offline") : offline?.title || "Connecting…"}</Text>
					{offline && !compact ? <Text style={styles.placeholderText}>{offline.detail}</Text> : null}
				</View>
			)}

			{live ? (
				<View style={styles.liveTag}>
					<View style={styles.liveDot} />
					<Text style={styles.liveText}>LIVE</Text>
				</View>
			) : null}

			{live && r ? (
				<View style={styles.bottom}>
					{r.severity ? (
						<View style={[styles.sev, { backgroundColor: severityColor(r.severity) }]}>
							<Text style={[styles.sevText, { color: severityText(r.severity) }]}>{r.severity}</Text>
						</View>
					) : null}
					<Text style={[styles.bottomText, compact && { fontSize: 10 }]} numberOfLines={1}>
						{[r.leaf_class, r.segmented ? `${r.lesion_pct.toFixed(r.lesion_pct < 10 ? 1 : 0)}% lesions` : null].filter(Boolean).join(" · ") ||
							(!status?.cls_loaded && !status?.seg_loaded ? "Models not loaded" : "")}
					</Text>
					{compact && onPress ? <Ionicons name="expand-outline" size={12} color="#fff" style={{ marginLeft: "auto" }} /> : null}
				</View>
			) : null}
		</View>
	);

	return onPress ? (
		<Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel="Open the live camera">
			{body}
		</Pressable>
	) : (
		body
	);
}

const styles = StyleSheet.create({
	video: { width: "100%", borderRadius: radius.md, overflow: "hidden", backgroundColor: "#111" },
	compact: { borderRadius: radius.sm, borderWidth: 2, borderColor: "#fff" },
	placeholder: { flex: 1, alignItems: "center", justifyContent: "center", padding: 16, gap: 6 },
	placeholderTitle: { color: "#fff", fontSize: 14, fontWeight: "bold", textAlign: "center" },
	placeholderText: { color: colors.accentSoft, fontSize: 12, textAlign: "center" },
	liveTag: {
		position: "absolute",
		top: 8,
		left: 8,
		flexDirection: "row",
		alignItems: "center",
		gap: 4,
		backgroundColor: colors.danger,
		borderRadius: 4,
		paddingHorizontal: 6,
		paddingVertical: 2,
	},
	liveDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: "#fff" },
	liveText: { color: "#fff", fontSize: 10, fontWeight: "800", letterSpacing: 0.5 },
	bottom: {
		position: "absolute",
		left: 0,
		right: 0,
		bottom: 0,
		flexDirection: "row",
		alignItems: "center",
		gap: 8,
		paddingHorizontal: 10,
		paddingVertical: 7,
		backgroundColor: "rgba(0,0,0,0.55)",
	},
	sev: { borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 },
	sevText: { fontSize: 11, fontWeight: "800" },
	bottomText: { color: "#fff", fontSize: 12, fontWeight: "600", flexShrink: 1 },
});
