@AGENTS.md

# AI Code Review

A Next.js app that reviews GitHub pull requests with OpenAI. A user signs in with GitHub, turns reviews on for a repository, and each pull request into the default branch gets a review comment.

## Commands

```bash
npm run dev     # local server
npm run build   # production build
npm run lint
```

There are no tests.

## Stack

- Next.js 16 (App Router, `src/`), React 19, with `cacheComponents`, `partialPrefetching` and `reactCompiler` enabled
- Tailwind CSS 4, Redux Toolkit
- MongoDB (Atlas) through Mongoose
- OpenAI chat completions
- Deployed on Vercel (Hobby plan, Fluid compute, 300 s function limit)

## Environment variables

| Name | Used for |
|---|---|
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | GitHub OAuth App |
| `NEXT_PUBLIC_APP_URL` | OAuth redirect URL, sitemap, robots |
| `GITHUB_WEBHOOK_URL` | Address GitHub sends events to |
| `GITHUB_WEBHOOK_SECRET` | Signs and verifies webhook events |
| `MONGO_URI` | Database |
| `OPENAI_API_KEY` | Reviews |
| `OPENAI_MODEL` | Optional. Defaults to `gpt-5.4-mini` |
| `NODE_ENV` | Makes cookies `secure` in production |

`README.md` lists `GITHUB_REDIRECT_URI`, but the code does not read it.

## Overall data flow

```
Browser ──► /login ──► GitHub OAuth ──► callback ──► AIUser saved, cookie set
   │
   ▼
Dashboard (/) ──► list repos ──► toggle on ──► webhook created, SubscribedRepository saved

Pull request ──► GitHub ──► /api/github/webhook ──► diff + files ──► OpenAI ──► PR comment
```

## Database

`AIUser` (`src/models/User.js`): `name`, `email`, `avatar`, `githubId`, `githubUsername`, `githubAccessToken`, `githubRefreshToken`.

`SubscribedRepository` (`src/models/SubscribedRepo.js`): `repoName`, `repoUrl`, `repoId` (string), `owner` (ref to `AIUser`), `hookId` (number).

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
  create GitHub webhook (events: pull_request, with secret)
      "hook already exists" ──► list hooks and reuse the matching id
      other error           ──► return it
  find AIUser by token, else by owner name
  save SubscribedRepository if not already saved
  ──► { success, webhookId, alreadyConfigured }
```

A reused hook keeps its old secret and events.

### `POST /api/github/disable-pr-review`

```
input { owner, repo, hookId } + cookie token
  find AIUser by token, else by owner name
  hookId missing ──► look it up in SubscribedRepository
  DELETE the GitHub webhook (errors are logged, not returned)
  delete the SubscribedRepository row
  ──► { success }
```

### `POST /api/github/webhook`

```
raw body + x-hub-signature-256
  secret or signature missing ──► 401
  HMAC-SHA256 does not match  ──► 401
  event "ping"                ──► pong
  event not "pull_request"    ──► ignore
  action not opened / reopened / synchronize ──► ignore
  base branch is not the default branch      ──► ignore
  dbConnect() ──► find AIUser by repo owner name ──► access token
      private repo and no token ──► 401
  GET the PR diff
  GET changed files (first 100)
  for each file with a patch that is not removed: GET full content at the head commit
  build prompt: title, description, branches, each file's patch and
      first 3500 characters of content
  OpenAI ──► review with 4 sections (changes, Mermaid diagram, risks, improvements)
  post it as a PR comment (only if there is a token)
  ──► JSON with the review, diff and files
```

The model sees only the changed files, not the rest of the repo.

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
- **Disable can act for another user.** If the cookie token matches nobody, `disable-pr-review` falls back to the owner name, so a made-up cookie can delete that user's subscription row.
- **Organization and collaborator repos.** The webhook looks up the token by repo owner name, so it finds none when the owner never signed in. Private repos then get 401; public repos get no comment.
- **Review errors are silent.** The OpenAI and comment `catch` logs nothing and the webhook still returns success.
- **Slow webhook response.** The review runs before the reply, and GitHub marks a delivery as failed after 10 seconds.
- Access tokens are stored as plain text in MongoDB.
- The signature comparison is not timing-safe.
- `?github_error=` is never shown: the proxy sends signed-out visitors from `/` to `/login`.

## Planned, not built

Give the reviewer context beyond the changed files:

- A `codechunks` collection (`repoId`, `path`, `text`, `embedding`) using Atlas Vector Search and `text-embedding-3-small`.
- On enable, index any text file (skipping binaries, dependencies, lockfiles, secrets and large files) in batches, using `after()`.
- Delete a repo's rows on disable.
- Later: search on each PR (excluding changed files), follow import lines, and re-index on `push`.
