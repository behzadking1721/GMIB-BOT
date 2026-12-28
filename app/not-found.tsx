import Link from "next/link";
export default function NotFound() {
  return (
    <main dir="rtl" lang="fa" className="flex min-h-screen flex-col items-center justify-center gap-4 p-6 text-center text-purple-50">
      <h1 className="text-2xl font-bold">این صفحه پیدا نشد</h1>
      <p className="text-sm text-purple-300">نشانی را بررسی کنید یا به داشبورد برگردید.</p>
      <Link href="/dashboard" className="inline-flex min-h-11 items-center rounded-lg bg-purple-600 px-5 font-semibold text-white hover:bg-purple-500">رفتن به داشبورد</Link>
    </main>
  );
}
