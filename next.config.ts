import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["better-sqlite3"],
  outputFileTracingIncludes: { "/api/**": ["./prompts/**", "./drizzle/**"] },
};

export default nextConfig;
