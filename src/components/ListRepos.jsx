"use client";

import axios from "axios";
import { useEffect, useState, useMemo } from "react";
import { useDispatch, useSelector } from "react-redux";
import { setGitHubRepos } from "../features/RepoSlice";
import { formatDistanceToNow } from "date-fns";
import Link from "next/link";

const LANGUAGE_COLORS = {
    JavaScript: "#F1E05A",
    TypeScript: "#5B9BF0",
    Python: "#3572A5",
    HTML: "#e34c26",
    CSS: "#563d7c",
    Rust: "#dea584",
    Go: "#00ADD8",
    Java: "#b07219",
    "C++": "#f34b7d",
    C: "#555555",
    PHP: "#4F5D95",
    Ruby: "#701516",
    Shell: "#89e051",
    Vue: "#41b883",
    Swift: "#F05138",
    Kotlin: "#A97BFF",
    Dart: "#00B4AB",
};

function formatRelativeTime(dateString) {
    if (!dateString) return "";
    try {
        return formatDistanceToNow(new Date(dateString), { addSuffix: true });
    } catch {
        return "";
    }
}

const ListRepoPage = () => {
    const [totalRepos, setTotalRepos] = useState(0);
    const [currentPage, setCurrentPage] = useState(1);
    const [isLoading, setIsLoading] = useState(true);
    const [error, setError] = useState(null);
    const [searchQuery, setSearchQuery] = useState("");
    const [visibilityFilter, setVisibilityFilter] = useState("all");
    const [sortBy, setSortBy] = useState("updated");
    const [enabledRepos, setEnabledRepos] = useState({});
    const [subscribedRepos, setSubscribedRepos] = useState([]);
    const [showSubscribedOnly, setShowSubscribedOnly] = useState(false);
    const dispatch = useDispatch();
    const repos = useSelector((state) => state.repos?.repos) || [];

    const isSubscribedRepo = (repo) => {
        if (!repo) return false;
        if (enabledRepos[repo.id]) return true;
        if (!Array.isArray(subscribedRepos) || subscribedRepos.length === 0) return false;

        const repoIdStr = repo.id != null ? String(repo.id).trim() : "";
        const repoNameLower = repo.name ? String(repo.name).toLowerCase().trim() : "";
        const repoFullNameLower = repo.full_name ? String(repo.full_name).toLowerCase().trim() : "";
        const repoUrlNorm = repo.html_url ? String(repo.html_url).toLowerCase().trim().replace(/\/+$/, "") : "";

        return subscribedRepos.some((sub) => {
            if (!sub) return false;

            const subIdStr = sub.repoId != null ? String(sub.repoId).trim() : "";
            const subNameLower = sub.repoName ? String(sub.repoName).toLowerCase().trim() : "";
            const subUrlNorm = sub.repoUrl ? String(sub.repoUrl).toLowerCase().trim().replace(/\/+$/, "") : "";

            if (subIdStr && repoIdStr && subIdStr === repoIdStr) {
                return true;
            }

            if (subNameLower) {
                if (subNameLower === repoNameLower || subNameLower === repoFullNameLower) {
                    return true;
                }
                if (repoFullNameLower && repoFullNameLower.endsWith(`/${subNameLower}`)) {
                    return true;
                }
                if (subNameLower.includes("/") && repoNameLower) {
                    const subShort = subNameLower.split("/").pop();
                    if (subShort === repoNameLower) return true;
                }
            }

            // 3. Match by repoUrl (ignoring trailing slashes and case)
            if (subUrlNorm && repoUrlNorm && subUrlNorm === repoUrlNorm) {
                return true;
            }

            return false;
        });
    };

    const toggleRepo = async (owner, repo, repoId, repoUrl, isCurrentlySubscribed, hookId) => {
        try {
            if (isCurrentlySubscribed) {
                const response = await axios.post("/api/github/disable-pr-review", {
                    owner,
                    repo,
                    hookId: hookId || undefined,
                });
                // console.log("disable webhook response:", response.data);
                setEnabledRepos((prev) => {
                    const next = { ...prev };
                    delete next[repoId];
                    return next;
                });
            } else {
                const response = await axios.post("/api/github/enable-pr-review", {
                    owner,
                    repo,
                    repoId,
                    repoUrl: repoUrl || `https://github.com/${owner}/${repo}`,
                });
                // console.log("enable webhook response:", response.data);
                setEnabledRepos((prev) => ({
                    ...prev,
                    [repoId]: true,
                }));
            }
            await ListSubscribedRepo();
        } catch (error) {
            // console.error("Error toggling webhook:", error.response?.data || error);
        }
    };

    const fetchRepoData = async () => {
        setIsLoading(true);
        setError(null);
        try {
            const countResponse = await axios.get("/api/github/repocount");
            const count = countResponse.data?.count || 0;
            setTotalRepos(count);

            const repoResponse = await axios.post("/api/github/listgithubrepo", {
                page: currentPage,
                per_page: 100,
            });

            const fetchedRepos = repoResponse.data?.repos || [];
            dispatch(setGitHubRepos(fetchedRepos));
            // console.log(fetchedRepos);
        } catch (err) {
            // console.error("Error fetching repo data:", err);
            setError(
                err.response?.data?.error ||
                "Failed to load repositories. Please ensure you are authenticated."
            );
        } finally {
            setIsLoading(false);
        }
    };

    const ListSubscribedRepo = async () => {
        try {
            const response = await axios.get("/api/list-subscribed-repo");
            // console.log("subscribed repos:", response.data);
            if (response.data && Array.isArray(response.data.subscribedRepo)) {
                setSubscribedRepos(response.data.subscribedRepo);
            } else {
                setSubscribedRepos([]);
            }
        } catch (error) {
            // console.error("Error fetching subscribed repos:", error);
            setSubscribedRepos([]);
        }
    };

    useEffect(() => {
        ListSubscribedRepo();
    }, []);

    useEffect(() => {
        fetchRepoData();
    }, [currentPage, dispatch]);

    const filteredRepos = useMemo(() => {
        let result = [...repos];

        if (showSubscribedOnly) {
            result = result.filter((repo) => isSubscribedRepo(repo));

            if (Array.isArray(subscribedRepos) && subscribedRepos.length > 0) {
                const missingSubscribed = subscribedRepos.filter((sub) => {
                    const subIdStr = sub?.repoId != null ? String(sub.repoId).trim() : "";
                    const subNameLower = sub?.repoName ? String(sub.repoName).toLowerCase().trim() : "";
                    const subUrlNorm = sub?.repoUrl ? String(sub.repoUrl).toLowerCase().trim().replace(/\/+$/, "") : "";

                    return !repos.some((repo) => {
                        const repoIdStr = repo?.id != null ? String(repo.id).trim() : "";
                        const repoNameLower = repo?.name ? String(repo.name).toLowerCase().trim() : "";
                        const repoFullNameLower = repo?.full_name ? String(repo.full_name).toLowerCase().trim() : "";
                        const repoUrlNorm = repo?.html_url ? String(repo.html_url).toLowerCase().trim().replace(/\/+$/, "") : "";

                        return (
                            (subIdStr && repoIdStr && subIdStr === repoIdStr) ||
                            (subNameLower && (subNameLower === repoNameLower || subNameLower === repoFullNameLower)) ||
                            (subUrlNorm && repoUrlNorm && subUrlNorm === repoUrlNorm)
                        );
                    });
                });

                if (missingSubscribed.length > 0) {
                    const extraCards = missingSubscribed.map((sub) => {
                        const ownerLogin = sub.repoUrl ? sub.repoUrl.split("/")[3] || "user" : "user";
                        return {
                            id: sub.repoId || sub._id || sub.repoName,
                            name: sub.repoName,
                            full_name: sub.repoName.includes("/") ? sub.repoName : `${ownerLogin}/${sub.repoName}`,
                            html_url: sub.repoUrl || `https://github.com/${ownerLogin}/${sub.repoName}`,
                            description: "Subscribed Repository (AI PR Review Active)",
                            private: false,
                            owner: { login: ownerLogin },
                            updated_at: sub.updatedAt || new Date().toISOString(),
                            stargazers_count: 0,
                        };
                    });
                    result = [...result, ...extraCards];
                }
            }
        }

        if (searchQuery.trim()) {
            const query = searchQuery.toLowerCase().trim();
            result = result.filter(
                (repo) =>
                    repo.name.toLowerCase().includes(query) ||
                    (repo.description && repo.description.toLowerCase().includes(query)) ||
                    (repo.language && repo.language.toLowerCase().includes(query))
            );
        }

        if (visibilityFilter === "public") {
            result = result.filter((repo) => !repo.private);
        } else if (visibilityFilter === "private") {
            result = result.filter((repo) => repo.private);
        }

        result.sort((a, b) => {
            if (sortBy === "stars") {
                return (b.stargazers_count || 0) - (a.stargazers_count || 0);
            }
            if (sortBy === "name") {
                return a.name.localeCompare(b.name);
            }
            return new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime();
        });

        return result;
    }, [repos, subscribedRepos, showSubscribedOnly, enabledRepos, searchQuery, visibilityFilter, sortBy]);

    const totalPages = Math.ceil(totalRepos / 100) || 1;

    const enabledCount = Array.isArray(subscribedRepos) ? subscribedRepos.length : 0;

    return (
        <div className="min-h-screen box-border bg-[#0B0D10] text-[#E8ECEF] px-5 py-8 sm:px-10 sm:py-12">
            <div className="max-w-[1200px] mx-auto flex flex-col gap-7">
                <header className="flex justify-between items-end flex-wrap gap-4">
                    <div>
                        <h1 className="m-0 text-[34px] font-extrabold tracking-[-0.02em]">Repositories</h1>
                        <p className="mt-1.5 mb-0 text-[15px] text-[#A7B0B8]">
                            Turn on reviews for the repos you want covered. {enabledCount} of {totalRepos || repos.length} enabled.
                        </p>
                    </div>
                    <button
                        type="button"
                        onClick={fetchRepoData}
                        disabled={isLoading}
                        className="h-10 px-4 rounded-[10px] border border-[#2A323A] bg-transparent text-[#E8ECEF] text-sm font-semibold hover:bg-[#11151A] disabled:opacity-50"
                    >
                        Refresh
                    </button>
                </header>

                <section className="flex gap-3 flex-wrap items-center">
                    <label className="flex-1 min-w-[260px] relative">
                        <span className="absolute w-px h-px overflow-hidden">Find a repository</span>
                        <input
                            type="text"
                            placeholder="Find a repository"
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            className="w-full box-border h-11 rounded-[10px] border border-[#2A323A] bg-[#11151A] text-[#E8ECEF] px-3.5 text-sm outline-none focus:border-[#3DDC97]"
                        />
                    </label>

                    <div className="flex bg-[#11151A] border border-[#2A323A] rounded-[10px] p-[3px] gap-0.5">
                        {["all", "public", "private"].map((filter) => {
                            const active = visibilityFilter === filter && !showSubscribedOnly;
                            return (
                                <button
                                    key={filter}
                                    type="button"
                                    onClick={() => {
                                        setVisibilityFilter(filter);
                                        setShowSubscribedOnly(false);
                                    }}
                                    className={`h-9 px-4 border-0 rounded-lg text-sm font-semibold capitalize ${
                                        active
                                            ? "bg-[#E8ECEF] text-[#0B0D10]"
                                            : "bg-transparent text-[#A7B0B8]"
                                    }`}
                                >
                                    {filter}
                                </button>
                            );
                        })}
                    </div>

                    <button
                        type="button"
                        onClick={() => setShowSubscribedOnly((prev) => !prev)}
                        className={`h-11 px-4 rounded-[10px] text-sm font-semibold ${
                            showSubscribedOnly
                                ? "border border-[#2F6B52] bg-[#12261D] text-[#5FE0A6]"
                                : "border border-[#2A323A] bg-[#11151A] text-[#E8ECEF]"
                        }`}
                    >
                        Enabled only · {enabledCount}
                    </button>

                    <select
                        value={sortBy}
                        onChange={(e) => setSortBy(e.target.value)}
                        className="h-11 px-4 rounded-[10px] border border-[#2A323A] bg-[#11151A] text-[#E8ECEF] text-sm font-semibold outline-none"
                    >
                        <option value="updated">Recently updated</option>
                        <option value="stars">Most stars</option>
                        <option value="name">Name (A-Z)</option>
                    </select>
                </section>

                {error && (
                    <div className="p-4 rounded-[14px] border border-[#5a2a2a] bg-[#1a1111] text-[#f0b4b4] flex items-center justify-between gap-3">
                        <span className="text-sm">{error}</span>
                        <button
                            type="button"
                            onClick={fetchRepoData}
                            className="text-sm font-semibold px-3 h-9 rounded-[10px] border border-[#2A323A] bg-[#11151A] text-[#E8ECEF]"
                        >
                            Retry
                        </button>
                    </div>
                )}

                {isLoading ? (
                    <div className="grid grid-cols-[repeat(auto-fill,minmax(300px,1fr))] gap-4">
                        {Array.from({ length: 9 }).map((_, index) => (
                            <div
                                key={index}
                                className="border border-[#1E242B] bg-[#11151A] rounded-[14px] p-5 h-[118px] animate-pulse"
                            />
                        ))}
                    </div>
                ) : filteredRepos.length === 0 ? (
                    <div className="text-center py-16 px-4 rounded-[14px] border border-dashed border-[#2A323A] bg-[#11151A]">
                        <h3 className="text-base font-semibold">
                            {showSubscribedOnly ? "No enabled repositories yet" : "No repositories found"}
                        </h3>
                        <p className="text-sm text-[#A7B0B8] max-w-sm mx-auto mt-1">
                            {showSubscribedOnly
                                ? "Turn on reviews for any repository to see it here."
                                : searchQuery
                                ? `No repository matches "${searchQuery}". Try a different keyword.`
                                : "No repositories are available under the selected filter."}
                        </p>
                    </div>
                ) : (
                    <div className="grid grid-cols-[repeat(auto-fill,minmax(300px,1fr))] gap-4">
                        {filteredRepos.map((repo) => {
                            const langColor =
                                (repo.language && LANGUAGE_COLORS[repo.language]) || "#8D97A1";

                            const isSubscribed = isSubscribedRepo(repo);
                            const matchingSub = Array.isArray(subscribedRepos)
                                ? subscribedRepos.find((sub) => {
                                    const subIdStr = sub.repoId != null ? String(sub.repoId).trim() : "";
                                    const subNameLower = sub.repoName ? String(sub.repoName).toLowerCase().trim() : "";
                                    const subUrlNorm = sub.repoUrl ? String(sub.repoUrl).toLowerCase().trim().replace(/\/+$/, "") : "";
                                    const repoIdStr = repo.id != null ? String(repo.id).trim() : "";
                                    const repoNameLower = repo.name ? String(repo.name).toLowerCase().trim() : "";
                                    const repoFullNameLower = repo.full_name ? String(repo.full_name).toLowerCase().trim() : "";
                                    const repoUrlNorm = repo.html_url ? String(repo.html_url).toLowerCase().trim().replace(/\/+$/, "") : "";

                                    return (
                                        (subIdStr && repoIdStr && subIdStr === repoIdStr) ||
                                        (subNameLower && (subNameLower === repoNameLower || subNameLower === repoFullNameLower)) ||
                                        (subUrlNorm && repoUrlNorm && subUrlNorm === repoUrlNorm)
                                    );
                                })
                                : null;

                            return (
                                <div
                                    key={repo.id}
                                    className={`bg-[#11151A] rounded-[14px] p-5 flex flex-col gap-[18px] ${
                                        isSubscribed ? "border border-[#2F6B52]" : "border border-[#1E242B]"
                                    }`}
                                >
                                    <div className="flex justify-between items-center gap-3">
                                        <Link
                                            href={repo.html_url}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="font-semibold text-[17px] overflow-hidden text-ellipsis whitespace-nowrap text-[#E8ECEF] hover:text-[#5FE0A6]"
                                        >
                                            {repo.name}
                                        </Link>
                                        <span
                                            className={`text-xs font-semibold px-2.5 py-[3px] rounded-full shrink-0 ${
                                                repo.private
                                                    ? "bg-[#2A2110] text-[#F5B94A]"
                                                    : "bg-[#12261D] text-[#5FE0A6]"
                                            }`}
                                        >
                                            {repo.private ? "Private" : "Public"}
                                        </span>
                                    </div>

                                    <div className="flex justify-between items-center border-t border-[#1E242B] pt-3.5 text-[13px] text-[#A7B0B8]">
                                        <div className="flex gap-3.5 items-center min-w-0">
                                            <span className="flex items-center gap-1.5">
                                                {repo.language ? (
                                                    <>
                                                        <span
                                                            className="w-[9px] h-[9px] rounded-full shrink-0"
                                                            style={{ backgroundColor: langColor }}
                                                        />
                                                        {repo.language}
                                                    </>
                                                ) : (
                                                    "No language"
                                                )}
                                            </span>
                                            {repo.stargazers_count > 0 && (
                                                <span>★ {repo.stargazers_count}</span>
                                            )}
                                            <span className="truncate">
                                                {formatRelativeTime(repo.updated_at).replace(/^about /, "")}
                                            </span>
                                        </div>
                                        <button
                                            type="button"
                                            aria-pressed={isSubscribed}
                                            aria-label={`${isSubscribed ? "Reviews on" : "Reviews off"}: ${repo.name}`}
                                            onClick={() =>
                                                toggleRepo(
                                                    repo.owner?.login || repo.full_name?.split("/")[0],
                                                    repo.name,
                                                    repo.id,
                                                    repo.html_url,
                                                    isSubscribed,
                                                    matchingSub?.hookId
                                                )
                                            }
                                            className={`relative w-11 h-[26px] border-0 rounded-full p-0 shrink-0 ${
                                                isSubscribed ? "bg-[#3DDC97]" : "bg-[#2A323A]"
                                            }`}
                                        >
                                            <span
                                                className={`absolute top-[3px] w-5 h-5 rounded-full ${
                                                    isSubscribed
                                                        ? "right-[3px] bg-[#06130D]"
                                                        : "left-[3px] bg-[#C9D1D8]"
                                                }`}
                                            />
                                        </button>
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                )}

                {totalPages > 1 && (
                    <footer className="flex items-center justify-between pt-2 text-[13px] text-[#A7B0B8]">
                        <span>
                            Showing page <strong className="text-[#E8ECEF]">{currentPage}</strong> of{" "}
                            <strong className="text-[#E8ECEF]">{totalPages}</strong>
                        </span>
                        <div className="flex items-center gap-2">
                            <button
                                type="button"
                                onClick={() => setCurrentPage((prev) => Math.max(prev - 1, 1))}
                                disabled={currentPage === 1 || isLoading}
                                className="h-10 px-4 rounded-[10px] border border-[#2A323A] bg-[#11151A] text-[#E8ECEF] text-sm font-semibold disabled:opacity-40"
                            >
                                Previous
                            </button>
                            <button
                                type="button"
                                onClick={() => setCurrentPage((prev) => Math.min(prev + 1, totalPages))}
                                disabled={currentPage === totalPages || isLoading}
                                className="h-10 px-4 rounded-[10px] border border-[#2A323A] bg-[#11151A] text-[#E8ECEF] text-sm font-semibold disabled:opacity-40"
                            >
                                Next
                            </button>
                        </div>
                    </footer>
                )}
            </div>
        </div>
    );
};

export default ListRepoPage;