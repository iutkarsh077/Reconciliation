// Small GitHub client used for indexing.

const API = "https://api.github.com";

export function createGithubClient({ owner, repo, token, fetchImpl = fetch }) {
    const base = `${API}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
    const headers = {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
    };

    // Error messages name the path only, never the token. error.status is GitHub's HTTP status.
    async function request(path, accept) {
        const res = await fetchImpl(`${base}${path}`, {
            headers: accept ? { ...headers, Accept: accept } : headers,
            cache: "no-store",
        });
        if (!res.ok) {
            const error = new Error(`GitHub ${res.status} for ${owner}/${repo}${path.split("?")[0]}`);
            error.status = res.status;
            throw error;
        }
        return res;
    }

    return {
        async getRepo() {
            const repoInfo = await (await request("")).json();
            const branch = await (
                await request(`/branches/${encodeURIComponent(repoInfo.default_branch)}`)
            ).json();
            return {
                id: repoInfo.id,
                fullName: repoInfo.full_name,
                defaultBranch: repoInfo.default_branch,
                sha: branch.commit.sha,
            };
        },

        async getTree(sha) {
            const tree = await (await request(`/git/trees/${sha}?recursive=1`)).json();
            return { entries: tree.tree || [], truncated: Boolean(tree.truncated) };
        },

        // Files changed between two commits. GitHub returns at most 300.
        async compare(before, after) {
            const data = await (
                await request(`/compare/${encodeURIComponent(before)}...${encodeURIComponent(after)}`)
            ).json();
            return (data.files || []).map((file) => ({
                path: file.filename,
                status: file.status,
                previousPath: file.previous_filename || null,
            }));
        },

        async getFile(path, sha) {
            const encodedPath = path.split("/").map(encodeURIComponent).join("/");
            const res = await request(
                `/contents/${encodedPath}?ref=${sha}`,
                "application/vnd.github.raw+json"
            );
            return res.text();
        },
    };
}
