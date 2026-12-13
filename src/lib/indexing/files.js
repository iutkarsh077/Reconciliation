// Pure helpers for choosing and splitting a repo's files before embedding.
// No imports, so Node's test runner can load this file directly (see tests/).

export const MAX_FILE_BYTES = 100 * 1024;
export const MAX_CHUNK_LINES = 100;
export const MAX_CHUNK_CHARS = 6000;
export const BATCH_MAX_ITEMS = 100;
export const BATCH_MAX_CHARS = 200000;
export const DEFAULT_FILE_LIMIT = 200;

// Downloaded, generated or tool folders. Matched against any folder in the path.
const SKIP_DIRS = new Set([
    "node_modules", "bower_components", "vendor", "venv", ".venv",
    "dist", "build", "out", ".next", ".nuxt", "target", "coverage",
    ".git", "__pycache__", ".gradle", ".idea",
]);

const LOCKFILES = new Set([
    "package-lock.json", "yarn.lock", "pnpm-lock.yaml", "bun.lockb", "bun.lock",
    "cargo.lock", "poetry.lock", "pipfile.lock", "composer.lock", "gemfile.lock",
    "go.sum", "packages.lock.json",
]);

// Files that are not useful as text: binaries, media, archives, fonts, data dumps, source maps.
const SKIP_EXTENSIONS = new Set([
    ".exe", ".dll", ".so", ".dylib", ".bin", ".o", ".a", ".lib", ".class", ".jar", ".war",
    ".pyc", ".pyo", ".wasm", ".out", ".obj", ".pdb",
    ".png", ".jpg", ".jpeg", ".gif", ".bmp", ".ico", ".webp", ".avif", ".tiff", ".psd",
    ".mp3", ".mp4", ".wav", ".ogg", ".mov", ".avi", ".webm", ".flac",
    ".zip", ".tar", ".gz", ".tgz", ".rar", ".7z", ".bz2", ".xz",
    ".pdf", ".doc", ".docx", ".xls", ".xlsx", ".ppt", ".pptx",
    ".ttf", ".otf", ".woff", ".woff2", ".eot",
    ".db", ".sqlite", ".sqlite3", ".parquet", ".pkl", ".npy", ".h5",
    ".map", ".lock",
    // secrets
    ".pem", ".key", ".p12", ".pfx", ".jks", ".keystore",
]);

// Folders whose files are indexed first when a repo has more files than the limit.
const SOURCE_DIRS = new Set(["src", "app", "lib", "pkg", "cmd", "server", "api"]);

function extensionOf(name) {
    const dot = name.lastIndexOf(".");
    return dot > 0 ? name.slice(dot) : "";
}

export function shouldIndexFile(path, size = 0) {
    if (typeof path !== "string" || !path) return false;
    if (size > MAX_FILE_BYTES) return false;

    const parts = path.toLowerCase().split("/");
    const name = parts[parts.length - 1];
    const folders = parts.slice(0, -1);

    if (folders.some((folder) => SKIP_DIRS.has(folder))) return false;
    if (LOCKFILES.has(name)) return false;
    if (name === ".env" || name.startsWith(".env.")) return false;
    if (name.endsWith(".min.js") || name.endsWith(".min.css")) return false;
    if (SKIP_EXTENSIONS.has(extensionOf(name))) return false;

    return true;
}

// tree: entries from GitHub's git/trees API ({ path, type, size }).
export function pickFiles(tree, limit = DEFAULT_FILE_LIMIT) {
    const isSource = (path) =>
        path.toLowerCase().split("/").slice(0, -1).some((folder) => SOURCE_DIRS.has(folder));

    return (tree || [])
        .filter((entry) => entry?.type === "blob" && shouldIndexFile(entry.path, entry.size ?? 0))
        .map((entry, order) => ({ entry, order, source: isSource(entry.path) }))
        .sort((a, b) => (a.source === b.source ? a.order - b.order : a.source ? -1 : 1))
        .slice(0, limit)
        .map(({ entry }) => entry);
}

export function looksBinary(text) {
    return typeof text !== "string" || text.includes("\u0000");
}

// Splits a file into pieces of at most MAX_CHUNK_LINES lines and MAX_CHUNK_CHARS characters
// of code. A single longer line is cut. Each piece's text starts with a header naming the
// file and lines, so the embedding knows where the code lives.
export function splitIntoChunks(path, text) {
    if (typeof text !== "string" || !text.trim()) return [];

    const lines = text.split(/\r?\n/);
    if (lines[lines.length - 1] === "") lines.pop();

    const chunks = [];
    let index = 0;

    while (index < lines.length) {
        const start = index;
        const body = [];
        let chars = 0;

        while (index < lines.length && body.length < MAX_CHUNK_LINES) {
            const line = lines[index].slice(0, MAX_CHUNK_CHARS);
            const added = line.length + (body.length ? 1 : 0);
            if (body.length && chars + added > MAX_CHUNK_CHARS) break;
            body.push(line);
            chars += added;
            index++;
        }

        const code = body.join("\n");
        if (code.trim()) {
            const startLine = start + 1;
            const endLine = index;
            chunks.push({
                path,
                startLine,
                endLine,
                text: `// File: ${path} (lines ${startLine}-${endLine})\n${code}`,
            });
        }
    }

    return chunks;
}

// Groups chunks so each embeddings request stays well under OpenAI's per-request limits.
export function makeBatches(chunks) {
    const batches = [];
    let current = [];
    let chars = 0;

    for (const chunk of chunks || []) {
        const size = chunk.text.length;
        if (current.length && (current.length >= BATCH_MAX_ITEMS || chars + size > BATCH_MAX_CHARS)) {
            batches.push(current);
            current = [];
            chars = 0;
        }
        current.push(chunk);
        chars += size;
    }

    if (current.length) batches.push(current);
    return batches;
}
