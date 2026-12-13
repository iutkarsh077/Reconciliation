// Reads a GitHub push event. No imports, so it can be tested directly.

const ZERO_SHA = /^0+$/;

// True only for a push that updates the repo's default branch (not tags, other branches, or deleting it).
export function isDefaultBranchPush(body) {
    const branch = body?.repository?.default_branch;
    if (!branch || typeof body.ref !== "string") return false;
    if (body.deleted) return false;
    return body.ref === `refs/heads/${branch}`;
}

// The fields the update needs. "before" is all zeros when the branch was just created.
export function readPush(body) {
    if (!isDefaultBranchPush(body)) return null;
    return {
        owner: body.repository.owner?.login || body.repository.owner?.name,
        repo: body.repository.name,
        repoId: body.repository.id,
        repoUrl: body.repository.html_url,
        before: body.before,
        after: body.after,
        forced: Boolean(body.forced),
        newBranch: !body.before || ZERO_SHA.test(body.before),
    };
}
