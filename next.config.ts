import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // WorkHub is a fully authenticated, per-user dashboard: every page depends on the
  // session and live MongDB data, so classic dynamic rendering is the right model.
  cacheComponents: false,
  serverExternalPackages: ["mongoose", "bcryptjs", "exceljs", "jspdf", "jspdf-autotable"],
  poweredByHeader: false,
  // Allows a second local instance (e.g. tests) without clashing build output.
  distDir: process.env.NEXT_DIST_DIR || ".next",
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
