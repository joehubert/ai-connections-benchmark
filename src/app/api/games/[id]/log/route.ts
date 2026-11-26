export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { getGameLog } from "@/services/games";
import { handle, json } from "@/services/http";
import type { IdContext } from "@/services/http";

export const GET = handle(async (req: Request, ctx: IdContext) => {
  const { id } = await ctx.params;
  const log = getGameLog(id);
  const download = new URL(req.url).searchParams.get("download") === "1";
  return json(log, 200, download ? { "content-disposition": `attachment; filename="game-${id}.json"` } : {});
});
