export function DashboardLoading({ title }: { title: string }) {
  return (
    <div dir="rtl" lang="fa" role="status" aria-live="polite" aria-label={`در حال بارگذاری ${title}`}>
      <div className="mb-5 h-9 w-48 animate-pulse rounded-lg bg-purple-800/50" />
      <div className="grid gap-4 sm:grid-cols-2">
        {[0, 1, 2, 3].map((item) => (
          <div key={item} className="rounded-xl border border-purple-800/60 bg-[#1a1033] p-5">
            <div className="mb-4 h-5 w-2/3 animate-pulse rounded bg-purple-800/60" />
            <div className="mb-3 h-4 w-full animate-pulse rounded bg-purple-900/70" />
            <div className="h-4 w-1/2 animate-pulse rounded bg-purple-900/70" />
          </div>
        ))}
      </div>
      <p className="mt-5 text-center text-sm text-purple-200">در حال بارگذاری {title}…</p>
    </div>
  );
}
