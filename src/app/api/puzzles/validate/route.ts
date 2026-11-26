export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { validatePuzzles } from "@/services/puzzles";
import { handle, json, readJson } from "@/services/http";

export const POST = handle(async (req: Request) => {
  const { results } = validatePuzzles(await readJson(req));
  return json({ results: results.map(({ puzzle: _p, ...r }) => r) });
});
