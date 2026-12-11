# Hyper Docs

Documentation site for **https://cookies.hyperlk.com**, built with
[Astro Starlight](https://starlight.astro.build/) and the
[`lucode-starlight`](https://lucas-labs.github.io/lucode-starlight-theme/guides/getting-started/)
theme.

- **Workflow:** work on `dev`, review a pull request in Forgejo, then merge to `main`.
- **Deployment:** Forgejo push-mirrors to a bare repo on the production server. Its `post-receive`
  hook builds every change to `main` and syncs `dist/` into `/var/www/cookies`.
- **Hosting:** Caddy (Docker) serves `/var/www/cookies`.

Contents: [deployment](#how-deployment-works) comes first, followed by
[installation and local development](#installation-and-local-development),
[footer](#footer), [version badge](#version-badge), [Environments](#environments-reader-specific-values-in-code-blocks) and the
[repository layout](#repository-layout).

## How deployment works

```text
 your machine            Forgejo server (Docker)            production server (Caddy host)
 ────────────            ─────────────────────            ──────────────────────────────
 git push dev  ────────▶ dev branch, review PR
                         merge PR dev → main
                           │ push mirror (SSH)
                           └──────────────────────────▶ ~/repos/cookies.git (bare repo)
                                                          post-receive hook, main only:
                                                           1. clone the pushed commit
                                                           2. fnm use (.node-version → Node 26)
                                                           3. npm ci && npm run build
                                                           4. rsync dist/ → /var/www/cookies
                                                                              │ bind mount
                                                         Caddy container ◀────┘
                                                         https://cookies.hyperlk.com
```

- **Forgejo** (running in Docker) is where you push `dev`, review pull requests and merge into
  `main`. Forgejo itself never builds anything, so its container needs no Node, no rsync and no
  custom hooks.
- A Forgejo **push mirror** copies every change to a **bare repository** on the production server.
- That repo's **`post-receive` hook** deploys only when `main` changes. It ignores `dev`, feature
  branches and tags. It builds the exact pushed commit with the Node version from
  `.node-version` and installs dependencies strictly from `package-lock.json`. It then copies
  `dist/` into `/var/www/cookies` with `rsync -a --delete --delay-updates`.
- **Caddy** (also in Docker) serves `/var/www/cookies`, which is bind-mounted into its container.
- A failed build never touches the live site. Deploys run one at a time and are logged to
  `~/.cache/cookies-build/deploy.log`. The live commit is recorded in
  `~/.cache/cookies-build/DEPLOYED_REV`.

## What each machine needs

| Machine | Needs | Why |
| --- | --- | --- |
| **Your machine** (local development) | `git`, fnm + Node 26 | Clone, edit, `npm run dev` / `npm run build`, push to Forgejo. |
| **Forgejo server** | Forgejo (Docker) with SSH access to the production server | Hosts the repo, PRs and branch protection, and runs the push mirror. `git` on the host is only needed if you clone the repo there yourself. The deploy doesn't use it. |
| **Production server** (Caddy host) | `git`, `rsync`, `flock` (`util-linux`), `curl` + `unzip` (for the fnm installer), fnm + Node 26 for your login user | Holds the bare repo. The hook clones, builds and syncs here. |
| **Caddy container** | `/var/www/cookies` mounted at the same path | Only serves files. It needs no `git` and no Node. |

So **yes, `git` is needed on both** your development machine and the production server. On
production it is used by the bare repo and by the hook, which clones each commit before
building it.

## Settings to configure

Everything you need to change is listed here. Everything else works with its default.

| Setting | Where | Value |
| --- | --- | --- |
| Production SSH login | Forgejo push mirror URL, `manual-deploy.sh remote` | `you@caddy.example.com`: replace `you` with your login user and the host with your server |
| Bare repo path | Production server, push mirror URL | `/home/you/repos/cookies.git` (`~/repos/cookies.git`) |
| `WEB_ROOT` | Top of `deploy/post-receive` | `/var/www/cookies` (default) |
| `SITE_URL` | Top of `deploy/post-receive` | `https://cookies.hyperlk.com` (default; used for canonical URLs and the sitemap) |
| `BUILD_DIR` | Top of `deploy/post-receive` | `~/.cache/cookies-build` (default) |
| `FNM_PATH` | Top of `deploy/post-receive` | `~/.local/share/fnm` (default; the fnm installer's location) |
| `DEPLOY_BRANCH` | Top of `deploy/post-receive` | `main` (default) |
| Caddy volume | Caddy's `docker-compose.yml` | `/var/www:/var/www:ro` |
| Caddyfile | Caddy's config directory | `deploy/Caddyfile` (site block + `error_handling` snippet) |
| Push mirror | Forgejo → repo → Settings → Repository → Mirror Settings | URL above, SSH authentication, **Sync when commits are pushed** |
| Branch protection | Forgejo → repo → Settings → Branches | Protect `main` (see [Protect `main`](#protect-main)) |

## 1. Set up the production server

Run these as **your login user** on the production (Caddy) server. Replace `you` with that
user's name wherever it appears.

### 1.1 Install the system tools

```bash
sudo apt-get update
sudo apt-get install -y git rsync util-linux curl unzip     # util-linux provides flock
```

Node.js is **not** installed from apt. It comes from fnm in the next step.

### 1.2 Install fnm and Node 26

```bash
curl -fsSL https://fnm.vercel.app/install | bash
export PATH="$HOME/.local/share/fnm:$PATH" && eval "$(fnm env)"
fnm install 26 && fnm default 26
node -v                                   # v26.x
```

Astro requires Node `>=22.23.4`. This project targets **Node 26**, pinned in `.node-version`.
The hook runs `fnm use --install-if-missing` in each checkout, so if you change `.node-version`
in a commit, the next deploy installs that version automatically.

### 1.3 Create the web root

```bash
sudo mkdir -p /var/www/cookies
sudo chown "$USER": /var/www/cookies
```

Files are synced with mode `755`/`644`, so the Caddy container can read them.

### 1.4 Create the bare repository and install the hook

```bash
mkdir -p ~/repos
git init --bare --initial-branch=main ~/repos/cookies.git
```

Copy the hook from your machine. Run this from your checkout of this repo:

```bash
scp deploy/post-receive you@caddy.example.com:repos/cookies.git/hooks/post-receive
ssh you@caddy.example.com chmod +x repos/cookies.git/hooks/post-receive
```

The hook that runs is this server copy, not the one in the repo. Copy it again whenever you
change `deploy/post-receive`.

Don't set `receive.denyDeletes` or `receive.denyNonFastForwards` on this repo. The push mirror
copies every branch change from Forgejo, including deleted and rebased feature branches, and
those settings would make it fail. `main` is protected in Forgejo instead.

### 1.5 Check the hook's environment

Hooks run without your shell profile, so test with the same minimal environment the hook gets:

```bash
env -i HOME="$HOME" PATH=/usr/local/bin:/usr/bin:/bin bash -c '
  export PATH="$HOME/.local/share/fnm:$PATH"
  eval "$(fnm env --use-on-cd --shell bash)"
  command -v git rsync flock fnm && fnm list && node -v'
```

You should see the four tool paths, Node 26 in `fnm list`, and `v26.x`.

## 2. Configure Caddy (Docker)

Mount the web root into the Caddy container **at the same path**, so the paths in the
Caddyfile match the host. In Caddy's `docker-compose.yml`:

```yaml
services:
  caddy:
    image: caddy:2
    restart: unless-stopped
    ports:
      - "80:80"
      - "443:443"
      - "443:443/udp"
    volumes:
      - ./Caddyfile:/etc/caddy/Caddyfile:ro
      - /var/www:/var/www:ro           # /var/www/cookies (+ /var/www/custom-404)
      - caddy_data:/data
      - caddy_config:/config

volumes:
  caddy_data:
  caddy_config:
```

Mounting all of `/var/www` (read-only) also covers `/var/www/custom-404`. Mount the parent
directory rather than `/var/www/cookies` alone, so the mount keeps working when you recreate
that directory.

Then add the contents of [`deploy/Caddyfile`](deploy/Caddyfile) to your Caddyfile. It contains
your shared `(error_handling)` snippet and this site block:

```text
# cookie docs site
cookies.hyperlk.com {
	encode gzip

	root * /var/www/cookies

	try_files {path} {path}.html

	file_server

	# Missing pages: the site's own 404 page (built by Starlight).
	handle_errors {
		@404 {
			expression {err.status_code} == 404
		}
		handle @404 {
			rewrite * /404.html
			file_server
		}
		respond "{err.status_code} - {err.status_text}"
	}

	# Or use the shared hypernova-404 page instead: delete handle_errors above and
	# uncomment:
	# import error_handling
}
```

The `(error_handling)` snippet must appear in the Caddyfile **before** any site that imports
it. Validate and reload:

```bash
docker compose exec caddy caddy validate --config /etc/caddy/Caddyfile
docker compose exec caddy caddy reload --config /etc/caddy/Caddyfile
```

By default, `cookies.hyperlk.com` serves **its own** 404 page, which Starlight builds into
`/var/www/cookies/404.html`. Readers who hit a missing page keep the docs header, sidebar and
search.

### Optional: hypernova-404 error page

To use [hypernova-404](https://github.com/Novapixel1010/hypernova-404) instead, a self-contained
Tron-themed page with a mini-game, install it where the `error_handling` snippet looks for it:

```bash
git clone --depth 1 https://github.com/Novapixel1010/hypernova-404 /tmp/hypernova-404
sudo install -D -m 644 /tmp/hypernova-404/index.html /var/www/custom-404/404.html
rm -rf /tmp/hypernova-404
```

Then, in the `cookies.hyperlk.com` block, delete the `handle_errors { ... }` block,
uncomment `import error_handling`, and reload Caddy. Your snippet also serves this page for
**502** errors. Its old comment mentioned a `502.html`, but it actually rewrites to `404.html`.
To show a separate page, add `/var/www/custom-404/502.html` and change that `rewrite` to
`/502.html`.

## 3. Connect Forgejo with a push mirror

The push mirror delivers `main` from Forgejo to the production bare repo, so merging a pull
request into `main` deploys the site.

> **Forgejo, not Gitea.** A push mirror over **SSH** (key-based, no password) needs
> [Forgejo](https://forgejo.org), the community fork of Gitea. It looks and works almost the
> same, and can import your repos from Gitea. Gitea's push mirror only accepts `http(s)://` or
> `git://` URLs with a username and password. It fails with *"Only http(s):// or git://
> locations can be used for mirroring"*, and it can't work with a production server that only
> allows SSH keys.

1. In Forgejo, open the repo and go to **Settings → Repository → Mirror Settings**.
2. **Git Remote Repository URL**: `ssh://you@caddy.example.com/home/you/repos/cookies.git`.
   Replace `you` (in both places) and the host with your real login user and server. Add
   `:PORT` after the host if SSH doesn't use port 22. Enter the real values only in Forgejo, and
   don't commit them to this public repo.
3. Choose **SSH authentication** and leave **Username** and **Password** empty. Forgejo
   generates an Ed25519 key pair for this mirror. The option only appears if Forgejo can find an
   `ssh` executable; the official Forgejo Docker image includes one.
4. Tick **Sync when commits are pushed**. Keep a **Mirror Interval** (for example `8h`) as a
   safety net.
5. Click **Add Push Mirror**, then copy the new mirror's **public key**.
6. On the production server, add that key to `~/.ssh/authorized_keys` for your login user,
   restricted to Git so the key can't open a shell:

   ```text
   restrict,command="git-shell -c \"$SSH_ORIGINAL_COMMAND\"" ssh-ed25519 AAAA... forgejo-push-mirror
   ```

7. Back in Forgejo, click **Synchronize now**. Check that **Last update** shows a time and no
   error.

The push mirror runs inside the Forgejo container, so the container must be able to reach the
production server on its SSH port. Nothing else needs to be installed in Forgejo.

If Forgejo reports *"You cannot import from disallowed hosts"*, first check that the URL has
your real host and not the placeholder. If the production server is on your local network
(a LAN or Tailscale address), allow it in Forgejo's `app.ini` and restart Forgejo:

```ini
[migrations]
ALLOW_LOCALNETWORKS = true
```

In Docker, set the environment variable `FORGEJO__migrations__ALLOW_LOCALNETWORKS=true` instead.

Forgejo pushes **all** branches. The hook prints `Ignoring push to refs/heads/dev` for anything
that isn't `main`.

## 4. First deploy and checks

1. Push `main` to Forgejo, or merge a pull request into it, and wait for the mirror to sync.
2. On the production server, watch the deploy:

   ```bash
   tail -f ~/.cache/cookies-build/deploy.log
   ```

   A good run ends with `=== deployed <sha> in <n>s ===`.
3. Open `https://cookies.hyperlk.com`. Also open a missing URL such as `/nope` to see the 404
   page.
4. Check that the live commit matches `main` in Forgejo:

   ```bash
   cat ~/.cache/cookies-build/DEPLOYED_REV
   ```

If nothing happens after a merge, look at the mirror's **Last update** and error in Forgejo
first. If the push reached the server, the hook's output is in `deploy.log`.

## Git branch and audit workflow

| Branch    | Purpose                                                       | Deploys? |
| --------- | ------------------------------------------------------------- | -------- |
| `main`    | Audited, published state of the docs. Protected in Forgejo.     | Yes      |
| `dev`     | Integration branch. All work lands here first.                | No       |
| `feat/*`  | Optional short-lived branches off `dev` for larger changes.   | No       |

### Day-to-day

```bash
git switch dev
git pull --ff-only
# ...edit docs...
npm run build                      # make sure it still builds
git add -A
git commit -m "docs: describe X"
git push origin dev
```

### Review before publishing

In Forgejo, open a pull request **`dev` → `main`**. Review the *Files changed* tab, get a second
approval if you have a reviewer, then merge. Forgejo pushes the merge to production through the
mirror, and the hook deploys it.

To review locally first:

```bash
git fetch origin
git log --oneline origin/main..origin/dev   # commits that would be published
git diff origin/main...origin/dev           # the exact changes
```

`git log --first-parent main` lists each publish (merge) with the person who made it.

### Protect `main`

In Forgejo, go to **Repository → Settings → Branches → Add branch protection rule** for `main`:

- Turn off direct pushes, or whitelist only release managers.
- Require at least one approval. Turn on *Block merge on rejected reviews* and *Dismiss stale
  approvals*.
- Leave force-push **off**.
- Set *Settings → Repository → Default Branch* to `main`.

## Manual deploy and rollback

### Re-run the deploy on the server

To redeploy the current `main` without a new push (for example after fixing `PATH` or the
Caddy mount), run this on the production server:

```bash
cd ~/repos/cookies.git
echo "0000000000000000000000000000000000000000 $(git rev-parse main) refs/heads/main" \
  | GIT_DIR=. hooks/post-receive
```

### Deploy with `deploy/manual-deploy.sh`

The script clones the repo, checks out a ref, runs `fnm use` with `.node-version`, installs from
the lockfile, builds, and syncs `dist/`. It refuses to publish if the build fails.

**From your machine over SSH.** It builds locally (you need fnm and Node 26), then rsyncs to the
server:

```bash
git fetch origin
deploy/manual-deploy.sh remote you@caddy.example.com --ref origin/main
deploy/manual-deploy.sh remote you@caddy.example.com --ref origin/main --dry-run   # preview only
```

**On the production server.** It builds straight from the bare repo:

```bash
git -C ~/repos/cookies.git show main:deploy/manual-deploy.sh > ~/manual-deploy.sh
bash ~/manual-deploy.sh local --source ~/repos/cookies.git --ref main
```

Options: `--web-root DIR` (default `/var/www/cookies`) and `--dry-run`. Environment variables:
`SITE_URL`, `SSH_OPTS="-p 2222"`, `BUILD_DIR` and `FNM_PATH`.

### Roll back to a previous audited commit

First, find a good commit:

```bash
git log --first-parent --oneline origin/main       # one line per publish
```

On the server, `cat ~/.cache/cookies-build/DEPLOYED_REV` shows what is live now.

**1. Preferred: revert through the normal workflow.** This keeps the audit trail intact.

```bash
git switch dev && git pull --ff-only
git revert --no-edit <bad-commit>         # for a merge commit: git revert -m 1 <merge-commit>
git push origin dev
# open PR dev → main, review, merge → the mirror and hook redeploy
```

**2. Emergency: put an old build live now, then fix `main`.** Republish a known-good commit
without touching Git history:

```bash
deploy/manual-deploy.sh remote you@caddy.example.com --ref <good-sha>
```

The next change to `main` deploys whatever `main` contains, so follow up with option 1.

**3. Last resort: reset `main`.** Only do this if the bad commit must disappear from `main`
(for example, leaked secrets). Allow force-pushes on `main` in Forgejo temporarily, then:

```bash
git switch main
git reset --hard <good-sha>
git push --force-with-lease origin main    # the mirror force-pushes it to production, which deploys it
```

Turn force-push protection back on afterwards, and reset `dev` onto the new `main`.

## Installation and local development

### Node.js via fnm

Node.js is managed with [fnm](https://github.com/Schniz/fnm) rather than apt, Homebrew or other
system packages. Astro requires Node `>=22.23.4`. This project targets **Node 26**, pinned in
[`.node-version`](.node-version), and the server builds with the same version.

```bash
curl -fsSL https://fnm.vercel.app/install | bash   # then open a new terminal
fnm install 26 && fnm default 26
```

The installer adds `eval "$(fnm env)"` to your shell rc file. Change it to
`eval "$(fnm env --use-on-cd)"` and fnm switches to the pinned version whenever you `cd` into the
repo. Otherwise, run `fnm use` in the repo yourself.

### Develop and build

```bash
fnm use             # activates the version in .node-version (Node 26)
node -v             # v26.x
npm ci              # install exactly what package-lock.json pins
npm run dev         # dev server with hot reload at http://localhost:4321
npm run build       # production build into dist/ (the same command the server runs)
npm run preview     # serve dist/ locally to check the production build
```

- Pages live in `src/content/docs/`. The file path becomes the URL, so
  `guides/getting-started.mdx` is served at `/guides/getting-started/`.
- Add new pages to the `sidebar` in `astro.config.mjs`.
- Use `npm install <pkg>` to add dependencies and commit the updated `package-lock.json`. The
  server only ever runs `npm ci`.
- Splash-page frontmatter (`hero.layout`, `announcement`, ...) and theme options are documented
  in the [Lucode docs](https://lucas-labs.github.io/lucode-starlight-theme/guides/getting-started/).

> **Using Bun instead?** Run `bun install`, commit `bun.lock`, and delete `package-lock.json`. The
> hook and `manual-deploy.sh` detect the lockfile and run `bun install --frozen-lockfile` /
> `bun run build` (Node still comes from fnm, and `bun` must be on the hook's `PATH`).

## Footer

The footer text is set with lucode-starlight's `footerText` option in `astro.config.mjs`. It
replaces the theme's default attribution, so no CSS is needed to hide it:

```js
lucode({
  footerText: '© 2026 Hyper Docs · [cookies.hyperlk.com](https://cookies.hyperlk.com)',
}),
```

- The value is **inline Markdown**: `**bold**`, `_italic_` and `[links](https://...)` work.
- For several languages, pass an object keyed by locale: `{ en: '...', es: '...' }`.
- The theme shows the footer on **splash pages** (the home page and the 404 page). Regular doc
  pages have no site footer, only "Last updated" and previous/next links.

## Version badge

A small version label (for example `v0.1.0`) can appear next to the site title in the header.
Neither Starlight nor lucode-starlight has this option, so this repo adds it. Configure it at
the top of `astro.config.mjs`:

```js
const siteVersion = {
  enabled: true,          // false hides the badge; the header is then exactly the theme's
  label: 'v0.1.0',        // the text shown; update it when you release
  // link: '/changelog/', // optional: makes the badge a link, e.g. to release notes
};
```

How it works: lucode-starlight's header imports its site title directly, so Starlight's
`components.SiteTitle` override can't replace it. `src/lib/site-version/vite-plugin.mjs`
redirects that one import to `src/components/SiteTitle.astro`, which renders the theme's own
site title followed by the badge. When `enabled` is `false`, nothing is redirected. If a future
theme update renames that file, the badge silently disappears and the site still builds.

## Environments: reader-specific values in code blocks

Any Markdown page, including a plain `.md` file, can show an **Environments** bar where readers
enter their own values (username, directories, domain, ports, ...). Every `{{KEY}}` token in
that page's code blocks updates live, and the Copy button copies the substituted text. Values
are saved in `localStorage` (`docs_env_<KEY>`), so they carry over to any page that uses the
same key.

Enable it with frontmatter:

````md
---
title: Install the agent
envVars:
  - key: USERNAME
    label: System username
    default: ubuntu
    placeholder: e.g. deploy   # optional
  - key: DATA_DIR
    label: Stacks directory
    default: /opt/stacks
---

```bash
sudo chown -R {{USERNAME}}: {{DATA_DIR}}
```
````

- **Shared names:** reuse `USERNAME`, `DATA_DIR`, `DOMAIN`, `PUID`, `PGID`, `TZ` (also `PORT`,
  `SERVER`) so readers type each value only once across the site.
- **Syntax:** `{{KEY}}` or `__KEY__`, where KEY is `UPPER_SNAKE_CASE`. Only keys declared in the
  page's `envVars` are replaced. Lowercase or dotted templates (`{{.Name}}`, `{{ .Values.x }}`)
  are never touched.
- **Escaping:** `\{{KEY}}` renders and copies as a literal `{{KEY}}`.
- Pages without `envVars` are unchanged: no bar and no script.

Full authoring guide: `src/content/docs/guides/using-environment-variables.md`. Live example:
`src/content/docs/guides/docker-compose-example.md`.

Implementation:

| File | Role |
| --- | --- |
| `src/content.config.ts` | `envVars` frontmatter schema, validated at build time |
| `src/lib/env-vars/expressive-code-plugin.mjs` | Build time: wraps tokens in `<span class="env-token">`, handles escapes, stores the Copy button's template in `data-env-template` |
| `src/components/MarkdownContent.astro` | Starlight override that wraps lucode's `MarkdownContent` and adds the bar |
| `src/components/EnvBar.astro` | The inputs, Reset button and styles (light and dark) |
| `src/lib/env-vars/client.ts` | Browser: storage, live substitution, rewriting the Copy button's `data-code` |
| `src/lib/env-vars/tokens.mjs` | Token and escape syntax shared by the build and the browser |

## Repository layout

```text
.
├── astro.config.mjs              # Starlight + lucode-starlight configuration, sidebar
├── .node-version                # Node version for fnm (26), used locally and by the hook
├── package.json / package-lock.json  # npm; lockfile is committed for deterministic builds
├── public/                       # copied verbatim into dist/ (favicon, robots.txt, ...)
├── src/
│   ├── components/               # MarkdownContent override + Environments bar, SiteTitle + version badge
│   ├── lib/env-vars/             # Environments: Expressive Code plugin, client script, token syntax
│   ├── lib/site-version/         # Version badge: Vite plugin
│   ├── content.config.ts         # docs collection: Lucode schema extension + envVars
│   └── content/docs/
│       ├── index.mdx             # landing page (splash)
│       ├── guides/getting-started.mdx
│       ├── guides/using-environment-variables.md   # Environments authoring guide
│       ├── guides/docker-compose-example.md        # Environments example (plain .md)
│       └── operations/deployment-and-auditing.mdx   # mirrors the ops guide below
└── deploy/
    ├── post-receive              # hook for the production bare repo: build + deploy on push to main
    ├── manual-deploy.sh          # manual / fallback deploy (on the VPS or over SSH)
    └── Caddyfile                 # Caddy site block for cookies.hyperlk.com + error_handling snippet
```
