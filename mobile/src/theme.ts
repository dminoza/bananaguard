// BananaGuard design tokens: the same palette as the BananaGuard web app (leaf green + banana yellow).
import { Platform, ViewStyle } from "react-native";

export const colors = {
	// brand
	primary: "#2F6B3A", // banana-leaf green (web --leaf)
	primaryDark: "#1E4A27",
	primaryLight: "#3F8A4B", // web --leaf-2
	primarySoft: "#E5EFE1",
	accent: "#F4C430", // banana yellow (web --banana)
	accentSoft: "#FFF3C4", // web --banana-2, lighter
	onAccent: "#22281F", // text on banana yellow

	// surfaces
	bg: "#F6F4EA", // web --bg
	surface: "#FFFFFF",
	surfaceAlt: "#FAF8F0",
	border: "#E3E0D2", // web --line
	borderStrong: "#D2CEBB",

	// text
	text: "#22281F", // web --ink
	textMuted: "#6C7365", // web --muted
	textSubtle: "#9AA092",
	textOnDark: "#FFFFFF",
	textOnDarkMuted: "#C9D8C2",

	// status
	success: "#3F8A4B",
	successSoft: "#E3F1E3",
	warning: "#B8741A",
	warningSoft: "#FCEFD6",
	danger: "#C0392B",
	dangerSoft: "#FBE4E0",
	info: "#2D7B74",
	spray: "#1E78C8", // sprayer / sprayed spots (web uses the same blue)
	infoSoft: "#DFF0EE",
};

// Black Sigatoka severity bands, same colours as the web app
export const SEVERITIES = ["None", "Low", "Moderate", "High", "Severe"] as const;
export const severityColors: Record<string, string> = {
	None: "#3F8A4B",
	Low: "#D9B21F",
	Moderate: "#E8892C",
	High: "#D9532C",
	Severe: "#9E1F2A",
};
export const severityColor = (s?: string | null) => (s && severityColors[s]) || "#9AA092";
// Low (yellow) needs dark text; the rest take white
export const severityText = (s?: string | null) => (s === "Low" ? colors.text : "#FFFFFF");

export type Tone = "success" | "warning" | "danger" | "info" | "neutral" | "accent" | "primary";

export const tones: Record<Tone, { fg: string; bg: string }> = {
	success: { fg: colors.success, bg: colors.successSoft },
	warning: { fg: colors.warning, bg: colors.warningSoft },
	danger: { fg: colors.danger, bg: colors.dangerSoft },
	info: { fg: colors.info, bg: colors.infoSoft },
	neutral: { fg: colors.textMuted, bg: colors.surfaceAlt },
	accent: { fg: "#8A6500", bg: colors.accentSoft }, // dark banana text on pale yellow (readable)
	primary: { fg: colors.primary, bg: colors.primarySoft },
};

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 20, xxl: 28 };

export const radius = { sm: 10, md: 14, lg: 20, xl: 28, pill: 999 };

export const type = {
	display: { fontSize: 28, fontWeight: "800" as const, letterSpacing: -0.5, color: colors.text },
	title: { fontSize: 18, fontWeight: "700" as const, color: colors.text },
	subtitle: { fontSize: 15, fontWeight: "700" as const, color: colors.text },
	body: { fontSize: 14, color: colors.text, lineHeight: 20 },
	small: { fontSize: 12, color: colors.textMuted, lineHeight: 17 },
	label: { fontSize: 12, fontWeight: "600" as const, color: colors.textMuted },
	overline: { fontSize: 11, fontWeight: "700" as const, letterSpacing: 0.8, color: colors.textMuted, textTransform: "uppercase" as const },
	stat: { fontSize: 26, fontWeight: "800" as const, letterSpacing: -0.5, color: colors.text },
};

export const shadow = {
	card: Platform.select<ViewStyle>({
		web: { boxShadow: "0 1px 2px rgba(34,40,31,0.05), 0 4px 16px rgba(34,40,31,0.05)" } as ViewStyle,
		default: {
			shadowColor: "#22281F",
			shadowOpacity: 0.06,
			shadowRadius: 12,
			shadowOffset: { width: 0, height: 4 },
			elevation: 2,
		},
	}),
	floating: Platform.select<ViewStyle>({
		web: { boxShadow: "0 10px 30px rgba(34,40,31,0.25)" } as ViewStyle,
		default: {
			shadowColor: "#000",
			shadowOpacity: 0.22,
			shadowRadius: 18,
			shadowOffset: { width: 0, height: 8 },
			elevation: 12,
		},
	}),
};

// Room left under scrolling content so the floating tab bar never covers it.
export const TAB_BAR_SPACE = 120;
