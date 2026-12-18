// Quick check for the Days 1-3 "done when": run with
//   npx tsx scripts/try-weather.ts
import { getForecast } from "../lib/weather";
import { getZone } from "../lib/zones";

const places = [
  { name: "Kano", lat: 12.0, lon: 8.52 },
  { name: "Abuja", lat: 9.07, lon: 7.4 },
  { name: "Lagos", lat: 6.52, lon: 3.38 },
];

async function main() {
  for (const p of places) {
    const f = await getForecast(p.lat, p.lon);
    console.log(`\n${p.name} (${getZone(p.lat, p.lon)}) tz=${f.timezone}`);
    for (const d of f.days) {
      console.log(
        `  ${d.date}  ${d.tempMinC}-${d.tempMaxC}C  rain ${d.rainMm}mm (${d.rainProbabilityPct}%)`,
      );
    }
    console.log("  flags:", JSON.stringify(f.flags));
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
