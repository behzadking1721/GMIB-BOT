import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

describe("dashboard load recovery after deploy", () => {
  it("has Persian error boundaries with a reload action", () => {
    const error = read("app/error.tsx");
    const globalError = read("app/global-error.tsx");
    expect(error).toContain("صفحه بارگذاری نشد");
    expect(error).toContain("window.location.reload()");
    expect(error).toContain("ChunkLoadError");
    expect(globalError).toContain("صفحه بارگذاری نشد");
    expect(globalError).toContain("window.location.reload()");
  });

  it("never caches dashboard HTML while static chunks stay immutable", () => {
    const config = read("next.config.js");
    expect(config).toContain('source: "/dashboard/:path*"');
    expect(config).toContain("no-cache, must-revalidate");
    expect(read("public/_headers")).toContain("immutable");
  });

  it("fails production builds without public Supabase config", () => {
    const config = read("next.config.js");
    expect(config).toContain("Missing NEXT_PUBLIC_SUPABASE_URL");
    expect(config).toContain("NEXT_PUBLIC_SUPABASE_ANON_KEY");
  });
});
