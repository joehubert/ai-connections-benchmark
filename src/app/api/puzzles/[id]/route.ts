export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { deletePuzzle, getPuzzle } from "@/services/puzzles";
import { handle, json } from "@/services/http";
import type { IdContext } from "@/services/http";

export const GET = handle(async (_req: Request, ctx: IdContext) => json(getPuzzle((await ctx.params).id)));
export const DELETE = handle(async (_req: Request, ctx: IdContext) => {
  deletePuzzle((await ctx.params).id);
  return json({ deleted: true });
});
