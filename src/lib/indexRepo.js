import OpenAI from "openai";
import dbConnect from "./dbconnect";
import CodeChunk from "../models/CodeChunk";
import { createGithubClient } from "./indexing/github.js";
import { runIndex } from "./indexing/runIndex.js";
import { runUpdate } from "./indexing/runUpdate.js";

export const EMBEDDING_MODEL = "text-embedding-3-small";

let openai;
function getOpenAI() {
    openai ??= new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
    return openai;
}

async function embed(texts) {
    const response = await getOpenAI().embeddings.create({
        model: EMBEDDING_MODEL,
        input: texts,
    });
    return [...response.data]
        .sort((a, b) => a.index - b.index)
        .map((item) => item.embedding);
}

const store = {
    saveChunks: (rows) => CodeChunk.insertMany(rows, { ordered: true }),
    deleteOtherRuns: (repoId, runId) => CodeChunk.deleteMany({ repoId, runId: { $ne: runId } }),
    listPaths: (repoId) => CodeChunk.distinct("path", { repoId }),
    deletePath: (repoId, path) => CodeChunk.deleteMany({ repoId, path }),
    deletePathBefore: (repoId, path, date) =>
        CodeChunk.deleteMany({ repoId, path, createdAt: { $lt: date } }),
};

// Saves an enabled repo's default branch into the codechunks collection.
export async function indexRepo({ owner, repo, accessToken }) {
    await dbConnect();
    return runIndex(
        { owner, repo },
        {
            github: createGithubClient({ owner, repo, token: accessToken }),
            embed,
            store,
            log: console,
        }
    );
}

// Replaces the saved documents of files changed by a push to the default branch.
// push: { owner, repo, before, after, forced, newBranch } from readPush() in indexing/push.js.
export async function updateRepo(push, accessToken) {
    await dbConnect();
    return runUpdate(push, {
        github: createGithubClient({ owner: push.owner, repo: push.repo, token: accessToken }),
        embed,
        store,
        log: console,
    });
}

export default indexRepo;
