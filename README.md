# Hyper Docs

Documentation site built with [Astro Starlight](https://starlight.astro.build/) and the
[`lucode-starlight`](https://lucas-labs.github.io/lucode-starlight-theme/guides/getting-started/)
theme.

- **Branches:** work on `dev`, audit, then merge to `main`.
- **Deployment:** a server-side Git `post-receive` hook (Gitea or a bare repo on a VPS) builds
  every push to `main` and syncs `dist/` to `/srv/docs`.
- **Hosting:** Caddy serves the static files from `/srv/docs`.

## Repository layout

```text
.
├── astro.config.mjs              # Starlight + lucode-starlight configuration, sidebar
├── .node-version                # Node version for fnm (26), used locally and by the hook
├── package.json / package-lock.json  # npm; lockfile is committed for deterministic builds
├── public/                       # copied verbatim into dist/ (favicon, robots.txt, ...)
├── src/
│   ├── components/               # MarkdownContent override + Environments bar
│   ├── lib/env-vars/             # Environments: Expressive Code plugin, client script, token syntax
│   ├── content.config.ts         # docs collection: Lucode schema extension + envVars
│   └── content/docs/
│       ├── index.mdx             # landing page (splash)
│       ├── guides/getting-started.mdx
│       ├── guides/using-environment-variables.md   # Environments authoring guide
│       ├── guides/docker-compose-example.md        # Environments example (plain .md)
│       └── operations/deployment-and-auditing.mdx   # mirrors the ops guide below
└── deploy/
    ├── post-receive              # server-side Git hook: build + deploy on push to main
    ├── manual-deploy.sh          # manual / fallback deploy (on the VPS or over SSH)
    └── Caddyfile                 # production Caddy site config for /srv/docs
```

## Local development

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

## How deployment works

```text
 workstation                     server (Gitea or bare repo)                    Caddy
 ───────────                     ───────────────────────────                    ─────
 git push dev   ───────────────▶ post-receive: "ignoring refs/heads/dev"
 PR dev → main  ───────────────▶ post-receive: refs/heads/main
   (audited)                       1. clone $newrev → /var/lib/docs-build/worktree
                                   2. npm ci (exactly the committed lockfile)
                                   3. npm run build → dist/
                                   4. rsync -a --delete dist/ /srv/docs/ ─────▶ serves /srv/docs
```

- Only `refs/heads/main` deploys. Pushes to `dev`, feature branches and tags are ignored.
- The hook builds the exact pushed commit in a fresh checkout and installs dependencies strictly
  from the committed lockfile (`npm ci`; `bun install --frozen-lockfile` if you switch to Bun).
- A failed build never touches the live site, and `dist/index.html` must exist before anything
  is synced.
- `rsync --delete --delay-updates` swaps the new files in at the end of the transfer and removes
  pages that no longer exist.
- Deploys run one at a time (`flock`). Each run is appended to `/var/lib/docs-build/deploy.log`,
  and the live commit is written to `/var/lib/docs-build/DEPLOYED_REV`.

## Git branch and audit workflow

| Branch    | Purpose                                                                   | Deploys? |
| --------- | ------------------------------------------------------------------------- | -------- |
| `main`    | Audited, published state of the docs. Protected.                          | Yes      |
| `dev`     | Integration branch. All work lands here first.                            | No       |
| `feat/*`  | Optional short-lived branches off `dev` for larger changes.               | No       |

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

**In Gitea:** open a pull request **`dev` → `main`**, review the *Files changed* tab, let a
second person approve it if you have one, then merge it. The merge is a push to `main`, so the
hook deploys it.

**Locally (no Gitea / bare-repo remote):**

```bash
git fetch origin
git log --oneline origin/main..origin/dev   # commits that would be published
git diff origin/main...origin/dev           # the exact changes
git switch main
git pull --ff-only
git merge --no-ff dev -m "release: publish docs $(date +%F)"
git push origin main                        # ← this triggers the deploy
git switch dev
```

`--no-ff` leaves a merge commit, so `git log --first-parent main` lists each publish with the
person who made it. You can also tag what you publish (`git tag -a docs-2026-12-09 -m "..."`) to
make later audits and rollbacks easier.

### Protect `main`

**Gitea:** *Repository → Settings → Branches → Add branch protection rule* for `main`:

- Turn off direct pushes (or whitelist only release managers).
- Require at least one approval. Turn on *Block merge on rejected reviews* and *Dismiss stale
  approvals*.
- Leave force-push **off**.
- Set *Settings → Repository → Default Branch* to `main`.

**Bare repo on a VPS:** Git has no per-branch permissions, but you can block history rewrites
and branch deletion:

```bash
git -C /home/deploy/docs.git config receive.denyNonFastForwards true
git -C /home/deploy/docs.git config receive.denyDeletes true
```

## Server and Caddy setup

These steps assume a Debian/Ubuntu VPS. Replace `git` with your deploy user if you are not
using Gitea (for example `deploy`).

### 1. Create the build and web directories

```bash
sudo mkdir -p /var/lib/docs-build /srv/docs
sudo chown git:git /var/lib/docs-build /srv/docs
sudo chmod 755 /srv/docs        # Caddy only needs read access
```

- `/var/lib/docs-build` is scratch space: the checkout, `node_modules`, npm cache, log and
  lock file. Node itself lives in the hook user's fnm directory, not here. You can delete it at any time.
- `/srv/docs` is the only directory Caddy serves. Files are synced with mode `755`/`644`, so the
  `caddy` user can read them without owning them.

### 2. Install the tools and Node.js (via fnm)

Node.js is managed with [fnm](https://github.com/Schniz/fnm) for the user that runs the hook. It
is **not** installed from apt or any other system package manager. Astro requires Node
`>=22.23.4`, and this project targets **Node 26**, pinned in `.node-version`.

System tools first (`curl` and `unzip` are needed by the fnm installer):

```bash
sudo apt-get update
sudo apt-get install -y rsync git util-linux curl unzip     # util-linux provides flock
```

Then install fnm and Node 26 **as the hook user**. That is `git` for Gitea, or your deploy user
(for example `deploy`) for a bare repo:

```bash
sudo -u git -H bash -c 'curl -fsSL https://fnm.vercel.app/install | bash'
sudo -u git -H bash -c 'export PATH="$HOME/.local/share/fnm:$PATH"; fnm install 26 && fnm default 26'
```

This puts fnm in `~/.local/share/fnm` for that user. The installer also edits that user's shell
rc file, but hooks never read it. Instead, `deploy/post-receive` loads fnm explicitly
(`FNM_PATH`, then `eval "$(fnm env --use-on-cd)"`) and runs `fnm use` in the checkout, so the
version in `.node-version` builds the site.

To move to a newer Node, change `.node-version` in a commit. The hook runs `fnm use
--install-if-missing`, so the server fetches the new version from nodejs.org on the next deploy.

### 3. Check the hook user's environment

Hooks run with a minimal, non-login environment, so nothing in `~/.bashrc` or `~/.zshrc` is
loaded. Test with the same environment the hook gets:

```bash
sudo -u git env -i HOME=/home/git PATH=/usr/local/bin:/usr/bin:/bin bash -c '
  export PATH="$HOME/.local/share/fnm:$PATH"
  eval "$(fnm env --use-on-cd --shell bash)"
  command -v git rsync flock fnm && fnm list && node -v'
```

You should see the tool paths, Node 26 in `fnm list`, and `v26.x`. If `fnm` is not found, check
that the user's `HOME` is correct. Gitea's systemd unit usually sets `HOME=/home/git`. If it
isn't, set `FNM_PATH` near the top of `deploy/post-receive` to the absolute path, for example
`/home/git/.local/share/fnm`.

### 4. Configure Caddy

```bash
sudo apt-get install -y caddy          # see caddyserver.com/docs/install for the apt repo
sudo cp deploy/Caddyfile /etc/caddy/Caddyfile
sudo sed -i 's/docs.example.com/docs.your-domain.tld/' /etc/caddy/Caddyfile
sudo mkdir -p /var/log/caddy && sudo chown caddy:caddy /var/log/caddy
sudo caddy validate --config /etc/caddy/Caddyfile
sudo systemctl reload caddy
```

The Caddyfile serves only `/srv/docs`, compresses responses with zstd/gzip, caches the
fingerprinted `/_astro/*` assets for a year, uses Starlight's `404.html`, and returns 404 for any
dot-path such as `/.git/` or `/.env`. Repositories and build directories live outside the web
root, so they can never be served.

Also set the public URL in `deploy/post-receive` (`SITE_URL`) so canonical links and the
sitemap point at your domain.

## Enabling the `post-receive` hook

Pick **one** of the options below.

### Option A: Gitea

1. **Allow custom hooks.** Since Gitea 1.13 they are off by default. In `app.ini` (often
   `/etc/gitea/app.ini`):

   ```ini
   [security]
   DISABLE_GIT_HOOKS = false
   ```

   Then restart Gitea with `sudo systemctl restart gitea`.

2. **Grant hook permission to trusted admins only.** A Git hook runs arbitrary shell commands as
   the Gitea system user. Anyone who can edit a hook effectively has a shell on the server.
   Under *Site Administration → User Accounts → (user) → Edit*, tick **May Create Git Hooks**
   only for administrators you trust with that access. Leave it off for everyone else.

3. **Install the hook.** In the docs repository, go to *Settings → Git Hooks → post-receive →
   edit (pencil icon)*. Paste the full contents of `deploy/post-receive`, adjust the
   configuration block (`BUILD_DIR`, `WEB_ROOT`, `SITE_URL`, `PATH`), and click **Update Hook**.

4. **Test it.** Push to `dev`: the push output shows `remote: [docs-deploy] Ignoring push to
   refs/heads/dev`. Then merge a PR into `main` (or push to it) and watch the build:

   ```bash
   sudo tail -f /var/lib/docs-build/deploy.log
   ```

Gitea in Docker: hooks run *inside* the Gitea container. That container must contain fnm with
Node 26 (for its `git` user), `rsync` and `flock`, and `/srv/docs` and `/var/lib/docs-build` must be bind-mounted into
it. A native (systemd) Gitea install avoids this.

### Option B: Bare Git repository on a VPS (over SSH)

On the **server**:

```bash
# a dedicated deploy user that owns the repo, the build dir and the web root
sudo adduser --disabled-password --gecos "" deploy

# Node.js for that user via fnm (see "Install the tools and Node.js")
sudo -u deploy -H bash -c 'curl -fsSL https://fnm.vercel.app/install | bash'
sudo -u deploy -H bash -c 'export PATH="$HOME/.local/share/fnm:$PATH"; fnm install 26 && fnm default 26'
sudo mkdir -p /var/lib/docs-build /srv/docs
sudo chown deploy:deploy /var/lib/docs-build /srv/docs

# add your public key so you can push
sudo -u deploy mkdir -p /home/deploy/.ssh
sudo -u deploy tee -a /home/deploy/.ssh/authorized_keys < /path/to/your_key.pub

# the bare repository
sudo -u deploy git init --bare --initial-branch=main /home/deploy/docs.git
sudo -u deploy git -C /home/deploy/docs.git config receive.denyNonFastForwards true
sudo -u deploy git -C /home/deploy/docs.git config receive.denyDeletes true
```

From your **workstation**, install the hook and add the remote:

```bash
scp deploy/post-receive deploy@your-vps:/home/deploy/docs.git/hooks/post-receive
ssh deploy@your-vps chmod +x /home/deploy/docs.git/hooks/post-receive

git remote add vps deploy@your-vps:/home/deploy/docs.git
git push -u vps dev                 # ignored by the hook
git push -u vps main                # builds and deploys
```

After you edit `deploy/post-receive` in the repo, copy it to the server again with the same
`scp` command. The hook that runs is the server copy, not the one committed in the repo.

## Manual deploy and rollback

### Manual deploy with `deploy/manual-deploy.sh`

The script clones the repo into a temporary directory, checks out the requested ref, installs
from the lockfile, builds, and syncs `dist/`. It refuses to publish if the build fails.

**On the VPS**, building straight from the server's repository:

```bash
# bare repo (Option B)
sudo -u deploy /path/to/checkout/deploy/manual-deploy.sh local \
  --source /home/deploy/docs.git --ref main

# Gitea (repository path depends on [repository] ROOT in app.ini)
sudo -u git /path/to/checkout/deploy/manual-deploy.sh local \
  --source /var/lib/gitea/data/gitea-repositories/OWNER/REPO.git --ref main
```

**From your workstation over SSH**. This builds locally and rsyncs to the server, so it needs
SSH access as a user that can write to `/srv/docs`:

```bash
git fetch origin
deploy/manual-deploy.sh remote deploy@your-vps --ref origin/main
deploy/manual-deploy.sh remote deploy@your-vps --ref origin/main --dry-run   # preview only
```

Useful options: `--web-root DIR`, `--dry-run`, and the environment variables `SITE_URL`,
`SSH_OPTS="-p 2222"`, `BUILD_DIR` and `FNM_PATH`. Like the hook, the script loads fnm and runs
`fnm use` with the repo's `.node-version`. In `remote` mode the build runs on your workstation,
so fnm with Node 26 must be installed there.

**Fully by hand**, if you prefer not to use the script:

```bash
git clone --branch main <repo-url> /tmp/docs-build && cd /tmp/docs-build
export PATH="$HOME/.local/share/fnm:$PATH" && eval "$(fnm env --use-on-cd)"
fnm use && node -v                      # v26.x, from .node-version
npm ci && npm run build
test -f dist/index.html && rsync -a --delete --chmod=D755,F644 dist/ /srv/docs/
```

To re-run the hook itself for the current `main` (for example after changing `PATH`), feed it a
fake push line from inside the bare repo:

```bash
cd /home/deploy/docs.git
echo "0000000000000000000000000000000000000000 $(git rev-parse main) refs/heads/main" \
  | GIT_DIR=. hooks/post-receive
```

### Roll back to a previous audited commit

First, find a good commit:

```bash
git log --first-parent --oneline origin/main       # one line per publish
cat /var/lib/docs-build/DEPLOYED_REV               # (on the server) what is live now
```

**1. Preferred: revert through the normal workflow.** This keeps the audit trail intact.

```bash
git switch dev && git pull --ff-only
git revert --no-edit <bad-commit>         # for a merge commit: git revert -m 1 <merge-commit>
git push origin dev
# open PR dev → main, review, merge → hook redeploys
```

**2. Emergency: put an old build live now, then fix `main`.** Republish a known-good commit
without touching Git history:

```bash
deploy/manual-deploy.sh remote deploy@your-vps --ref <good-sha>
# or on the server:
deploy/manual-deploy.sh local --source /home/deploy/docs.git --ref <good-sha>
```

The next push to `main` deploys whatever `main` contains. Follow up with option 1 so `main`
matches what is live.

**3. Last resort: reset `main`.** Only do this if the bad commit must disappear from `main`
(for example, leaked secrets). You have to allow force-pushes temporarily (Gitea branch
protection, or `receive.denyNonFastForwards false` on a bare repo).

```bash
git switch main
git reset --hard <good-sha>
git push --force-with-lease origin main    # triggers a deploy of <good-sha>
```

Turn force-push protection back on afterwards, and rebase or reset `dev` onto the new `main`.
