import { useCallback, useEffect, useState } from "react";
import { api, MissionState } from "../services/api";

// Polls the backend for the drone's waypoint mission, pre-start checks and messages.
export function useMission(intervalMs = 2000) {
	const [state, setState] = useState<MissionState | null>(null);
	const [error, setError] = useState<string | null>(null);

	const refresh = useCallback(async () => {
		try {
			setState(await api.missionState());
			setError(null);
		} catch (e: any) {
			setError(e?.message || "Can't reach the BananaGuard server");
		}
	}, []);

	useEffect(() => {
		refresh();
		const id = setInterval(refresh, intervalMs);
		return () => clearInterval(id);
	}, [refresh, intervalMs]);

	return { state, setState, error, refresh };
}
