/** @type {import('next').NextConfig} */
const { initOpenNextCloudflareForDev } = require("@opennextjs/cloudflare");
initOpenNextCloudflareForDev();

// NEXT_PUBLIC_* values are inlined at build time. A production build
// without them ships a dashboard that throws "Supabase is not configured"
// in the browser, so fail the build instead of deploying a broken page.
if (
  process.env.NODE_ENV === "production" &&
  process.env.NEXT_PUBLIC_GMIB_DEMO_MODE !== "true" &&
  (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY)
) {
  throw new Error(
    "Missing NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_ANON_KEY for production build",
  );
}

const nextConfig = {
  images: { unoptimized: true },
  // Dashboard HTML/RSC must never be served stale after a deploy: an old
  // shell references chunk files that no longer exist and the browser
  // shows "This page couldn't load". Static chunks stay immutable via
  // public/_headers.
  async headers() {
    const noCache = [{ key: "Cache-Control", value: "no-cache, must-revalidate" }];
    return [
      { source: "/", headers: noCache },
      { source: "/login", headers: noCache },
      { source: "/dashboard/:path*", headers: noCache },
    ];
  },
};

module.exports = nextConfig;
