import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { runIndex } from "../src/lib/indexing/runIndex.js";

const SHA = "abc1234def5678";

// Fake GitHub, OpenAI and database. Records what runIndex asked for.
function setup({ files = {}, failing = [], truncated = false, embed } = {}) {
    const calls = { requested: [], saved: [], deleted: [], logs: [] };

    const github = {
        getRepo: async () => ({ id: 42, fullName: "Me/Demo", defaultBranch: "main", sha: SHA }),
        getTree: async (sha) => {
            assert.equal(sha, SHA);
            return {
                entries: [
                    { path: "src", type: "tree" },
                    ...Object.keys(files).map((path) => ({ path, type: "blob", size: 100 })),
                ],
                truncated,
            };
        },
        getFile: async (path, sha) => {
            calls.requested.push(path);
            assert.equal(sha, SHA);
            if (failing.includes(path)) throw new Error("GitHub 404");
            return files[path];
        },
    };

    const deps = {
        github,
        embed: embed ?? (async (texts) => texts.map((_, i) => [i, 0.5, -0.5])),
        store: {
            saveChunks: async (rows) => { calls.saved.push(...rows); },
            deleteOtherRuns: async (...args) => { calls.deleted.push(args); },
        },
        log: {
            info: (...args) => calls.logs.push(args.join(" ")),
            warn: (...args) => calls.logs.push(args.join(" ")),
        },
        runId: "run-1",
    };

    return { deps, calls };
}

const run = (deps) => runIndex({ owner: "Me", repo: "Demo" }, deps);

describe("runIndex", () => {
    test("saves only indexable files, tagged with the commit and run", async () => {
        const { deps, calls } = setup({
            files: { "src/a.js": "export const a = 1;\n", "b.png": "img", "node_modules/x.js": "x" },
        });

        const summary = await run(deps);

        assert.deepEqual(calls.requested, ["src/a.js"]);
        assert.equal(calls.saved.length, 1);
        assert.deepEqual(summary, { files: 1, chunks: 1, skipped: 0 });

        const row = calls.saved[0];
        assert.equal(row.repoId, 42);
        assert.equal(row.repoFullName, "me/demo");
        assert.equal(row.commitSha, SHA);
        assert.equal(row.runId, "run-1");
        assert.equal(row.path, "src/a.js");
        assert.deepEqual([row.startLine, row.endLine], [1, 1]);
        assert.ok(row.text.includes("export const a = 1;"));
    });

    test("each saved row gets the embedding at its position", async () => {
        const long = Array.from({ length: 250 }, (_, i) => `line ${i}`).join("\n");
        const { deps, calls } = setup({ files: { "src/long.js": long, "src/short.js": "x" } });

        const summary = await run(deps);

        assert.equal(calls.saved.length, 4);
        assert.equal(summary.chunks, 4);
        calls.saved.forEach((row, i) => assert.deepEqual(row.embedding, [i, 0.5, -0.5]));
    });

    test("a file that fails to download is skipped and the rest are saved", async () => {
        const { deps, calls } = setup({
            files: { "src/a.js": "a", "src/b.js": "b" },
            failing: ["src/a.js"],
        });

        const summary = await run(deps);

        assert.deepEqual(calls.saved.map((r) => r.path), ["src/b.js"]);
        assert.deepEqual(summary, { files: 1, chunks: 1, skipped: 1 });
    });

    test("a downloaded file with a null character is skipped", async () => {
        const { deps, calls } = setup({ files: { "src/tool": "MZ\u0000\u0002", "src/ok.c": "int x;" } });

        const summary = await run(deps);

        assert.deepEqual(calls.saved.map((r) => r.path), ["src/ok.c"]);
        assert.equal(summary.skipped, 1);
    });

    test("if embedding fails, the error is passed up and old rows are kept", async () => {
        const { deps, calls } = setup({
            files: { "src/a.js": "a" },
            embed: async () => { throw new Error("OpenAI is down"); },
        });

        await assert.rejects(run(deps), /OpenAI is down/);
        assert.equal(calls.deleted.length, 0);
        assert.equal(calls.saved.length, 0);
    });

    test("a wrong number of embeddings is an error", async () => {
        const { deps, calls } = setup({
            files: { "src/a.js": "a", "src/b.js": "b" },
            embed: async () => [[1, 2]],
        });

        await assert.rejects(run(deps), /Expected 2 embeddings, got 1/);
        assert.equal(calls.deleted.length, 0);
    });

    test("other runs are deleted once, after saving, with the repo id and run id", async () => {
        const { deps, calls } = setup({ files: { "src/a.js": "a" } });

        await run(deps);

        assert.deepEqual(calls.deleted, [[42, "run-1"]]);
    });

    test("a repo with nothing to index still clears older runs", async () => {
        const { deps, calls } = setup({ files: { "logo.png": "img" } });

        const summary = await run(deps);

        assert.deepEqual(summary, { files: 0, chunks: 0, skipped: 0 });
        assert.deepEqual(calls.deleted, [[42, "run-1"]]);
    });

    test("a partial file list from GitHub is logged", async () => {
        const { deps, calls } = setup({ files: { "src/a.js": "a" }, truncated: true });

        await run(deps);

        assert.ok(calls.logs.some((line) => line.includes("partial file list")));
    });

    test("creates its own run id when none is given", async () => {
        const { deps, calls } = setup({ files: { "src/a.js": "a" } });
        delete deps.runId;

        await run(deps);

        assert.match(calls.saved[0].runId, /^[0-9a-f-]{36}$/);
        assert.equal(calls.deleted[0][1], calls.saved[0].runId);
    });
});
