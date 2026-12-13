import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
    shouldIndexFile,
    pickFiles,
    looksBinary,
    splitIntoChunks,
    makeBatches,
    MAX_CHUNK_CHARS,
    BATCH_MAX_CHARS,
} from "../src/lib/indexing/files.js";

const bodyOf = (chunk) => chunk.text.slice(chunk.text.indexOf("\n") + 1);
const blob = (path, size = 100) => ({ path, type: "blob", size });

describe("shouldIndexFile", () => {
    for (const path of ["src/a.py", "main.go", "App.tsx", "x.cpp", "README.md", "src/lib/Utils.Kt", ".gitignore", "Dockerfile"]) {
        test(`keeps ${path}`, () => assert.equal(shouldIndexFile(path, 1000), true));
    }

    for (const path of [
        "a.exe", "logo.png", "LOGO.PNG", "node_modules/x.js", "packages/web/node_modules/y.js",
        "vendor/x.go", "dist/app.js", "package-lock.json", "yarn.lock", "Cargo.lock",
        ".env", ".env.local", "config/.env.production", "key.pem", "certs/server.key",
        "app.min.js", "style.min.css", "bundle.js.map",
    ]) {
        test(`skips ${path}`, () => assert.equal(shouldIndexFile(path, 1000), false));
    }

    test("skips files over 100 KB", () => assert.equal(shouldIndexFile("src/big.js", 200 * 1024), false));
    test("keeps a file of exactly 100 KB", () => assert.equal(shouldIndexFile("src/edge.js", 100 * 1024), true));
    test("rejects an empty path", () => assert.equal(shouldIndexFile("", 10), false));
});

describe("pickFiles", () => {
    test("drops folders and skipped files", () => {
        const picked = pickFiles([
            { path: "src", type: "tree" },
            blob("src/a.js"),
            blob("a.exe"),
            blob("node_modules/x.js"),
        ]);
        assert.deepEqual(picked.map((f) => f.path), ["src/a.js"]);
    });

    test("keeps at most the limit", () => {
        const tree = Array.from({ length: 300 }, (_, i) => blob(`file${i}.js`));
        assert.equal(pickFiles(tree).length, 200);
        assert.equal(pickFiles(tree, 5).length, 5);
    });

    test("puts source folders first and otherwise keeps the order", () => {
        const picked = pickFiles([blob("docs/a.md"), blob("README.md"), blob("src/b.js"), blob("packages/x/lib/c.ts")]);
        assert.deepEqual(picked.map((f) => f.path), ["src/b.js", "packages/x/lib/c.ts", "docs/a.md", "README.md"]);
    });

    test("handles a missing tree", () => assert.deepEqual(pickFiles(undefined), []));
});

describe("looksBinary", () => {
    test("true when text has a null character", () => assert.equal(looksBinary("MZ\u0000\u0001"), true));
    test("false for normal code", () => assert.equal(looksBinary("int main() { return 0; }\n"), false));
    test("true for non-text values", () => assert.equal(looksBinary(undefined), true));
});

describe("splitIntoChunks", () => {
    const lines = (n) => Array.from({ length: n }, (_, i) => `line ${i + 1}`).join("\n");

    test("a 250-line file gives 3 pieces with the right line ranges", () => {
        const chunks = splitIntoChunks("src/a.js", lines(250));
        assert.deepEqual(
            chunks.map((c) => [c.startLine, c.endLine]),
            [[1, 100], [101, 200], [201, 250]]
        );
        assert.equal(bodyOf(chunks[0]).split("\n")[0], "line 1");
        assert.equal(bodyOf(chunks[2]).split("\n").at(-1), "line 250");
    });

    test("a trailing newline does not add a line", () => {
        const chunks = splitIntoChunks("src/a.js", lines(250) + "\n");
        assert.equal(chunks.at(-1).endLine, 250);
    });

    test("Windows line endings are handled", () => {
        const chunks = splitIntoChunks("a.js", "a\r\nb\r\nc");
        assert.equal(bodyOf(chunks[0]), "a\nb\nc");
    });

    test("a single 20,000-character line is cut to the character limit", () => {
        const chunks = splitIntoChunks("data.js", "x".repeat(20000));
        assert.equal(chunks.length, 1);
        assert.equal(bodyOf(chunks[0]).length, MAX_CHUNK_CHARS);
    });

    test("long lines split a piece before 100 lines", () => {
        const text = Array.from({ length: 100 }, () => "y".repeat(100)).join("\n");
        const chunks = splitIntoChunks("wide.js", text);
        assert.ok(chunks.length > 1);
        for (const chunk of chunks) assert.ok(bodyOf(chunk).length <= MAX_CHUNK_CHARS);
        assert.equal(chunks.at(-1).endLine, 100);
    });

    test("every piece starts with its path and lines", () => {
        for (const chunk of splitIntoChunks("src/cart.js", lines(150))) {
            assert.ok(chunk.text.startsWith(`// File: src/cart.js (lines ${chunk.startLine}-${chunk.endLine})\n`));
            assert.equal(chunk.path, "src/cart.js");
        }
    });

    test("empty or blank files give no pieces", () => {
        assert.deepEqual(splitIntoChunks("a.js", ""), []);
        assert.deepEqual(splitIntoChunks("a.js", "  \n\n\t\n"), []);
    });
});

describe("makeBatches", () => {
    const piece = (size) => ({ text: "z".repeat(size) });

    test("250 small pieces give batches of 100, 100 and 50", () => {
        const batches = makeBatches(Array.from({ length: 250 }, () => piece(10)));
        assert.deepEqual(batches.map((b) => b.length), [100, 100, 50]);
    });

    test("large pieces are split by the character limit", () => {
        const batches = makeBatches(Array.from({ length: 50 }, () => piece(6000)));
        assert.equal(batches.flat().length, 50);
        for (const batch of batches) {
            assert.ok(batch.length > 0);
            assert.ok(batch.reduce((sum, c) => sum + c.text.length, 0) <= BATCH_MAX_CHARS);
        }
        assert.ok(batches.length >= 2);
    });

    test("no pieces gives no batches", () => assert.deepEqual(makeBatches([]), []));
});
