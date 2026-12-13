import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { createGithubClient } from "../src/lib/indexing/github.js";

const TOKEN = "gho_secret_token_value";

// Fake fetch that answers by URL and records each request.
function fakeFetch(routes) {
    const requests = [];
    const fetchImpl = async (url, options) => {
        requests.push({ url, options });
        const path = url.replace("https://api.github.com/repos/me/demo", "");
        const route = routes[path];
        if (!route) return { ok: false, status: 404, json: async () => ({}), text: async () => "" };
        return {
            ok: true,
            status: 200,
            json: async () => route,
            text: async () => (typeof route === "string" ? route : JSON.stringify(route)),
        };
    };
    return { fetchImpl, requests };
}

const client = (fetchImpl) => createGithubClient({ owner: "me", repo: "demo", token: TOKEN, fetchImpl });

describe("createGithubClient", () => {
    test("getRepo returns the id, default branch and its latest commit", async () => {
        const { fetchImpl, requests } = fakeFetch({
            "": { id: 7, full_name: "me/demo", default_branch: "main" },
            "/branches/main": { commit: { sha: "sha123" } },
        });

        const info = await client(fetchImpl).getRepo();

        assert.deepEqual(info, { id: 7, fullName: "me/demo", defaultBranch: "main", sha: "sha123" });
        for (const request of requests) {
            assert.equal(request.options.headers.Authorization, `Bearer ${TOKEN}`);
        }
    });

    test("getTree asks for the whole tree and reports truncation", async () => {
        const { fetchImpl } = fakeFetch({
            "/git/trees/sha123?recursive=1": { tree: [{ path: "a.js", type: "blob" }], truncated: true },
        });

        const tree = await client(fetchImpl).getTree("sha123");

        assert.deepEqual(tree, { entries: [{ path: "a.js", type: "blob" }], truncated: true });
    });

    test("getFile asks for raw content at the commit and keeps folder slashes", async () => {
        const { fetchImpl, requests } = fakeFetch({
            "/contents/src/my%20file.js?ref=sha123": "const a = 1;",
        });

        const text = await client(fetchImpl).getFile("src/my file.js", "sha123");

        assert.equal(text, "const a = 1;");
        assert.equal(requests[0].options.headers.Accept, "application/vnd.github.raw+json");
    });

    test("compare returns each changed file's path, status and old name", async () => {
        const { fetchImpl } = fakeFetch({
            "/compare/aaa...bbb": {
                files: [
                    { filename: "a.js", status: "modified" },
                    { filename: "new.js", status: "renamed", previous_filename: "old.js" },
                ],
            },
        });

        const changes = await client(fetchImpl).compare("aaa", "bbb");

        assert.deepEqual(changes, [
            { path: "a.js", status: "modified", previousPath: null },
            { path: "new.js", status: "renamed", previousPath: "old.js" },
        ]);
    });

    test("errors carry GitHub's status, so a missing file can be recognised", async () => {
        const { fetchImpl } = fakeFetch({});

        await assert.rejects(client(fetchImpl).getFile("gone.js", "sha123"), (error) => error.status === 404);
    });

    test("errors name the path but never the token", async () => {
        const { fetchImpl } = fakeFetch({});

        await assert.rejects(client(fetchImpl).getFile("src/missing.js", "sha123"), (error) => {
            assert.match(error.message, /GitHub 404 for me\/demo\/contents\/src\/missing\.js/);
            assert.ok(!error.message.includes(TOKEN));
            return true;
        });
    });
});
