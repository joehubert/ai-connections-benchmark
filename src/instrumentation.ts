// Runs once when the Next.js server starts: opening the DB marks leftover running games
// as interrupted (section 3.2) and seeds example data on first run.
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { getDb } = await import("./db");
    getDb();
  }
}
