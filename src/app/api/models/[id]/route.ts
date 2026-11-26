export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { deleteProfile, getProfile, updateProfile } from "@/services/profiles";
import { handle, json, readJson } from "@/services/http";
import type { IdContext } from "@/services/http";

export const GET = handle(async (_req: Request, ctx: IdContext) => json(getProfile((await ctx.params).id)));
export const PUT = handle(async (req: Request, ctx: IdContext) => json(updateProfile((await ctx.params).id, await readJson(req))));
export const DELETE = handle(async (_req: Request, ctx: IdContext) => {
  deleteProfile((await ctx.params).id);
  return json({ deleted: true });
});
