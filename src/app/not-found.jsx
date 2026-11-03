import Link from "next/link";

export const metadata = {
  title: "404 - Page Not Found | AI Code Review",
  description: "The page you are looking for does not exist or has been moved.",
};

export default function NotFound() {
  return (
    <main className="min-h-screen box-border bg-[#0B0D10] text-[#E8ECEF] flex items-center justify-center px-6 py-10">
      <div className="w-full max-w-[520px] flex flex-col gap-8">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-xl bg-[#F3F5F7] flex items-center justify-center">
            <svg width="26" height="26" viewBox="0 0 24 24" fill="#0B0D10" aria-hidden="true">
              <path d="M12 2a10 10 0 0 0-3.16 19.49c.5.09.68-.22.68-.48v-1.7c-2.78.6-3.37-1.34-3.37-1.34-.45-1.16-1.11-1.47-1.11-1.47-.91-.62.07-.61.07-.61 1 .07 1.53 1.03 1.53 1.03.9 1.52 2.34 1.08 2.91.83.09-.65.35-1.09.64-1.34-2.22-.25-4.55-1.11-4.55-4.94 0-1.09.39-1.98 1.03-2.68-.1-.25-.45-1.27.1-2.64 0 0 .84-.27 2.75 1.02a9.5 9.5 0 0 1 5 0c1.91-1.29 2.75-1.02 2.75-1.02.55 1.37.2 2.39.1 2.64.64.7 1.03 1.59 1.03 2.68 0 3.84-2.34 4.69-4.57 4.94.36.31.68.92.68 1.85v2.74c0 .27.18.58.69.48A10 10 0 0 0 12 2z" />
            </svg>
          </div>
          <span className="font-semibold text-[15px] text-[#A7B0B8]">PR Review</span>
        </div>

        <div className="flex flex-col gap-3.5">
          <h1 className="m-0 text-[46px] leading-[1.08] font-extrabold tracking-[-0.03em]">
            This page is not
            <br />
            in the diff.
          </h1>
          <p className="m-0 text-[17px] leading-[1.55] text-[#A7B0B8]">
            The page you are looking for doesn&apos;t exist, has been moved, or needs a GitHub session.
          </p>
        </div>

        <div className="flex flex-col gap-3">
          <Link
            href="/"
            className="h-14 rounded-xl bg-[#3DDC97] text-[#06130D] text-base font-extrabold flex items-center justify-center"
          >
            Return to repositories
          </Link>
          <Link
            href="/login"
            className="h-14 rounded-xl border border-[#2A323A] bg-transparent text-[#E8ECEF] text-base font-semibold flex items-center justify-center"
          >
            Connect with GitHub
          </Link>
        </div>
      </div>
    </main>
  );
}
