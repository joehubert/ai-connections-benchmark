import { GamesTable } from "@/components/ui";

export default function GamesPage() {
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">Games</h1>
      <div className="card">
        <GamesTable limit={25} showFilters />
      </div>
    </div>
  );
}
