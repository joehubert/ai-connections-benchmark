export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { cancelGame } from "@/services/games";
import { handle, json } from "@/services/http";
import type { IdContext } from "@/services/http";

export const POST = handle(async (_req: Request, ctx: IdContext) => json(await cancelGame((await ctx.params).id)));
