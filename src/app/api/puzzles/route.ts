export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { createPuzzles, listPuzzles } from "@/services/puzzles";
import { handle, json, readJson } from "@/services/http";

export const GET = handle(() => json({ puzzles: listPuzzles() }));
export const POST = handle(async (req: Request) => {
  const result = createPuzzles(await readJson(req));
  // 201 if anything was stored, 400 if every puzzle failed validation.
  return json(result, result.created > 0 ? 201 : 400);
});
