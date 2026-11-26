import { gameDefaults } from "@/services/games";
import NewGameForm from "./form";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export default async function NewGamePage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">New game</h1>
      <NewGameForm defaults={gameDefaults()} fromGameId={sp.from ?? null} initialPuzzleId={sp.puzzleId ?? null} />
    </div>
  );
}
