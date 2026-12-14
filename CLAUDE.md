@AGENTS.md

# AI Code Review

A Next.js app that reviews GitHub pull requests with OpenAI. A user signs in with GitHub, turns reviews on for a repository, and each pull request into the default branch gets a review comment.

## Commands

```bash
npm run dev     # local server
npm run build   # production build
npm run lint
npm test        # Node's built-in test runner, files in tests/
```

Tests cover only the indexing code in `src/lib/indexing/`, using fakes, with no network or database. Files there must not import anything without a file extension (such as `./dbconnect`), or Node can't load them in tests. Code that needs Next.js, Mongoose or OpenAI goes in `src/lib/indexRepo.js`.

## Stack

- Next.js 16 (App Router, `src/`), React 19, with `cacheComponents`, `partialPrefetching` and `reactCompiler` enabled
- Tailwind CSS 4, Redux Toolkit
- MongoDB (Atlas) through Mongoose
- OpenAI chat completions (reviews) and `text-embedding-3-small` (indexing)
- Deployed on Vercel (Hobby plan, Fluid compute, 300 s function limit)

## Environment variables

| Name | Used for |
|---|---|
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | GitHub OAuth App |
| `NEXT_PUBLIC_APP_URL` | OAuth redirect URL, sitemap, robots |
| `GITHUB_WEBHOOK_URL` | Address GitHub sends events to |
| `GITHUB_WEBHOOK_SECRET` | Signs and verifies webhook events |
| `MONGO_URI` | Database |
| `OPENAI_API_KEY` | Reviews and embeddings |
| `OPENAI_MODEL` | Optional. Defaults to `gpt-5.4-mini` |
| `NODE_ENV` | Makes cookies `secure` in production |

`README.md` lists `GITHUB_REDIRECT_URI`, but the code does not read it.

## Overall data flow

```
Browser ──► /login ──► GitHub OAuth ──► callback ──► AIUser saved, cookie set
   │
   ▼
Dashboard (/) ──► list repos ──► toggle on ──► webhook created, SubscribedRepository saved
                                                   └─► (after response) code + embeddings saved to codechunks

Pull request ──► GitHub ──► /api/github/webhook ──► diff + files ──► OpenAI ──► PR comment

Push to default branch ──► /api/github/webhook ──► (after response) changed files' documents replaced
```

## Database

`AIUser` (`src/models/User.js`): `name`, `email`, `avatar`, `githubId`, `githubUsername`, `githubAccessToken`, `githubRefreshToken`.

`SubscribedRepository` (`src/models/SubscribedRepo.js`): `repoName`, `repoUrl`, `repoId` (string), `owner` (ref to `AIUser`), `hookId` (number).

`CodeChunk` (`src/models/CodeChunk.js`, collection `codechunks`): one piece of a file from an enabled repo. `repoId` (GitHub's number), `repoFullName` (lowercase `owner/repo`), `commitSha`, `runId`, `path`, `startLine`, `endLine`, `text` (starts with `// File: <path> (lines a-b)`), `embedding` (1536 numbers). Atlas Vector Search index `code_index` (created by hand in Atlas): `embedding` as vector (1536, cosine), `repoId` and `path` as filters.

## Functions and their data flow

### `src/proxy.js`

**`proxy(request)`** runs for `/`, `/login` and `/login/*`.

```
read cookie github_token
  has token and path is /login  ──► redirect /
  no token and path is /        ──► redirect /login
  otherwise                     ──► continue
```

It checks only that the cookie exists, not that the token is valid.

### `src/lib/dbconnect.js`

**`dbConnect()`**

```
cached connection? ──► return it
otherwise ──► mongoose.connect(MONGO_URI) ──► cache on global ──► return
failure ──► clear the cached promise and throw
```

The module also sets DNS servers to 8.8.8.8 and 1.1.1.1.

### Sign in

**`handleConnect()`** (`src/components/GithubConnect.jsx`): shows a loading state, then sends the browser to `/api/github/login`.

**`GET /api/github/login`**

```
random state ──► redirect to GitHub authorize
                 (client_id, redirect_uri, scope "repo read:user user:email", state)
             ──► cookie github_oauth_state (httpOnly, 10 min)
```

**`GET /api/github/callback`**

```
code + state from URL
  state does not match cookie ──► 400
  POST code, client id, secret to GitHub ──► access token
      error ──► redirect /?github_error=...
  dbConnect()
  GET /user (and /user/emails if the email is hidden)
  upsert AIUser by githubId
  set cookie github_token (the GitHub token, httpOnly, 1 hour)
  delete github_oauth_state ──► redirect /
```

### Dashboard (`src/components/ListRepos.jsx`, rendered by `src/app/page.js`)

On mount it calls `ListSubscribedRepo()` and `fetchRepoData()`. `fetchRepoData()` runs again when the page number changes.

**`fetchRepoData()`**

```
GET  /api/github/repocount       ──► setTotalRepos
POST /api/github/listgithubrepo  ──► dispatch(setGitHubRepos) ──► Redux store
error ──► setError
```

**`ListSubscribedRepo()`**: `GET /api/list-subscribed-repo` then `setSubscribedRepos`. On error it sets an empty list.

**`isSubscribedRepo(repo)`**: returns true if the repo was just enabled, or matches a saved subscription by id, name, full name or URL.

**`toggleRepo(owner, repo, repoId, repoUrl, isCurrentlySubscribed, hookId)`**

```
on  ──► POST /api/github/disable-pr-review ──► remove from enabledRepos
off ──► POST /api/github/enable-pr-review  ──► add to enabledRepos
then ──► ListSubscribedRepo()
errors are swallowed
```

**`filteredRepos`** (memo): repos from Redux ──► "enabled only" filter (adds cards for subscriptions not on this page) ──► search ──► public/private ──► sort by updated, stars or name.

**`formatRelativeTime(date)`**: returns text such as "3 days ago", or an empty string.

### Repository APIs

**`GET /api/github/repocount`**: cookie token ──► pages through `GET /user/repos`, 100 at a time ──► `{ count }`.

**`POST /api/github/listgithubrepo`**: `{ page, per_page }` + cookie token ──► `GET /user/repos` ──► `{ repos }`.

**`GET /api/list-subscribed-repo`**: cookie token ──► find `AIUser` by token ──► find their `SubscribedRepository` rows ──► `{ subscribedRepo }`.

### `POST /api/github/enable-pr-review`

```
input { owner, repo, repoId, repoUrl } + cookie token
  validate owner and repo
  create GitHub webhook (events: pull_request and push, with secret)
      "hook already exists" ──► list hooks and reuse the matching id
                                if it's ours and lacks push ──► PATCH add_events: ["push"]
      other error           ──► return it
  find AIUser by token, else by owner name
  save SubscribedRepository if not already saved
  after(): indexRepo(...)  (errors logged as "[index] owner/repo failed")
  ──► { success, webhookId, alreadyConfigured }
```

A reused hook keeps its old secret. The route sets `maxDuration = 300`, which `after()` shares.

### Indexing a repo (`src/lib/indexRepo.js`, `src/lib/indexing/`)

**`indexRepo({ owner, repo, accessToken })`** connects the real services: `dbConnect()`, `createGithubClient`, OpenAI embeddings, and `CodeChunk` for saving. Then it calls `runIndex`.

**`runIndex({ owner, repo }, { github, embed, store, log, runId })`** (`runIndex.js`)

```
new runId
github.getRepo()            ──► id, full name, default branch, latest commit SHA
github.getTree(sha)         ──► every path (logs a warning if GitHub truncated it)
pickFiles()                 ──► up to 200 files
download 10 at a time       ──► skip failures and looksBinary()
splitIntoChunks()           ──► pieces
makeBatches()               ──► for each batch: embed() ──► store.saveChunks()
store.deleteOtherRuns(repoId, runId)   only after every batch is saved
log "[index] owner/repo@sha: N files, M pieces saved, K skipped"
```

If anything throws, older rows are kept and the error goes up to the route's `after()`.

**`updateRepo(push, accessToken)`** (`indexRepo.js`) connects the same services and calls `runUpdate`.

**`runUpdate({ owner, repo, before, after, forced, newBranch }, deps)`** (`runUpdate.js`): replaces only the files a push changed. Documents are never edited in place; a file's old documents are deleted and new ones inserted.

```
forced push, new branch, nothing saved yet, or 300+ changed files ──► runIndex (whole repo)
github.getRepo()             ──► latest commit of the default branch
github.compare(before, after) ──► changed paths and statuses
  removed, or a skipped type ──► delete its documents
  renamed                    ──► delete the old path's documents, then treat as changed
  changed or added           ──► download from the LATEST commit (not "after")
      404, now binary, over 100 KB or empty ──► delete its documents
      other download error   ──► keep its old documents (counted as skipped)
      new path at 200 files  ──► skip with a warning
split ──► embed ──► save every new document first
store.deletePathBefore(repoId, path, startedAt)  for replaced files
store.deletePath(repoId, path)                   for removed files
log "[update] owner/repo@sha: N files updated, M removed, K skipped"
```

Deleting only documents created **before** the run started means two overlapping pushes can leave duplicates but never lose a file. If embedding fails, nothing is saved or deleted.

**`readPush(body)`** (`push.js`): returns `{ owner, repo, repoId, repoUrl, before, after, forced, newBranch }` for a push that updates the default branch, else `null`. **`isDefaultBranchPush(body)`** ignores other branches, tags and branch deletion.

**Helpers** (`files.js`, no imports):

- **`shouldIndexFile(path, size)`**: any language. False for files over 100 KB, dependency and build folders anywhere in the path, lockfiles, `.env*`, keys and certificates, minified files, source maps, and binary or media extensions.
- **`pickFiles(tree, limit = 200)`**: blobs that pass `shouldIndexFile`, with files under `src`, `app`, `lib`, `pkg`, `cmd`, `server` or `api` first.
- **`looksBinary(text)`**: true if the text has a null character.
- **`splitIntoChunks(path, text)`**: up to 100 lines and 6,000 characters of code per piece; longer single lines are cut.
- **`makeBatches(chunks)`**: up to 100 pieces or 200,000 characters per embeddings request.

**`createGithubClient({ owner, repo, token, fetchImpl })`** (`github.js`): `getRepo()`, `getTree(sha)`, `compare(before, after)`, `getFile(path, sha)`. Errors carry `status` (GitHub's HTTP status) and include the path, never the token.

`store` functions in `indexRepo.js`: `saveChunks`, `deleteOtherRuns`, `listPaths` (distinct paths of a repo), `deletePath`, `deletePathBefore`. `CodeChunk` has a `{ repoId, path }` index for these.

### `POST /api/github/disable-pr-review`

```
input { owner, repo, hookId } + cookie token
  find AIUser by token (no fallback)
  hookId missing ──► look it up in SubscribedRepository
  DELETE the GitHub webhook (errors are logged, not returned)
  delete the SubscribedRepository row
  no other SubscribedRepository has this repoUrl (case-insensitive)
      ──► delete its CodeChunk rows by repoFullName
  ──► { success }
```

### `POST /api/github/webhook`

```
raw body + x-hub-signature-256
  secret or signature missing ──► 401
  HMAC-SHA256 does not match  ──► 401
  event "ping"                ──► pong
  event "push"
      readPush() is null      ──► ignore (not the default branch)
      find SubscribedRepository by repoUrl or repoId (case-insensitive) ──► its AIUser's token
      none                    ──► ignore (repo not enabled)
      after(): updateRepo(push, token)  (errors logged as "[update] owner/repo failed")
      ──► { accepted: true }
  event not "pull_request"    ──► ignore
  action not opened / reopened / synchronize ──► ignore
  base branch is not the default branch      ──► ignore
  dbConnect() ──► find AIUser by repo owner name ──► access token
      private repo and no token ──► 401
  GET the PR diff
  GET changed files (first 100)
  for each file with a patch that is not removed: GET full content at the head commit
  relatedCode(...)  similar unchanged code (errors logged as "[related] owner/repo failed",
                    then the review goes on without it)
  build prompt: title, description, branches, each file's patch and
      first 3500 characters of content, then "Related Code" if any
  OpenAI ──► review with 4 sections (changes, Mermaid diagram, risks, improvements)
  post it as a PR comment (only if there is a token)
  ──► JSON with the review, diff and files
```

The model sees the changed files plus up to about 24,000 characters of similar saved code.

**`relatedCode({ owner, repo, repoId, files })`** (`indexRepo.js`) connects OpenAI and `CodeChunk` (`$vectorSearch` on `code_index`) and calls `findRelatedCode`.

**`findRelatedCode({ name, repoId, files }, { hasCode, embed, search, log })`** (`related.js`)

```
exclude every changed path (and a rename's old path): the saved copy is the old version
files with a patch, not removed, first 10 ──► nothing, or nothing saved for repoId ──► []
query per file = "File: <path>\n<patch>" (cut to 8,000 characters) ──► one embed() call
search(vector, { repoId, excludePaths, limit 5, numCandidates 100 }) per file
mergePieces(): one copy of each piece (best score), closest first, up to 24,000 characters
log "[related] owner/repo: N pieces from M files"
```

**`formatRelated(pieces)`**: each piece in its own code block.

### Redux

- `src/features/RepoSlice.js`: **`setGitHubRepos(repos)`** replaces the list. State is `{ repos, isLoading, error }`; the dashboard uses only `repos`.
- `src/store/mystore.js`: `store` with the `repos` reducer.
- `src/providers/ReduxProvider.jsx`: **`ReduxProvider`** wraps the app in the store.

### Pages and metadata

- `src/app/layout.js`: **`RootLayout`**, font, metadata, JSON-LD, `ReduxProvider`.
- `src/app/page.js`: **`Home`**, the dashboard.
- `src/app/(auth)/login/page.jsx`: **`LoginPage`**, renders `GithubConnect`.
- `src/app/not-found.jsx`: **`NotFound`**, the 404 page.
- `src/app/robots.js`, `sitemap.js`, `manifest.js`: **`robots()`**, **`sitemap()`**, **`manifest()`**.

## Known issues

- **Tokens are logged.** The callback route logs the token response and the full profile request, including the access token.
- **Enable can act for another user.** If the cookie token matches nobody, `enable-pr-review` falls back to the owner name when saving the subscription. (`disable-pr-review` no longer does this.)
- **Organization and collaborator repos.** The webhook looks up the token by repo owner name, so it finds none when the owner never signed in. Private repos then get 401; public repos get no comment.
- **Review errors are silent.** The OpenAI and comment `catch` logs nothing and the webhook still returns success.
- **Slow webhook response.** The review runs before the reply, and GitHub marks a delivery as failed after 10 seconds.
- Access tokens are stored as plain text in MongoDB.
- The signature comparison is not timing-safe.
- `?github_error=` is never shown: the proxy sends signed-out visitors from `/` to `/login`.
- **Indexing limits.** `after()` is not retried: a failure or passing 300 seconds leaves the previous copy (or none); disable and enable to retry. At most 200 files. Disabling while indexing runs can leave rows saved after the delete.
- **Push updates.** Not retried either: a failed update leaves those files stale until they change again or the repo is turned off and on. Repos enabled before push support must be turned off and on once (or re-enabled while the hook exists) so the webhook also sends `push`. The webhook route sets `maxDuration = 300` for this, which also applies to reviews.

## Planned, not built

- During reviews, also fetch files named in the changed files' import lines (only vector search is built).
- Run the review in `after()` so GitHub gets a reply within 10 seconds.