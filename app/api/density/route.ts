import { connection } from "next/server";
import { bandFor, countByLga, type Band } from "@/lib/density";

/**
 * GET /api/density: how many people farm in each LGA, as a band ("5-9", "10-49", "50+"), for the public map.
 * LGAs with fewer than 5 people are left out entirely, so they look the same as LGAs with none.
 */
export async function GET() {
  await connection();
  try {
    const lgas: Record<string, Band> = {};
    for (const c of await countByLga()) {
      const band = bandFor(c.people);
      if (band) lgas[c.lga.id] = band;
    }
    return Response.json({ lgas }, { headers: { "Cache-Control": "public, max-age=900, s-maxage=900" } });
  } catch (e) {
    console.error("[density] failed:", e instanceof Error ? e.message : "unknown error");
    return Response.json({ error: "Farmer density is not available." }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
