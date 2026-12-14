// Finds saved code related to a pull request's changes, with OpenAI and the database passed in.
// Real services are connected in src/lib/indexRepo.js; tests pass fakes.

export const MAX_SEARCH_FILES = 10;
export const RESULTS_PER_FILE = 5;
export const NUM_CANDIDATES = 100;
export const MAX_RELATED_CHARS = 24000;
// Keeps each query well under the embedding model's input limit.
export const MAX_QUERY_CHARS = 8000;

/**
 * files: GitHub's PR files list: [{ filename, previous_filename?, status, patch? }]
 * deps:
 *   hasCode(repoId): Promise<boolean>, whether anything is saved for the repo
 *   embed(texts): Promise<number[][]>, same order as texts
 *   search(vector, { repoId, excludePaths, limit, numCandidates }):
 *       Promise<[{ path, startLine, endLine, text, score }]>
 *   log: { info, warn }
 * Returns { pieces, searched }. Throws if embed or search fails.
 */
export async function findRelatedCode({ name = "", repoId, files }, deps) {
    const { hasCode, embed, search, log = console } = deps;

    // The saved copy of a changed file is the old version: never return it.
    const excludePaths = [
        ...new Set(files.flatMap((file) => [file.filename, file.previous_filename].filter(Boolean))),
    ];

    const toSearch = files
        .filter((file) => file.status !== "removed" && file.patch)
        .slice(0, MAX_SEARCH_FILES);

    if (!toSearch.length || !(await hasCode(repoId))) {
        return { pieces: [], searched: 0 };
    }

    const queries = toSearch.map((file) =>
        `File: ${file.filename}\n${file.patch}`.slice(0, MAX_QUERY_CHARS)
    );
    const vectors = await embed(queries);
    if (!Array.isArray(vectors) || vectors.length !== queries.length) {
        throw new Error(`Expected ${queries.length} embeddings, got ${vectors?.length}`);
    }

    const results = await Promise.all(
        vectors.map((vector) =>
            search(vector, { repoId, excludePaths, limit: RESULTS_PER_FILE, numCandidates: NUM_CANDIDATES })
        )
    );

    const pieces = mergePieces(results.flat(), excludePaths);
    log.info(`[related] ${name}: ${pieces.length} pieces from ${toSearch.length} files`);
    return { pieces, searched: toSearch.length };
}

// Keeps each piece once (best score), closest first, within maxChars of text.
export function mergePieces(found, excludePaths = [], maxChars = MAX_RELATED_CHARS) {
    const excluded = new Set(excludePaths);
    const best = new Map();

    for (const piece of found) {
        if (!piece?.text || excluded.has(piece.path)) continue;
        const key = `${piece.path}:${piece.startLine}`;
        const seen = best.get(key);
        if (!seen || piece.score > seen.score) best.set(key, piece);
    }

    const kept = [];
    let total = 0;
    for (const piece of [...best.values()].sort((a, b) => b.score - a.score)) {
        if (total + piece.text.length > maxChars) continue;
        kept.push(piece);
        total += piece.text.length;
    }
    return kept;
}

// Text for the prompt. Each piece already starts with "// File: <path> (lines a-b)".
export function formatRelated(pieces) {
    return pieces.map((piece) => "```\n" + piece.text + "\n```").join("\n\n");
}
