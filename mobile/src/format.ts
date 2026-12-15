export const fmtPct = (p: number | null | undefined) => (p == null ? "–" : `${p.toFixed(p < 10 ? 1 : 0)}%`);
export const fmtDateTime = (t: number) =>
	new Date(t * 1000).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
export const fmtClock = (t: number) => new Date(t * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
export const fmtLatLon = (lat: number | null, lon: number | null, digits = 5) =>
	lat == null || lon == null ? "no GPS" : `${lat.toFixed(digits)}, ${lon.toFixed(digits)}`;
