import mongoose, { Schema } from "mongoose";

// One piece of a file from an enabled repo, with its embedding.
const CodeChunkSchema = new Schema({
    repoId: {
        type: Number,
        required: true,
        index: true
    },

    repoFullName: {
        type: String,
        required: true,
        trim: true,
        lowercase: true,
        index: true
    },

    commitSha: {
        type: String,
        required: true
    },

    runId: {
        type: String,
        required: true
    },

    path: {
        type: String,
        required: true
    },

    startLine: {
        type: Number,
        required: true
    },

    endLine: {
        type: Number,
        required: true
    },

    text: {
        type: String,
        required: true
    },

    embedding: {
        type: [Number],
        required: true
    }
}, { timestamps: true })

// Push updates find and delete one file's documents.
CodeChunkSchema.index({ repoId: 1, path: 1 });

const CodeChunk = mongoose.models.CodeChunk || mongoose.model("CodeChunk", CodeChunkSchema);

export default CodeChunk;
