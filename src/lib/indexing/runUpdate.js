// Updates the saved code after a push: replaces changed files' documents and removes deleted ones.
// Real services are connected in src/lib/indexRepo.js; tests pass fakes.

import {
    shouldIndexFile,
    looksBinary,
    splitIntoChunks,
    makeBatches,
    DEFAULT_FILE_LIMIT,
} from "./files.js";
import { runIndex } from "./runIndex.js";

const DOWNLOAD_CONCURRENCY = 10;
const COMPARE_FILE_LIMIT = 300;

/**
 * push: { owner, repo, before, after, forced, newBranch }
 * deps: same as runIndex, plus
 *   github.compare(before, after) ──► [{ path, status, previousPath }]
 *   store.listPaths(repoId), store.deletePath(repoId, path), store.deletePathBefore(repoId, path, date)
 *   now(): optional clock, for tests
 */
export async function runUpdate(push, deps) {
    const { owner, repo, before, after, forced, newBranch } = push;
    const { github, embed, store, log = console } = deps;
    const runId = deps.runId ?? globalThis.crypto.randomUUID();
    const startedAt = deps.now ? deps.now() : new Date();
    const name = `${owner}/${repo}`;

    const fullIndex = async (reason) => {
        log.info(`[update] ${name}: ${reason}, re-indexing the whole repo`);
        const summary = await runIndex({ owner, repo }, { ...deps, runId });
        return { mode: "full", ...summary };
    };

    if (forced) return fullIndex("forced push");
    if (newBranch) return fullIndex("new branch");

    // Latest commit of the default branch: files are read from here, so an older push
    // that arrives late can't bring back old code.
    const info = await github.getRepo();
    const savedPaths = new Set(await store.listPaths(info.id));
    if (savedPaths.size === 0) return fullIndex("nothing saved yet");

    const changes = await github.compare(before, after);
    if (changes.length >= COMPARE_FILE_LIMIT) return fullIndex("too many changed files to list");

    const toDelete = new Set();
    const toDownload = [];

    for (const change of changes) {
        if (change.status === "renamed" && change.previousPath) toDelete.add(change.previousPath);
        if (change.status === "removed") {
            toDelete.add(change.path);
        } else if (!shouldIndexFile(change.path, 0)) {
            toDelete.add(change.path); // a skipped type, such as a binary or lockfile
        } else {
            toDownload.push(change.path);
        }
    }

    for (const path of toDelete) savedPaths.delete(path);

    const chunks = [];
    const replaced = new Set();
    let skipped = 0;

    for (let i = 0; i < toDownload.length; i += DOWNLOAD_CONCURRENCY) {
        const group = toDownload.slice(i, i + DOWNLOAD_CONCURRENCY);
        const results = await Promise.allSettled(group.map((path) => github.getFile(path, info.sha)));

        results.forEach((result, j) => {
            const path = group[j];

            if (result.status !== "fulfilled") {
                if (result.reason?.status === 404) {
                    toDelete.add(path); // gone in the latest commit
                    savedPaths.delete(path);
                } else {
                    skipped++; // keep the old documents
                }
                return;
            }

            const text = result.value;
            const bytes = typeof text === "string" ? new TextEncoder().encode(text).length : 0;
            const pieces = looksBinary(text) || !shouldIndexFile(path, bytes) ? [] : splitIntoChunks(path, text);

            if (!pieces.length) {
                toDelete.add(path);
                savedPaths.delete(path);
                return;
            }

            if (!savedPaths.has(path) && savedPaths.size >= DEFAULT_FILE_LIMIT) {
                log.warn(`[update] ${name}: ${DEFAULT_FILE_LIMIT}-file limit reached, not adding ${path}`);
                skipped++;
                return;
            }

            savedPaths.add(path);
            replaced.add(path);
            chunks.push(...pieces);
        });
    }

    // Save every new document first. If anything fails, nothing is deleted.
    for (const batch of makeBatches(chunks)) {
        const vectors = await embed(batch.map((chunk) => chunk.text));
        if (!Array.isArray(vectors) || vectors.length !== batch.length) {
            throw new Error(`Expected ${batch.length} embeddings, got ${vectors?.length}`);
        }
        await store.saveChunks(
            batch.map((chunk, k) => ({
                repoId: info.id,
                repoFullName: info.fullName.toLowerCase(),
                commitSha: info.sha,
                runId,
                path: chunk.path,
                startLine: chunk.startLine,
                endLine: chunk.endLine,
                text: chunk.text,
                embedding: vectors[k],
            }))
        );
    }

    // A path both renamed away and re-added in one push keeps its new documents.
    for (const path of replaced) toDelete.delete(path);

    // Older documents for replaced files: anything saved before this run started.
    // A push running at the same time keeps its own newer documents.
    for (const path of replaced) await store.deletePathBefore(info.id, path, startedAt);
    for (const path of toDelete) await store.deletePath(info.id, path);

    const summary = { mode: "changes", updated: replaced.size, deleted: toDelete.size, chunks: chunks.length, skipped };
    log.info(
        `[update] ${name}@${info.sha.slice(0, 7)}: ${replaced.size} files updated, ${toDelete.size} removed, ${skipped} skipped`
    );
    return summary;
}
