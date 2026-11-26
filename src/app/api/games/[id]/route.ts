export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { getGameView } from "@/services/games";
import { handle, json } from "@/services/http";
import type { IdContext } from "@/services/http";

export const GET = handle(async (_req: Request, ctx: IdContext) => json(getGameView((await ctx.params).id)));
