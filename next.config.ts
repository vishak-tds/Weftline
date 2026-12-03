import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  devIndicators: false,
  // The artwork is already sized WebP; skipping the optimiser keeps the LGPL image library out of the running app.
  images: { unoptimized: true },
};

export default nextConfig;
