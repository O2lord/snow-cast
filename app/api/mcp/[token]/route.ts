// The connector link: POST /api/mcp/<token>. For chat apps that can only be given a web address and cannot send
// request headers (a custom connector in Claude on the web or phone, ChatGPT). Same behavior as /api/mcp with
// "Authorization: Bearer <token>". A header, when present, wins over the path.
//
// The link contains the token: treat it as a password. This code never logs a URL, but a host or proxy in
// front of it may, which is why the Connect page also offers the header form.

import { handleMcpRequest, mcpDepsFromEnv, methodNotAllowed } from "@/lib/mcp-http";

type Context = { params: Promise<{ token: string }> };

export async function POST(request: Request, { params }: Context): Promise<Response> {
  const { token } = await params;
  return handleMcpRequest(request, mcpDepsFromEnv(), token);
}

export async function GET(): Promise<Response> {
  return methodNotAllowed();
}
