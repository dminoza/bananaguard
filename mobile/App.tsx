// BananaGuard mobile: live Black Sigatoka detection from the drone, waypoint missions on a map, and scan history.
// Talks to bananaguard_server on the laptop (the same server as the BananaGuard web app).
import React from "react";
import { useWindowDimensions, View } from "react-native";
import { StatusBar } from "expo-status-bar";
import { DefaultTheme, NavigationContainer } from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import { createBottomTabNavigator } from "@react-navigation/bottom-tabs";
import { SafeAreaProvider, useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";

import { ServerProvider, useServer } from "./src/context/ServerContext";
import { colors, shadow } from "./src/theme";
import LiveScreen from "./src/screens/LiveScreen";
import MapScreen from "./src/screens/MapScreen";
import ScansScreen from "./src/screens/ScansScreen";
import ScanDetailScreen from "./src/screens/ScanDetailScreen";
import SettingsScreen from "./src/screens/SettingsScreen";
import LoginScreen from "./src/screens/LoginScreen";
import UsersScreen from "./src/screens/UsersScreen";

const Stack = createNativeStackNavigator();
const Tab = createBottomTabNavigator();

type IconPair = [keyof typeof Ionicons.glyphMap, keyof typeof Ionicons.glyphMap];
const ICONS: Record<string, IconPair> = {
	Live: ["videocam", "videocam-outline"],
	Map: ["map", "map-outline"],
	Scans: ["leaf", "leaf-outline"],
	Settings: ["settings", "settings-outline"],
};

// Floating, rounded leaf-green tab bar; the active tab gets a banana-yellow pill.
function Tabs() {
	const insets = useSafeAreaInsets();
	const { width } = useWindowDimensions();
	const side = Math.max(16, (width - 380) / 2);
	return (
		<Tab.Navigator
			id="Tabs"
			screenOptions={({ route }) => ({
				headerShown: false,
				tabBarActiveTintColor: "#FFFFFF",
				tabBarInactiveTintColor: colors.textOnDarkMuted,
				tabBarHideOnKeyboard: true,
				tabBarStyle: {
					position: "absolute",
					left: 0,
					right: 0,
					marginHorizontal: side,
					bottom: Math.max(insets.bottom, 12),
					height: 64,
					backgroundColor: colors.primaryDark,
					borderRadius: 32,
					borderTopWidth: 0,
					paddingTop: 6,
					paddingBottom: 8,
					paddingHorizontal: 6,
					...shadow.floating,
				},
				tabBarLabelStyle: { fontSize: 10, lineHeight: 14, fontWeight: "700", marginTop: 2 },
				tabBarAllowFontScaling: false,
				tabBarIcon: ({ focused }) => {
					const [filled, outline] = ICONS[route.name] ?? ["ellipse", "ellipse-outline"];
					return (
						<View
							style={{
								width: 40,
								height: 26,
								borderRadius: 13,
								alignItems: "center",
								justifyContent: "center",
								backgroundColor: focused ? colors.accent : "transparent",
							}}
						>
							<Ionicons name={focused ? filled : outline} size={18} color={focused ? colors.onAccent : colors.textOnDarkMuted} />
						</View>
					);
				},
			})}
		>
			<Tab.Screen name="Live" component={LiveScreen} />
			<Tab.Screen name="Map" component={MapScreen} />
			<Tab.Screen name="Scans" component={ScansScreen} />
			<Tab.Screen name="Settings" component={SettingsScreen} />
		</Tab.Navigator>
	);
}

const navTheme = {
	...DefaultTheme,
	colors: { ...DefaultTheme.colors, background: colors.bg, primary: colors.primary, card: colors.surface, text: colors.text },
};

// Signed out: only the sign-in screen. Signed in: the tabs.
function Root() {
	const { ready, user } = useServer();
	if (!ready) return <View style={{ flex: 1, backgroundColor: colors.primary }} />;
	if (!user)
		return (
			<>
				<StatusBar style="light" />
				<LoginScreen />
			</>
		);
	return (
		<NavigationContainer theme={navTheme}>
			<StatusBar style="dark" />
			<Stack.Navigator id="Root" screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg }, animation: "slide_from_right" }}>
				<Stack.Screen name="Main" component={Tabs} />
				<Stack.Screen name="ScanDetail" component={ScanDetailScreen} />
				<Stack.Screen name="Users" component={UsersScreen} />
			</Stack.Navigator>
		</NavigationContainer>
	);
}

export default function App() {
	return (
		<SafeAreaProvider>
			<ServerProvider>
				<Root />
			</ServerProvider>
		</SafeAreaProvider>
	);
}
