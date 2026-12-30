import type { NextConfig } from "next";
import { PHASE_PRODUCTION_BUILD } from "next/constants";

export default function nextConfig(phase: string): NextConfig {
  return {
    cacheComponents: true,
    partialPrefetching: true,
    experimental: phase === PHASE_PRODUCTION_BUILD
      ? { turbopackPluginRuntimeStrategy: "workerThreads" }
      : {},
    turbopack: {
      rules: {
        "*.css": {
          loaders: ["@tailwindcss/turbopack"],
          as: "*.css",
        },
      },
    },
  };
}
