export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { testProfile } from "@/services/profiles";
import { handle, json } from "@/services/http";
import type { IdContext } from "@/services/http";

export const POST = handle(async (_req: Request, ctx: IdContext) => json(await testProfile((await ctx.params).id)));
