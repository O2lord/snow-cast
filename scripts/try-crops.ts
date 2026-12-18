// Check crop calendar lookups: npx tsx scripts/try-crops.ts
import { getCropsInSeason, getCurrentStage, getHarvestWindow } from "../lib/crops";
import { getZone } from "../lib/zones";

const today = new Date().toISOString().slice(0, 10);

const places = [
  { name: "Kano", lat: 12.0, lon: 8.52 },
  { name: "Abuja", lat: 9.07, lon: 7.4 },
  { name: "Lagos", lat: 6.52, lon: 3.38 },
];

for (const p of places) {
  const zone = getZone(p.lat, p.lon);
  console.log(`\n${p.name} (${zone}) on ${today}`);
  console.log("  in season:", JSON.stringify(getCropsInSeason(zone, today)));
}

// Season lookups across the year for Kano, including windows that wrap the new year.
console.log("\nKano across the year:");
for (const t of ["2026-01-15", "2026-02-10", "2026-03-20", "2026-06-20", "2026-10-20", "2026-12-20"]) {
  const list = getCropsInSeason("north", t).map(
    (c) => `${c.displayName}${c.requiresIrrigation ? " (irrigated)" : ""}`,
  );
  console.log(`  ${t}: ${list.join(", ") || "none"}`);
}

// Sample planting: maize planted in Abuja on 2026-05-20.
const zone = getZone(9.07, 7.4);
console.log("\nMaize planted 2026-05-20 in Abuja:");
console.log("  harvest window:", getHarvestWindow("maize", zone, "2026-05-20"));
for (const t of ["2026-05-25", "2026-06-20", "2026-07-25", "2026-09-10"]) {
  const s = getCurrentStage("maize", "2026-05-20", t);
  console.log(`  ${t}: day ${s?.daysAfterPlanting}, stage=${s?.stage?.name ?? "none"}, next in ${s?.daysToNextStage ?? "-"} days`);
}
