// Sanity-check every crop calendar: npx tsx scripts/check-crops.ts
// Exits with code 1 if any problem is found.
import { listCrops } from "../lib/crops";

const ZONES = ["north", "middle_belt", "south"] as const;
const MD = /^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const problems: string[] = [];

for (const cal of listCrops()) {
  const id = cal.crop;
  const fail = (msg: string) => problems.push(`${id}: ${msg}`);

  if (cal.status === "reviewed" && !cal.reviewedBy) fail("status is reviewed but reviewedBy is empty");
  if (cal.status === "draft" && cal.reviewedBy) fail("status is draft but reviewedBy is set");

  // Stages must start at day 0, have no gaps or overlaps, and end after the latest harvest.
  const stages = cal.stages;
  if (stages.length === 0) fail("no stages");
  if (stages[0]?.startDay !== 0) fail("first stage does not start at day 0");
  stages.forEach((s, i) => {
    if (s.endDay < s.startDay) fail(`stage ${s.id} ends before it starts`);
    const prev = stages[i - 1];
    if (prev && s.startDay !== prev.endDay + 1) {
      fail(`gap or overlap between stage ${prev.id} (ends ${prev.endDay}) and ${s.id} (starts ${s.startDay})`);
    }
    if (s.actions.length === 0) fail(`stage ${s.id} has no actions`);
  });
  const lastEnd = stages[stages.length - 1]?.endDay ?? 0;

  for (const zone of ZONES) {
    const z = cal.zones[zone];
    if (!z) {
      fail(`missing zone ${zone}`);
      continue;
    }
    if (z.daysToHarvest.min > z.daysToHarvest.max) fail(`${zone}: harvest min is greater than max`);
    if (z.daysToHarvest.max > lastEnd) fail(`${zone}: latest harvest (${z.daysToHarvest.max}) is after the last stage ends (${lastEnd})`);
    for (const w of z.sowingWindows) {
      if (!MD.test(w.start) || !MD.test(w.end)) fail(`${zone}: bad date in window "${w.label}"`);
    }
  }
}

console.log(`Checked ${listCrops().length} crops: ${listCrops().map((c) => c.crop).join(", ")}`);
if (problems.length > 0) {
  console.error(`\n${problems.length} problem(s):`);
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}
console.log("No problems found.");
