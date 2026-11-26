import Link from "next/link";
import { GamesTable } from "@/components/ui";

export default function Home() {
  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Recent games</h1>
        <Link href="/games/new" className="btn btn-primary">
          Start a new game
        </Link>
      </div>
      <div className="card">
        <GamesTable limit={10} />
      </div>
      <p className="text-sm text-gray-500">
        <Link href="/games" className="text-blue-700 hover:underline">
          All games →
        </Link>
      </p>
    </div>
  );
}
