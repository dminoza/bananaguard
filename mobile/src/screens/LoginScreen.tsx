import React, { useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useServer } from "../context/ServerContext";
import { Button, Field } from "../ui";
import { colors, radius, shadow, space, type } from "../theme";

// Sign-in: the server address (it can change between the farm hotspot and home Wi-Fi), username and password.
export default function LoginScreen() {
	const { url, signIn, authNote } = useServer();
	const [address, setAddress] = useState(url);
	const [username, setUsername] = useState("");
	const [password, setPassword] = useState("");
	const [show, setShow] = useState(false);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [editServer, setEditServer] = useState(false);

	const submit = async () => {
		if (!username.trim() || !password) {
			setError("Enter your username and password.");
			return;
		}
		setBusy(true);
		setError(null);
		try {
			await signIn(address, username, password);
		} catch (e: any) {
			setError(e.message);
			setPassword("");
		} finally {
			setBusy(false);
		}
	};

	return (
		<LinearGradient colors={[colors.primary, colors.primaryDark]} style={{ flex: 1 }}>
			<SafeAreaView style={{ flex: 1 }}>
				<KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1 }}>
					<ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
						<View style={styles.brand}>
							<View style={styles.logo}>
								<Ionicons name="leaf" size={30} color={colors.onAccent} />
							</View>
							<Text style={styles.name}>BananaGuard</Text>
							<Text style={styles.tag}>Black Sigatoka drone scanner</Text>
						</View>

						<View style={styles.card}>
							<Text style={[type.title, { marginBottom: space.lg }]}>Sign in</Text>

							{authNote && !error ? (
								<View style={[styles.note, { backgroundColor: colors.warningSoft }]}>
									<Ionicons name="information-circle" size={16} color={colors.warning} />
									<Text style={[type.small, { color: colors.text, flex: 1 }]}>{authNote}</Text>
								</View>
							) : null}

							<Field
								label="Username"
								icon="person-outline"
								value={username}
								onChangeText={setUsername}
								autoCapitalize="none"
								autoCorrect={false}
								autoComplete="username"
								textContentType="username"
							/>
							<Field
								label="Password"
								icon="lock-closed-outline"
								value={password}
								onChangeText={setPassword}
								secureTextEntry={!show}
								autoCapitalize="none"
								autoCorrect={false}
								autoComplete="password"
								textContentType="password"
								returnKeyType="go"
								onSubmitEditing={submit}
								right={
									<Pressable onPress={() => setShow((s) => !s)} hitSlop={8} accessibilityLabel={show ? "Hide password" : "Show password"}>
										<Ionicons name={show ? "eye-off-outline" : "eye-outline"} size={18} color={colors.textSubtle} />
									</Pressable>
								}
							/>

							{editServer ? (
								<Field
									label="Server address"
									icon="server-outline"
									value={address}
									onChangeText={setAddress}
									autoCapitalize="none"
									autoCorrect={false}
									keyboardType="url"
									placeholder="http://192.168.1.2:8001"
									hint="The laptop running the BananaGuard server, on the same Wi-Fi or the Pi's hotspot."
								/>
							) : (
								<Pressable onPress={() => setEditServer(true)} style={styles.server} accessibilityLabel="Change the server address">
									<Ionicons name="server-outline" size={14} color={colors.textMuted} />
									<Text style={[type.small, { flex: 1 }]} numberOfLines={1}>
										Server: {address}
									</Text>
									<Text style={[type.small, { color: colors.primaryLight, fontWeight: "700" }]}>Change</Text>
								</Pressable>
							)}

							{error ? (
								<View style={[styles.note, { backgroundColor: colors.dangerSoft }]}>
									<Ionicons name="alert-circle" size={16} color={colors.danger} />
									<Text style={[type.small, { color: colors.text, flex: 1 }]}>{error}</Text>
								</View>
							) : null}

							<Button title="Sign in" icon="log-in-outline" variant="banana" onPress={submit} loading={busy} />
							<Text style={[type.small, { marginTop: space.md, textAlign: "center" }]}>Ask the BananaGuard admin for an account.</Text>
						</View>
					</ScrollView>
				</KeyboardAvoidingView>
			</SafeAreaView>
		</LinearGradient>
	);
}

const styles = StyleSheet.create({
	scroll: {
		flexGrow: 1,
		justifyContent: "center",
		padding: space.lg,
		maxWidth: 440,
		width: "100%",
		alignSelf: "center",
	},
	brand: { alignItems: "center", marginBottom: space.xl },
	logo: {
		width: 64,
		height: 64,
		borderRadius: 20,
		backgroundColor: colors.accent,
		alignItems: "center",
		justifyContent: "center",
		marginBottom: space.md,
	},
	name: { fontSize: 26, fontWeight: "800", color: "#fff", letterSpacing: -0.3 },
	tag: { color: colors.textOnDarkMuted, fontSize: 13, marginTop: 2 },
	card: {
		backgroundColor: colors.surface,
		borderRadius: radius.lg,
		padding: space.xl,
		...shadow.floating,
	},
	note: {
		flexDirection: "row",
		alignItems: "center",
		gap: 8,
		borderRadius: radius.sm,
		padding: 10,
		marginBottom: space.lg,
	},
	server: {
		flexDirection: "row",
		alignItems: "center",
		gap: 6,
		paddingVertical: 8,
		marginBottom: space.md,
	},
});
