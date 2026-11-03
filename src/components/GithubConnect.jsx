"use client";

import { useState } from "react";

const GitHubMark = ({ fill = "currentColor", size = 26 }) => (
    <svg width={size} height={size} viewBox="0 0 24 24" fill={fill} aria-hidden="true">
        <path d="M12 2a10 10 0 0 0-3.16 19.49c.5.09.68-.22.68-.48v-1.7c-2.78.6-3.37-1.34-3.37-1.34-.45-1.16-1.11-1.47-1.11-1.47-.91-.62.07-.61.07-.61 1 .07 1.53 1.03 1.53 1.03.9 1.52 2.34 1.08 2.91.83.09-.65.35-1.09.64-1.34-2.22-.25-4.55-1.11-4.55-4.94 0-1.09.39-1.98 1.03-2.68-.1-.25-.45-1.27.1-2.64 0 0 .84-.27 2.75 1.02a9.5 9.5 0 0 1 5 0c1.91-1.29 2.75-1.02 2.75-1.02.55 1.37.2 2.39.1 2.64.64.7 1.03 1.59 1.03 2.68 0 3.84-2.34 4.69-4.57 4.94.36.31.68.92.68 1.85v2.74c0 .27.18.58.69.48A10 10 0 0 0 12 2z" />
    </svg>
);

const FEATURES = [
    {
        n: "01",
        title: "Analyzes every push",
        body: "Diffs are reviewed automatically when a PR opens or updates.",
    },
    {
        n: "02",
        title: "Flags risk early",
        body: "Edge cases, security flaws and regression risks, before merge.",
    },
    {
        n: "03",
        title: "Suggests the fix",
        body: "Clear, actionable comments, not a wall of noise.",
    },
];

const GithubConnect = () => {
    const [isConnecting, setIsConnecting] = useState(false);

    const handleConnect = () => {
        setIsConnecting(true);
        window.location.href = "/api/github/login";
    };

    return (
        <main className="min-h-screen box-border bg-[#0B0D10] text-[#E8ECEF] flex items-center justify-center px-6 pt-5 pb-10 sm:px-10">
            <div className="w-full max-w-[520px] flex flex-col gap-8">
                <div className="flex items-center gap-3">
                    <div className="w-11 h-11 rounded-xl bg-[#F3F5F7] flex items-center justify-center">
                        <GitHubMark fill="#0B0D10" size={26} />
                    </div>
                    <span className="font-semibold text-[15px] text-[#A7B0B8]">PR Review</span>
                </div>

                <div className="flex flex-col gap-3.5">
                    <h1 className="m-0 text-[34px] sm:text-[46px] leading-[1.08] font-extrabold tracking-[-0.03em]">
                        Reviews that read
                        <br />
                        your code before
                        <br />
                        your teammates do.
                    </h1>
                    <p className="m-0 text-[17px] leading-[1.55] text-[#A7B0B8]">
                        Connect GitHub and every pull request gets an automated review, posted as a comment where your team already works.
                    </p>
                </div>

                <div className="flex flex-col border-t border-[#1E242B]">
                    {FEATURES.map((feature) => (
                        <div
                            key={feature.n}
                            className="flex gap-4 py-[18px] border-b border-[#1E242B]"
                        >
                            <span className="font-extrabold text-[13px] text-[#3DDC97] w-6 pt-0.5">
                                {feature.n}
                            </span>
                            <div>
                                <div className="font-semibold text-base">{feature.title}</div>
                                <div className="text-sm leading-normal text-[#A7B0B8] mt-1">
                                    {feature.body}
                                </div>
                            </div>
                        </div>
                    ))}
                </div>

                <div className="flex flex-col gap-3">
                    <button
                        type="button"
                        onClick={handleConnect}
                        disabled={isConnecting}
                        className="h-14 border-0 rounded-xl bg-[#3DDC97] text-[#06130D] text-base font-extrabold flex items-center justify-center gap-2.5 hover:bg-[#4ee5a4] transition-colors disabled:opacity-70 disabled:cursor-not-allowed"
                    >
                        {isConnecting ? (
                            <>
                                <svg
                                    className="animate-spin h-5 w-5"
                                    fill="none"
                                    viewBox="0 0 24 24"
                                    aria-hidden="true"
                                >
                                    <circle
                                        className="opacity-25"
                                        cx="12"
                                        cy="12"
                                        r="10"
                                        stroke="currentColor"
                                        strokeWidth="4"
                                    />
                                    <path
                                        className="opacity-75"
                                        fill="currentColor"
                                        d="M4 12a8 8 0 018-8v8H4z"
                                    />
                                </svg>
                                Connecting to GitHub...
                            </>
                        ) : (
                            <>
                                <GitHubMark fill="#06130D" size={20} />
                                Continue with GitHub
                            </>
                        )}
                    </button>
                    <div className="text-[13px] text-[#8D97A1] text-center">
                        You choose which repositories to enable. Change it anytime.
                    </div>
                </div>
            </div>
        </main>
    );
};

export default GithubConnect;
