import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
    findRelatedCode,
    mergePieces,
    formatRelated,
    MAX_SEARCH_FILES,
    RESULTS_PER_FILE,
    NUM_CANDIDATES,
    MAX_QUERY_CHARS,
} from "../src/lib/indexing/related.js";

const quiet = { info() {}, warn() {} };

const piece = (path, startLine, score, text = `// File: ${path} (lines ${startLine}-${startLine + 9})\ncode`) => ({
    path,
    startLine,
    endLine: startLine + 9,
    text,
    score,
});

// Fakes that record what they were asked.
function fakes({ results = [], saved = true, embedFails = false } = {}) {
    const calls = { embed: [], search: [], hasCode: [] };
    let next = 0;
    return {
        calls,
        deps: {
            log: quiet,
            hasCode: async (repoId) => {
                calls.hasCode.push(repoId);
                return saved;
            },
            embed: async (texts) => {
                calls.embed.push(texts);
                if (embedFails) throw new Error("OpenAI down");
                return texts.map((_, i) => [i, 0.5]);
            },
            search: async (vector, options) => {
                calls.search.push({ vector, options });
                return results[next++] ?? [];
            },
        },
    };
}

const changed = (filename, extra = {}) => ({ filename, status: "modified", patch: `@@ ${filename} @@\n+x`, ...extra });

describe("findRelatedCode", () => {
    test("searches this repo and excludes the changed files", async () => {
        const { deps, calls } = fakes({ results: [[piece("src/price.js", 1, 0.9)]] });
        const { pieces } = await findRelatedCode({ repoId: 111, files: [changed("src/cart.js")] }, deps);

        assert.equal(calls.search.length, 1);
        assert.deepEqual(calls.search[0].options, {
            repoId: 111,
            excludePaths: ["src/cart.js"],
            limit: RESULTS_PER_FILE,
            numCandidates: NUM_CANDIDATES,
        });
        assert.deepEqual(pieces.map((p) => p.path), ["src/price.js"]);
    });

    test("query is the file name plus its patch", async () => {
        const { deps, calls } = fakes();
        await findRelatedCode({ repoId: 1, files: [changed("a.js", { patch: "+total" })] }, deps);
        assert.deepEqual(calls.embed, [["File: a.js\n+total"]]);
    });

    test("long patches are cut to the query limit", async () => {
        const { deps, calls } = fakes();
        await findRelatedCode({ repoId: 1, files: [changed("a.js", { patch: "x".repeat(20000) })] }, deps);
        assert.equal(calls.embed[0][0].length, MAX_QUERY_CHARS);
    });

    test("renamed (old and new name) and deleted files are excluded", async () => {
        const { deps, calls } = fakes();
        await findRelatedCode(
            {
                repoId: 1,
                files: [
                    changed("new.js", { status: "renamed", previous_filename: "old.js" }),
                    { filename: "gone.js", status: "removed" },
                ],
            },
            deps
        );
        assert.deepEqual(calls.search[0].options.excludePaths, ["new.js", "old.js", "gone.js"]);
    });

    test("deleted files and files without a patch are not searched", async () => {
        const { deps, calls } = fakes();
        await findRelatedCode(
            {
                repoId: 1,
                files: [
                    { filename: "gone.js", status: "removed", patch: "-x" },
                    { filename: "logo.png", status: "added" },
                    changed("a.js"),
                ],
            },
            deps
        );
        assert.equal(calls.embed[0].length, 1);
        assert.match(calls.embed[0][0], /^File: a\.js/);
    });

    test("a changed file is never returned, even if the search returns it", async () => {
        const { deps } = fakes({ results: [[piece("src/cart.js", 1, 0.99), piece("src/price.js", 1, 0.8)]] });
        const { pieces } = await findRelatedCode({ repoId: 1, files: [changed("src/cart.js")] }, deps);
        assert.deepEqual(pieces.map((p) => p.path), ["src/price.js"]);
    });

    test("at most 10 files are searched, with one embeddings request", async () => {
        const { deps, calls } = fakes();
        const files = Array.from({ length: 15 }, (_, i) => changed(`f${i}.js`));
        const { searched } = await findRelatedCode({ repoId: 1, files }, deps);

        assert.equal(searched, MAX_SEARCH_FILES);
        assert.equal(calls.embed.length, 1);
        assert.equal(calls.embed[0].length, MAX_SEARCH_FILES);
        assert.equal(calls.search.length, MAX_SEARCH_FILES);
        // All 15 are still excluded, including the ones not searched.
        assert.equal(calls.search[0].options.excludePaths.length, 15);
    });

    test("each file's vector goes to its own search", async () => {
        const { deps, calls } = fakes();
        await findRelatedCode({ repoId: 1, files: [changed("a.js"), changed("b.js")] }, deps);
        assert.deepEqual(calls.search.map((c) => c.vector), [[0, 0.5], [1, 0.5]]);
    });

    test("nothing saved for the repo: no OpenAI call, empty result", async () => {
        const { deps, calls } = fakes({ saved: false });
        const result = await findRelatedCode({ repoId: 7, files: [changed("a.js")] }, deps);
        assert.deepEqual(result, { pieces: [], searched: 0 });
        assert.deepEqual(calls.hasCode, [7]);
        assert.equal(calls.embed.length, 0);
    });

    test("nothing to search: no database or OpenAI call", async () => {
        const { deps, calls } = fakes();
        const result = await findRelatedCode({ repoId: 1, files: [{ filename: "x.js", status: "removed" }] }, deps);
        assert.deepEqual(result, { pieces: [], searched: 0 });
        assert.equal(calls.hasCode.length, 0);
        assert.equal(calls.embed.length, 0);
    });

    test("an OpenAI failure is thrown so the route can review without related code", async () => {
        const { deps, calls } = fakes({ embedFails: true });
        await assert.rejects(findRelatedCode({ repoId: 1, files: [changed("a.js")] }, deps), /OpenAI down/);
        assert.equal(calls.search.length, 0);
    });

    test("a wrong number of embeddings is an error", async () => {
        const { deps } = fakes();
        deps.embed = async () => [[1]];
        await assert.rejects(
            findRelatedCode({ repoId: 1, files: [changed("a.js"), changed("b.js")] }, deps),
            /Expected 2 embeddings, got 1/
        );
    });

    test("empty search results give no pieces", async () => {
        const { deps } = fakes({ results: [[]] });
        const { pieces } = await findRelatedCode({ repoId: 1, files: [changed("a.js")] }, deps);
        assert.deepEqual(pieces, []);
        assert.equal(formatRelated(pieces), "");
    });
});

describe("mergePieces", () => {
    test("a piece found twice is kept once, with its best score", () => {
        const merged = mergePieces([piece("p.js", 1, 0.6), piece("q.js", 1, 0.7), piece("p.js", 1, 0.9)]);
        assert.deepEqual(merged.map((p) => [p.path, p.score]), [["p.js", 0.9], ["q.js", 0.7]]);
    });

    test("different pieces of the same file are both kept", () => {
        const merged = mergePieces([piece("p.js", 1, 0.8), piece("p.js", 101, 0.7)]);
        assert.equal(merged.length, 2);
    });

    test("closest first", () => {
        const merged = mergePieces([piece("a.js", 1, 0.2), piece("b.js", 1, 0.9), piece("c.js", 1, 0.5)]);
        assert.deepEqual(merged.map((p) => p.path), ["b.js", "c.js", "a.js"]);
    });

    test("stays within the character limit, skipping pieces that don't fit", () => {
        const merged = mergePieces(
            [
                piece("a.js", 1, 0.9, "a".repeat(60)),
                piece("big.js", 1, 0.8, "b".repeat(50)),
                piece("c.js", 1, 0.7, "c".repeat(30)),
            ],
            [],
            100
        );
        assert.deepEqual(merged.map((p) => p.path), ["a.js", "c.js"]);
        assert.ok(merged.reduce((n, p) => n + p.text.length, 0) <= 100);
    });

    test("excluded paths and empty pieces are dropped", () => {
        const merged = mergePieces([piece("x.js", 1, 0.9), piece("y.js", 1, 0.8, "")], ["x.js"]);
        assert.deepEqual(merged, []);
    });
});

describe("formatRelated", () => {
    test("each piece in its own code block", () => {
        assert.equal(
            formatRelated([{ text: "// File: a.js (lines 1-2)\nx" }, { text: "// File: b.js (lines 1-1)\ny" }]),
            "```\n// File: a.js (lines 1-2)\nx\n```\n\n```\n// File: b.js (lines 1-1)\ny\n```"
        );
    });
});
