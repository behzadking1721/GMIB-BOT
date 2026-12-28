"use client";

export default function GlobalError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="fa" dir="rtl">
      <body style={{ fontFamily: "system-ui, sans-serif", margin: 0, padding: 24, textAlign: "center" }}>
        <h1>صفحه بارگذاری نشد</h1>
        <p>یک بار صفحه را تازه‌سازی کنید.</p>
        <button type="button" onClick={() => window.location.reload()} style={{ padding: "10px 18px", marginInlineEnd: 8 }}>
          تازه‌سازی صفحه
        </button>
        <button type="button" onClick={() => reset()} style={{ padding: "10px 18px" }}>
          تلاش دوباره
        </button>
      </body>
    </html>
  );
}
