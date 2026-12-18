// Weather core: fetch a 7-day forecast from Open-Meteo and derive farming flags.
// Plain TypeScript, no framework imports, so MCP, the Discord bot and the site can all use it.
// Open-Meteo needs no key. Check its terms before any commercial or high-volume rollout.

export type DailyForecast = {
  date: string; // YYYY-MM-DD in the location's timezone
  tempMaxC: number;
  tempMinC: number;
  rainMm: number;
  rainProbabilityPct: number;
};

export type WeatherFlags = {
  heavyRainDays: string[];
  heatStressDays: string[];
  drySpell: { startDate: string; days: number } | null;
};

export type Forecast = {
  lat: number;
  lon: number;
  timezone: string;
  fetchedAt: string;
  days: DailyForecast[];
  flags: WeatherFlags;
};

// Thresholds are first-pass values. Review with an agronomist before real use.
export const THRESHOLDS = {
  heavyRainMm: 25, // daily rain at or above this counts as heavy
  heatStressC: 35, // daily max temp at or above this counts as heat stress
  dryDayMm: 1, // a day under this much rain counts as dry
  drySpellDays: 5, // consecutive dry days needed to flag a dry spell
} as const;

const OPEN_METEO_URL = "https://api.open-meteo.com/v1/forecast";

type OpenMeteoResponse = {
  timezone?: string;
  daily?: {
    time: string[];
    temperature_2m_max: (number | null)[];
    temperature_2m_min: (number | null)[];
    precipitation_sum: (number | null)[];
    precipitation_probability_max: (number | null)[];
  };
};

// Longest run of consecutive dry days (rain under THRESHOLDS.dryDayMm), whatever its length. The first one wins a tie.
// deriveFlags turns it into a flag only from THRESHOLDS.drySpellDays; lib/hazards/ grades the shorter runs too.
export function longestDryRun(days: DailyForecast[]): { startDate: string; days: number } | null {
  let best: { startDate: string; days: number } | null = null;
  let runStart = -1;
  for (let i = 0; i <= days.length; i++) {
    const dry = i < days.length && days[i].rainMm < THRESHOLDS.dryDayMm;
    if (dry && runStart === -1) runStart = i;
    if (!dry && runStart !== -1) {
      const length = i - runStart;
      if (!best || length > best.days) {
        best = { startDate: days[runStart].date, days: length };
      }
      runStart = -1;
    }
  }
  return best;
}

export function deriveFlags(days: DailyForecast[]): WeatherFlags {
  const heavyRainDays = days
    .filter((d) => d.rainMm >= THRESHOLDS.heavyRainMm)
    .map((d) => d.date);

  const heatStressDays = days
    .filter((d) => d.tempMaxC >= THRESHOLDS.heatStressC)
    .map((d) => d.date);

  const best = longestDryRun(days);
  const drySpell = best && best.days >= THRESHOLDS.drySpellDays ? best : null;

  return { heavyRainDays, heatStressDays, drySpell };
}

export type TodayWeather = {
  tempMaxC: number;
  tempMinC: number;
  rainMm: number;
  rainProbabilityPct: number;
};

// Today's weather for many points in one Open-Meteo request (used by the home page map). Each point is read in its
// own timezone, so "today" is that place's today. A point Open-Meteo cannot answer for comes back as null.
export async function getTodayForPoints(
  points: { lat: number; lon: number }[],
  revalidateSeconds = 3600,
): Promise<(TodayWeather | null)[]> {
  if (points.length === 0) return [];

  const params = new URLSearchParams({
    latitude: points.map((p) => p.lat.toFixed(2)).join(","),
    longitude: points.map((p) => p.lon.toFixed(2)).join(","),
    daily: [
      "temperature_2m_max",
      "temperature_2m_min",
      "precipitation_sum",
      "precipitation_probability_max",
    ].join(","),
    forecast_days: "1",
    timezone: "auto",
  });

  const res = await fetch(`${OPEN_METEO_URL}?${params}`, {
    signal: AbortSignal.timeout(10_000),
    next: { revalidate: revalidateSeconds },
  });
  if (!res.ok) {
    throw new Error(`Open-Meteo request failed: ${res.status} ${res.statusText}`);
  }

  // One point comes back as an object, several as an array.
  const raw = (await res.json()) as OpenMeteoResponse | OpenMeteoResponse[];
  const list = Array.isArray(raw) ? raw : [raw];

  return points.map((_, i) => {
    const d = list[i]?.daily;
    const tempMaxC = d?.temperature_2m_max?.[0];
    const tempMinC = d?.temperature_2m_min?.[0];
    if (typeof tempMaxC !== "number" || typeof tempMinC !== "number") return null;
    return {
      tempMaxC,
      tempMinC,
      rainMm: d?.precipitation_sum?.[0] ?? 0,
      rainProbabilityPct: d?.precipitation_probability_max?.[0] ?? 0,
    };
  });
}

// The 7-day forecast for many points in one Open-Meteo request (used by the hazard job, which covers every LGA centre).
// Coordinates are rounded to 2 decimals (about 1 km), plenty for an LGA centre. Never served from a cache, because the job
// exists to get fresh numbers. A point Open-Meteo cannot answer for comes back as null. If the answer does not hold one
// entry per point, it throws rather than guess which entry belongs to which point.
export async function getDailyForPoints(points: { lat: number; lon: number }[]): Promise<(DailyForecast[] | null)[]> {
  if (points.length === 0) return [];

  const params = new URLSearchParams({
    latitude: points.map((p) => p.lat.toFixed(2)).join(","),
    longitude: points.map((p) => p.lon.toFixed(2)).join(","),
    daily: [
      "temperature_2m_max",
      "temperature_2m_min",
      "precipitation_sum",
      "precipitation_probability_max",
    ].join(","),
    forecast_days: "7",
    timezone: "auto",
  });

  const res = await fetch(`${OPEN_METEO_URL}?${params}`, {
    signal: AbortSignal.timeout(20_000),
    cache: "no-store",
  });
  if (!res.ok) {
    throw new Error(`Open-Meteo request failed: ${res.status} ${res.statusText}`);
  }

  // One point comes back as an object, several as an array.
  const raw = (await res.json()) as OpenMeteoResponse | OpenMeteoResponse[];
  const list = Array.isArray(raw) ? raw : [raw];
  if (list.length !== points.length) {
    throw new Error(`Open-Meteo returned ${list.length} places for ${points.length} points.`);
  }

  return list.map((entry) => {
    const d = entry?.daily;
    if (!d || !Array.isArray(d.time) || d.time.length === 0) return null;
    return d.time.map((date, i) => ({
      date,
      tempMaxC: d.temperature_2m_max?.[i] ?? NaN,
      tempMinC: d.temperature_2m_min?.[i] ?? NaN,
      rainMm: d.precipitation_sum?.[i] ?? 0,
      rainProbabilityPct: d.precipitation_probability_max?.[i] ?? 0,
    }));
  });
}

export async function getForecast(lat: number, lon: number): Promise<Forecast> {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    throw new Error("Latitude and longitude must be numbers.");
  }

  const params = new URLSearchParams({
    latitude: String(lat),
    longitude: String(lon),
    daily: [
      "temperature_2m_max",
      "temperature_2m_min",
      "precipitation_sum",
      "precipitation_probability_max",
    ].join(","),
    forecast_days: "7",
    timezone: "auto",
  });

  const res = await fetch(`${OPEN_METEO_URL}?${params}`, {
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    throw new Error(`Open-Meteo request failed: ${res.status} ${res.statusText}`);
  }

  const data = (await res.json()) as OpenMeteoResponse;
  const d = data.daily;
  if (!d || !Array.isArray(d.time)) {
    throw new Error("Open-Meteo returned an unexpected response shape.");
  }

  const days: DailyForecast[] = d.time.map((date, i) => ({
    date,
    tempMaxC: d.temperature_2m_max[i] ?? NaN,
    tempMinC: d.temperature_2m_min[i] ?? NaN,
    rainMm: d.precipitation_sum[i] ?? 0,
    rainProbabilityPct: d.precipitation_probability_max[i] ?? 0,
  }));

  return {
    lat,
    lon,
    timezone: data.timezone ?? "UTC",
    fetchedAt: new Date().toISOString(),
    days,
    flags: deriveFlags(days),
  };
}
