import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: [
    "node:sqlite",
    "@supabase/supabase-js",
    "pdfjs-dist",
    "tesseract.js",
    "mammoth",
    "jszip",
    "pdf-lib",
    "@napi-rs/canvas",
    "docx",
  ],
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
