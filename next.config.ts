import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  experimental: {
    agentFeedback: true,
  },
  cacheComponents: true,
  // Farms and Profile used to live under /dashboard. Keep old links and bookmarks working.
  async redirects() {
    return [
      { source: "/dashboard/farms", destination: "/farms", permanent: true },
      { source: "/dashboard/farms/:farm", destination: "/farms/:farm", permanent: true },
      { source: "/dashboard/profile", destination: "/profile", permanent: true },
    ];
  },
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
