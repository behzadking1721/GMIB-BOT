"use client";

import { useEffect } from "react";

const RELOAD_KEY = "gmib-chunk-reload-at";

function isStaleBundleError(error: Error) {
  return /ChunkLoadError|Loading chunk|Failed to fetch dynamically imported module|Importing a module script failed/i.test(
    `${error.name} ${error.message}`,
  );
}

export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    if (!isStaleBundleError(error)) return;
    try {
      const last = Number(sessionStorage.getItem(RELOAD_KEY) ?? 0);
      if (Date.now() - last > 60_000) {
        sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
        window.location.reload();
      }
    } catch {
      // Storage can be unavailable in some in-app browsers; the manual
      // reload button below still recovers the page.
    }
  }, [error]);

  return (
    <main dir="rtl" className="mx-auto flex min-h-[60vh] max-w-md flex-col items-center justify-center gap-4 p-6 text-center">
      <h1 className="text-xl font-bold">صفحه بارگذاری نشد</h1>
      <p className="text-sm text-muted-foreground">
        ممکن است نسخه داشبورد تازه به‌روزرسانی شده باشد. یک بار صفحه را تازه‌سازی کنید.
      </p>
      <div className="flex gap-2">
        <button
          type="button"
          className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground"
          onClick={() => window.location.reload()}
        >
          تازه‌سازی صفحه
        </button>
        <button
          type="button"
          className="rounded-md border px-4 py-2 text-sm font-medium"
          onClick={() => reset()}
        >
          تلاش دوباره
        </button>
      </div>
    </main>
  );
}
