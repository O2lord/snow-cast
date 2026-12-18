import { connection } from "next/server";
import { getCurrentUser, rejectCrossOrigin, unauthorizedResponse } from "@/lib/auth/current-user";
import { runFarmerTool } from "@/lib/farmer-api";
import { mcpDepsFromEnv } from "@/lib/mcp-http";

const NO_STORE = { "Cache-Control": "no-store" };

type Context = { params: Promise<{ tool: string }> };

/**
 * Runs one Sowcast tool (get_forecast, register_planting, update_farm, delete_farm, and so on) for the signed-in
 * person, with the JSON body as its input. This is what the dashboard calls. It is the same code the Discord bot and
 * the Claude connector use, so the rules (limits, confirm before delete, only your own farms) are the same everywhere.
 */
export async function POST(request: Request, { params }: Context) {
  await connection();
  const crossOrigin = rejectCrossOrigin(request);
  if (crossOrigin) return crossOrigin;

  const user = await getCurrentUser();
  if (!user) return unauthorizedResponse();

  let input: unknown = {};
  try {
    const text = await request.text();
    if (text.trim() !== "") input = JSON.parse(text);
  } catch {
    return Response.json({ error: "The request body is not valid JSON." }, { status: 400, headers: NO_STORE });
  }

  const { tool } = await params;
  try {
    const deps = mcpDepsFromEnv();
    const { status, body } = await runFarmerTool(tool, input, user.ownerId, { store: deps.store, locations: deps.locations });
    return Response.json(body, { status, headers: NO_STORE });
  } catch (e) {
    console.error("[farmer] failed:", e instanceof Error ? e.message : "unknown error");
    return Response.json({ error: "Something went wrong on our side. Please try again." }, { status: 500, headers: NO_STORE });
  }
}
