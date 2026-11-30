import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The screen imports the same code as the agents (lib/, agents/*/agent/lib).
  serverExternalPackages: ["eve", "@electric-sql/pglite"],
};

export default nextConfig;
