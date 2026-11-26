export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { listGames, startGame } from "@/services/games";
import { handle, json, readJson } from "@/services/http";

export const POST = handle(async (req: Request) => {
  const wait = new URL(req.url).searchParams.get("wait") === "true";
  const started = startGame(await readJson(req));
  if (wait) return json(await started.done, 200);
  started.done.catch(() => {}); // runs in the background
  return json({ gameId: started.gameId, status: started.status }, 202);
});

export const GET = handle((req: Request) => {
  const q = new URL(req.url).searchParams;
  const num = (k: string) => (q.get(k) !== null && q.get(k) !== "" ? Number(q.get(k)) : undefined);
  return json(listGames({ status: q.get("status"), limit: num("limit"), offset: num("offset") }));
});
