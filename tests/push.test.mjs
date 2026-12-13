import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { isDefaultBranchPush, readPush } from "../src/lib/indexing/push.js";

const event = (extra = {}) => ({
    ref: "refs/heads/main",
    before: "aaa111",
    after: "bbb222",
    forced: false,
    deleted: false,
    repository: {
        id: 99,
        name: "demo",
        html_url: "https://github.com/me/demo",
        default_branch: "main",
        owner: { login: "me", name: "me" },
    },
    ...extra,
});

describe("isDefaultBranchPush", () => {
    test("true for a push to the default branch", () => assert.equal(isDefaultBranchPush(event()), true));
    test("false for another branch", () => assert.equal(isDefaultBranchPush(event({ ref: "refs/heads/feature" })), false));
    test("false for a tag with the branch's name", () => assert.equal(isDefaultBranchPush(event({ ref: "refs/tags/main" })), false));
    test("false when the branch is deleted", () => assert.equal(isDefaultBranchPush(event({ deleted: true })), false));
    test("false for a missing body", () => assert.equal(isDefaultBranchPush(undefined), false));

    test("works when the default branch isn't called main", () => {
        const body = event({ ref: "refs/heads/master" });
        body.repository.default_branch = "master";
        assert.equal(isDefaultBranchPush(body), true);
    });
});

describe("readPush", () => {
    test("returns the fields the update needs", () => {
        assert.deepEqual(readPush(event()), {
            owner: "me",
            repo: "demo",
            repoId: 99,
            repoUrl: "https://github.com/me/demo",
            before: "aaa111",
            after: "bbb222",
            forced: false,
            newBranch: false,
        });
    });

    test("marks a force push", () => assert.equal(readPush(event({ forced: true })).forced, true));

    test("marks a newly created branch", () => {
        assert.equal(readPush(event({ before: "0000000000000000000000000000000000000000" })).newBranch, true);
    });

    test("returns null for pushes it should ignore", () => {
        assert.equal(readPush(event({ ref: "refs/heads/feature" })), null);
    });
});
