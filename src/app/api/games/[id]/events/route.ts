export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { getGameEvents } from "@/services/games";
import { handle, json } from "@/services/http";
import type { IdContext } from "@/services/http";

export const GET = handle(async (req: Request, ctx: IdContext) => {
  const after = Number(new URL(req.url).searchParams.get("after") ?? 0) || 0;
  return json(getGameEvents((await ctx.params).id, after));
});
