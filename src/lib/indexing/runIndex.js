// The indexing steps, with GitHub, OpenAI and the database passed in.
// Real services are connected in src/lib/indexRepo.js; tests pass fakes.

import { pickFiles, looksBinary, splitIntoChunks, makeBatches } from "./files.js";

const DOWNLOAD_CONCURRENCY = 10;

/**
 * deps:
 *   github: { getRepo(), getTree(sha), getFile(path, sha) }
 *   embed(texts): Promise<number[][]>, same order as texts
 *   store: { saveChunks(rows), deleteOtherRuns(repoId, runId) }
 *   log:   { info, warn }
 *   runId: optional, for tests
 */
export async function runIndex({ owner, repo }, deps) {
    const { github, embed, store, log = console } = deps;
    const runId = deps.runId ?? globalThis.crypto.randomUUID();
    const name = `${owner}/${repo}`;

    const info = await github.getRepo();
    const tree = await github.getTree(info.sha);

    if (tree.truncated) {
        log.warn(`[index] ${name}: GitHub returned a partial file list; indexing what was returned`);
    }

    const picked = pickFiles(tree.entries);
    const chunks = [];
    let files = 0;
    let skipped = 0;

    for (let i = 0; i < picked.length; i += DOWNLOAD_CONCURRENCY) {
        const group = picked.slice(i, i + DOWNLOAD_CONCURRENCY);
        const results = await Promise.allSettled(group.map((file) => github.getFile(file.path, info.sha)));

        results.forEach((result, j) => {
            if (result.status !== "fulfilled" || looksBinary(result.value)) {
                skipped++;
                return;
            }
            const pieces = splitIntoChunks(group[j].path, result.value);
            if (pieces.length) {
                files++;
                chunks.push(...pieces);
            }
        });
    }

    let saved = 0;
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
        saved += batch.length;
    }

    // Only after every batch is saved, so a failed run keeps the previous copy.
    await store.deleteOtherRuns(info.id, runId);

    const summary = { files, chunks: saved, skipped };
    log.info(
        `[index] ${name}@${info.sha.slice(0, 7)}: ${files} files, ${saved} pieces saved, ${skipped} skipped`
    );
    return summary;
}
