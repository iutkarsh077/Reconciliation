import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { runUpdate } from "../src/lib/indexing/runUpdate.js";

const REPO_ID = 42;
const LATEST_SHA = "latest-sha-0000";
const STARTED_AT = 5; // this run's clock; saved documents get 10, older ones 1

// In-memory stand-in for the codechunks collection.
function createStore(initial = []) {
    const rows = initial.map((row) => ({ repoId: REPO_ID, createdAt: 1, runId: "old", ...row }));
    const calls = [];
    const removeWhere = (match) => {
        for (let i = rows.length - 1; i >= 0; i--) if (match(rows[i])) rows.splice(i, 1);
    };

    return {
        rows,
        calls,
        saveChunks: async (newRows) => {
            calls.push("save");
            rows.push(...newRows.map((row) => ({ ...row, createdAt: 10 })));
        },
        deleteOtherRuns: async (repoId, runId) => {
            calls.push("deleteOtherRuns");
            removeWhere((row) => row.repoId === repoId && row.runId !== runId);
        },
        listPaths: async (repoId) => [...new Set(rows.filter((r) => r.repoId === repoId).map((r) => r.path))],
        deletePath: async (repoId, path) => {
            calls.push(`deletePath ${path}`);
            removeWhere((row) => row.repoId === repoId && row.path === path);
        },
        deletePathBefore: async (repoId, path, date) => {
            calls.push(`deletePathBefore ${path}`);
            removeWhere((row) => row.repoId === repoId && row.path === path && row.createdAt < date);
        },
    };
}

// Fake GitHub. files: path ──► text, or an Error to throw (set .status for an HTTP status).
function createGithub({ changes = [], files = {} } = {}) {
    const calls = { requested: [], tree: 0 };
    return {
        calls,
        getRepo: async () => ({ id: REPO_ID, fullName: "Me/Demo", defaultBranch: "main", sha: LATEST_SHA }),
        compare: async () => changes,
        getTree: async () => {
            calls.tree++;
            return {
                entries: Object.keys(files).map((path) => ({ path, type: "blob", size: 100 })),
                truncated: false,
            };
        },
        getFile: async (path, sha) => {
            calls.requested.push({ path, sha });
            const value = files[path];
            if (value instanceof Error) throw value;
            if (value === undefined) throw Object.assign(new Error("GitHub 404"), { status: 404 });
            return value;
        },
    };
}

function setup({ saved = [], changes = [], files = {}, embed } = {}) {
    const store = createStore(saved);
    const github = createGithub({ changes, files });
    const logs = [];
    const deps = {
        github,
        store,
        embed: embed ?? (async (texts) => texts.map(() => [0.1, 0.2])),
        log: { info: (m) => logs.push(m), warn: (m) => logs.push(m) },
        runId: "new",
        now: () => STARTED_AT,
    };
    return { store, github, logs, deps };
}

const push = (extra = {}) => ({
    owner: "Me",
    repo: "Demo",
    before: "before-sha",
    after: "after-sha",
    forced: false,
    newBranch: false,
    ...extra,
});

const lines = (n, word = "line") => Array.from({ length: n }, (_, i) => `${word} ${i + 1}`).join("\n");
const docsFor = (store, path) => store.rows.filter((row) => row.path === path);
const savedPaths = (store) => [...new Set(store.rows.map((row) => row.path))].sort();

const PRICE_OLD = [
    { path: "price.js", startLine: 1, endLine: 100, text: "old price part 1" },
    { path: "price.js", startLine: 101, endLine: 150, text: "old price part 2" },
];
const CART = { path: "cart.js", startLine: 1, endLine: 3, text: "cart code" };

describe("runUpdate: changed files", () => {
    test("a modified file's documents are replaced, and other files are untouched", async () => {
        const { store, deps } = setup({
            saved: [...PRICE_OLD, CART],
            changes: [{ path: "price.js", status: "modified" }],
            files: { "price.js": lines(260, "new") },
        });
        const cartBefore = docsFor(store, "cart.js")[0];

        const summary = await runUpdate(push(), deps);

        const price = docsFor(store, "price.js");
        assert.deepEqual(price.map((d) => [d.startLine, d.endLine]), [[1, 100], [101, 200], [201, 260]]);
        assert.ok(price.every((d) => d.runId === "new" && d.commitSha === LATEST_SHA));
        assert.ok(price.every((d) => d.text.includes("new")));
        assert.equal(docsFor(store, "cart.js")[0], cartBefore);
        assert.deepEqual(summary, { mode: "changes", updated: 1, deleted: 0, chunks: 3, skipped: 0 });
    });

    test("new documents are saved before old ones are deleted", async () => {
        const { store, deps } = setup({
            saved: [...PRICE_OLD],
            changes: [{ path: "price.js", status: "modified" }],
            files: { "price.js": "x" },
        });

        await runUpdate(push(), deps);

        assert.deepEqual(store.calls, ["save", "deletePathBefore price.js"]);
    });

    test("an added file is saved", async () => {
        const { store, deps } = setup({
            saved: [CART],
            changes: [{ path: "src/new.js", status: "added" }],
            files: { "src/new.js": "export const n = 1;" },
        });

        await runUpdate(push(), deps);

        assert.deepEqual(savedPaths(store), ["cart.js", "src/new.js"]);
    });

    test("a deleted file's documents are removed without downloading it", async () => {
        const { store, github, deps } = setup({
            saved: [...PRICE_OLD, CART],
            changes: [{ path: "price.js", status: "removed" }],
        });

        const summary = await runUpdate(push(), deps);

        assert.deepEqual(savedPaths(store), ["cart.js"]);
        assert.equal(github.calls.requested.length, 0);
        assert.equal(summary.deleted, 1);
    });

    test("a renamed file moves to its new path", async () => {
        const { store, deps } = setup({
            saved: [...PRICE_OLD, CART],
            changes: [{ path: "pricing.js", status: "renamed", previousPath: "price.js" }],
            files: { "pricing.js": "price code" },
        });

        await runUpdate(push(), deps);

        assert.deepEqual(savedPaths(store), ["cart.js", "pricing.js"]);
    });

    test("a path renamed away and re-added in the same push keeps its new documents", async () => {
        const { store, deps } = setup({
            saved: [{ path: "a.js", startLine: 1, endLine: 1, text: "old a" }],
            changes: [
                { path: "b.js", status: "renamed", previousPath: "a.js" },
                { path: "a.js", status: "added" },
            ],
            files: { "a.js": "brand new a", "b.js": "old a, moved" },
        });

        await runUpdate(push(), deps);

        assert.deepEqual(savedPaths(store), ["a.js", "b.js"]);
        assert.ok(docsFor(store, "a.js")[0].text.includes("brand new a"));
    });

    test("files read from the branch's latest commit, not the push's commit", async () => {
        const { github, deps } = setup({
            saved: [CART],
            changes: [{ path: "cart.js", status: "modified" }],
            files: { "cart.js": "new cart" },
        });

        await runUpdate(push({ after: "older-push-sha" }), deps);

        assert.deepEqual(github.calls.requested, [{ path: "cart.js", sha: LATEST_SHA }]);
    });
});

describe("runUpdate: files that should no longer be saved", () => {
    test("a changed file of a skipped type is removed without downloading it", async () => {
        const { store, github, deps } = setup({
            saved: [CART, { path: "package-lock.json", startLine: 1, endLine: 1, text: "{}" }],
            changes: [{ path: "package-lock.json", status: "modified" }],
        });

        await runUpdate(push(), deps);

        assert.deepEqual(savedPaths(store), ["cart.js"]);
        assert.equal(github.calls.requested.length, 0);
    });

    test("a file that is now binary is removed", async () => {
        const { store, deps } = setup({
            saved: [CART, { path: "tool", startLine: 1, endLine: 1, text: "#!/bin/sh" }],
            changes: [{ path: "tool", status: "modified" }],
            files: { tool: "MZ\u0000\u0001" },
        });

        await runUpdate(push(), deps);

        assert.deepEqual(savedPaths(store), ["cart.js"]);
    });

    test("a file that grew past 100 KB is removed", async () => {
        const { store, deps } = setup({
            saved: [CART, { path: "data.js", startLine: 1, endLine: 1, text: "small" }],
            changes: [{ path: "data.js", status: "modified" }],
            files: { "data.js": "x".repeat(150 * 1024) },
        });

        await runUpdate(push(), deps);

        assert.deepEqual(savedPaths(store), ["cart.js"]);
    });

    test("a file that is now empty is removed", async () => {
        const { store, deps } = setup({
            saved: [CART, { path: "empty.js", startLine: 1, endLine: 1, text: "was here" }],
            changes: [{ path: "empty.js", status: "modified" }],
            files: { "empty.js": "\n\n" },
        });

        await runUpdate(push(), deps);

        assert.deepEqual(savedPaths(store), ["cart.js"]);
    });

    test("a file missing from the latest commit (404) is removed", async () => {
        const { store, deps } = setup({
            saved: [...PRICE_OLD, CART],
            changes: [{ path: "price.js", status: "modified" }],
        });

        await runUpdate(push(), deps);

        assert.deepEqual(savedPaths(store), ["cart.js"]);
    });
});

describe("runUpdate: failures keep the old documents", () => {
    test("a download error other than 404 keeps that file's old documents", async () => {
        const { store, deps } = setup({
            saved: [...PRICE_OLD, CART],
            changes: [
                { path: "price.js", status: "modified" },
                { path: "cart.js", status: "modified" },
            ],
            files: {
                "price.js": Object.assign(new Error("GitHub 502"), { status: 502 }),
                "cart.js": "new cart",
            },
        });

        const summary = await runUpdate(push(), deps);

        assert.deepEqual(docsFor(store, "price.js").map((d) => d.text), ["old price part 1", "old price part 2"]);
        assert.equal(docsFor(store, "cart.js")[0].text.includes("new cart"), true);
        assert.equal(summary.skipped, 1);
    });

    test("if embedding fails, nothing is saved or deleted", async () => {
        const { store, deps } = setup({
            saved: [...PRICE_OLD, CART],
            changes: [
                { path: "price.js", status: "modified" },
                { path: "cart.js", status: "removed" },
            ],
            files: { "price.js": "new price" },
            embed: async () => { throw new Error("OpenAI is down"); },
        });
        const before = structuredClone(store.rows);

        await assert.rejects(runUpdate(push(), deps), /OpenAI is down/);

        assert.deepEqual(store.rows, before);
    });

    test("a newer push's documents survive this run's cleanup", async () => {
        const { store, deps } = setup({
            saved: [...PRICE_OLD, { path: "price.js", startLine: 1, endLine: 1, text: "from a newer push", runId: "other", createdAt: 7 }],
            changes: [{ path: "price.js", status: "modified" }],
            files: { "price.js": "this run" },
        });

        await runUpdate(push(), deps);

        const texts = docsFor(store, "price.js").map((d) => d.text);
        assert.ok(texts.includes("from a newer push"));
        assert.ok(texts.some((t) => t.includes("this run")));
        assert.ok(!texts.some((t) => t.startsWith("old price")));
    });
});

describe("runUpdate: when the whole repo is re-indexed", () => {
    const fullIndexCase = (label, pushExtra, setupExtra = {}) =>
        test(label, async () => {
            const { store, github, deps } = setup({
                saved: [...PRICE_OLD, CART],
                files: { "src/a.js": "a", "src/b.js": "b" },
                ...setupExtra,
            });

            const summary = await runUpdate(push(pushExtra), deps);

            assert.equal(summary.mode, "full");
            assert.equal(github.calls.tree, 1);
            assert.deepEqual(savedPaths(store), ["src/a.js", "src/b.js"]);
            assert.ok(store.rows.every((row) => row.runId === "new"));
        });

    fullIndexCase("after a force push", { forced: true });
    fullIndexCase("when the branch was just created", { newBranch: true });
    fullIndexCase("when nothing has been saved yet", {}, { saved: [] });
    fullIndexCase("when GitHub lists 300 changed files", {}, {
        changes: Array.from({ length: 300 }, (_, i) => ({ path: `f${i}.js`, status: "modified" })),
    });
});

describe("runUpdate: the 200-file limit", () => {
    const full = Array.from({ length: 200 }, (_, i) => ({ path: `f${i}.js`, startLine: 1, endLine: 1, text: "x" }));

    test("a new file is not added when 200 files are already saved", async () => {
        const { store, logs, deps } = setup({
            saved: full,
            changes: [{ path: "extra.js", status: "added" }],
            files: { "extra.js": "extra" },
        });

        const summary = await runUpdate(push(), deps);

        assert.equal(docsFor(store, "extra.js").length, 0);
        assert.equal(summary.skipped, 1);
        assert.ok(logs.some((line) => line.includes("200-file limit")));
    });

    test("an already saved file is still updated at the limit", async () => {
        const { store, deps } = setup({
            saved: full,
            changes: [{ path: "f0.js", status: "modified" }],
            files: { "f0.js": "updated" },
        });

        await runUpdate(push(), deps);

        assert.ok(docsFor(store, "f0.js")[0].text.includes("updated"));
    });

    test("a deletion in the same push makes room for a new file", async () => {
        const { store, deps } = setup({
            saved: full,
            changes: [
                { path: "f0.js", status: "removed" },
                { path: "extra.js", status: "added" },
            ],
            files: { "extra.js": "extra" },
        });

        await runUpdate(push(), deps);

        assert.equal(docsFor(store, "extra.js").length, 1);
        assert.equal(docsFor(store, "f0.js").length, 0);
    });
});
