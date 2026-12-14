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
[footer](#footer), [version badge](#version-badge), [changelog](#changelog), [videos](#videos), [Environments](#environments-reader-specific-values-in-code-blocks) and the
[repository layout](#repository-layout).

## How deployment works

```text
 your machine            Forgejo server (Docker)          production server (Caddy host)
 ────────────            ───────────────────────          ──────────────────────────────
 git push dev  ────────▶ dev branch, review PR
                         merge PR dev → main
                           │ push mirror (SSH, as user `git`)
                           └────────────────────────▶ /home/git/repos/cookies.git (bare repo)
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
- A Forgejo **push mirror** copies every change to a **bare repository** on the production
  server. It logs in over SSH as a dedicated user named **`git`** (see
  [why `git`](#why-a-dedicated-git-user)).
- That repo's **`post-receive` hook** runs as `git` and deploys only when `main` changes. It
  ignores `dev`, feature branches and tags. Other branches can deploy other sites (see
  [Deploy branches and multiple sites](#deploy-branches-and-multiple-sites)). It builds the exact pushed commit with the Node
  version from `.node-version` and installs dependencies strictly from `package-lock.json`. It
  then copies `dist/` into `/var/www/cookies` with `rsync -a --delete --delay-updates`.
- **Caddy** (also in Docker) serves `/var/www/cookies`, which is bind-mounted into its container.
- A failed build never touches the live site. Deploys run one at a time and are logged to
  `/home/git/.cache/cookies-build/deploy.log`. The live commit is recorded in
  `/home/git/.cache/cookies-build/DEPLOYED_REV.main` (one file per deploy branch).

### Why a dedicated `git` user

Forgejo's SSH push mirror **always logs in as `git`**. If you type
`ssh://you@host/...` as the mirror URL, Forgejo moves `you` out of the URL and into its
username field, which must stay empty for SSH authentication. SSH then uses the name of the
user Forgejo runs as inside its container, and that is `git`. Don't change the container's user
to work around it: the Forgejo image expects to run as `git`.

So the production server gets a user called `git` that owns the bare repo, the build directory
and the web root. That is also safer than giving Forgejo's key access to your own account:
`git`'s login shell is `git-shell`, which only accepts Git push and fetch commands, so the
mirror key can't open a shell or run anything else.

You keep logging in as **your own admin user** and run commands as `git` with `sudo -u git`.

## What each machine needs

| Machine | Needs | Why |
| --- | --- | --- |
| **Your machine** (local development) | `git`, fnm + Node 26 | Clone, edit, `npm run dev` / `npm run build`, push to Forgejo. |
| **Forgejo server** | Forgejo (Docker), able to reach the production server's SSH port | Hosts the repo, PRs and branch protection, and runs the push mirror. `git` on the host is only needed if you clone the repo there yourself. The deploy doesn't use it. |
| **Production server** (Caddy host) | `git`, `rsync`, `flock` (`util-linux`), `curl` + `unzip` (for the fnm installer); a `git` user with fnm + Node 26 | Holds the bare repo. The hook clones, builds and syncs here. |
| **Caddy container** | `/var/www/cookies` mounted at the same path | Only serves files. It needs no `git` and no Node. |

So **yes, `git` is needed on both** your development machine and the production server. On
production it is used by the bare repo and by the hook, which clones each commit before
building it.

## Settings to configure

Everything you need to change is listed here. Everything else works with its default.

| Setting | Where | Value |
| --- | --- | --- |
| Production host | Forgejo push mirror URL | `caddy.example.com` in the docs: replace it with your server's address |
| Your admin login | Commands in these instructions | `you@caddy.example.com`: the account you SSH in with (has `sudo`) |
| Deploy user | Production server | `git` (fixed: Forgejo always connects as `git`) |
| Bare repo path | Production server, push mirror URL | `/home/git/repos/cookies.git` |
| `DEPLOY_TARGETS` | Top of `deploy/post-receive` | Which branch deploys where. Default: `main` → `/var/www/cookies` → `https://cookies.hyperlk.com`. See [Deploy branches and multiple sites](#deploy-branches-and-multiple-sites) |
| `BUILD_DIR` | Top of `deploy/post-receive` | `~/.cache/cookies-build` (default), which is `/home/git/.cache/cookies-build` |
| `FNM_PATH` | Top of `deploy/post-receive` | `~/.local/share/fnm` (default), which is `/home/git/.local/share/fnm` |
| Caddy volume | Caddy's `docker-compose.yml` | `/var/www:/var/www:ro` |
| Caddyfile | Caddy's config directory | `deploy/Caddyfile` (site block + `error_handling` snippet) |
| Push mirror | Forgejo → repo → Settings → Repository → Mirror Settings | `ssh://caddy.example.com/home/git/repos/cookies.git`, SSH authentication, **Sync when commits are pushed** |
| Branch protection | Forgejo → repo → Settings → Branches | Protect `main` (see [Protect `main`](#protect-main)) |

Enter your real host and login only on your servers and in Forgejo. Don't commit them to this
public repo.

## 1. Set up the production server

SSH in as **your admin user** and run every command in this section from there. Commands
that start with `sudo -u git` run as the `git` user. They work even though `git` can't log in:
`sudo` starts the command directly and never uses `git`'s login shell.

### 1.1 Install the system tools

```bash
sudo apt-get update
```

```bash
sudo apt-get install -y git rsync util-linux curl unzip
```

- `git`: stores the bare repo and checks out each commit to build. It also provides `git-shell`,
  used in the next step.
- `rsync`: copies the built site into the web root.
- `util-linux`: provides `flock`, which stops two deploys from running at once. It is usually
  installed already.
- `curl` and `unzip`: needed by the fnm installer.

Node.js is **not** installed from apt. It comes from fnm in step 1.3.

### 1.2 Create the `git` user

```bash
sudo adduser --disabled-password --gecos "" --shell /usr/bin/git-shell git
```

What each part does:

- `adduser ... git`: creates a user and group named `git`, with the home directory `/home/git`.
- `--disabled-password`: gives the user no password. Nobody can log in as `git` with a
  password; only an SSH key in `/home/git/.ssh/authorized_keys` works.
- `--gecos ""`: leaves the "full name, room number…" fields empty, so `adduser` doesn't stop to
  ask for them.
- `--shell /usr/bin/git-shell`: makes `git-shell` the login shell. Anyone who logs in as `git`
  over SSH can only push and fetch. An interactive login is refused with
  `fatal: Interactive git shell is not enabled.`

`adduser` may also print that it added `git` to the group `users`. That is a Debian/Ubuntu
default and is harmless. If `/usr/bin/git-shell` doesn't exist, install `git` first
(`command -v git-shell` shows where it is).

### 1.3 Install fnm and Node 26 for `git`

The hook runs as `git`, so fnm and Node must be installed in `git`'s home directory, not
yours.

```bash
sudo -u git -H bash -c 'curl -fsSL https://fnm.vercel.app/install | bash -s -- --skip-shell'
```

```bash
sudo -u git -H bash -c 'export PATH="$HOME/.local/share/fnm:$PATH"; fnm install 26 && fnm default 26'
```

- `sudo -u git`: run the command as the `git` user.
- `-H`: set `HOME` to `/home/git`, so fnm installs into `/home/git/.local/share/fnm` and not
  into your home directory.
- `bash -c '...'`: run the quoted commands with bash, because `git`'s own shell is `git-shell`.
- `bash -s -- --skip-shell`: pass `--skip-shell` to the installer, so it doesn't edit
  `/home/git/.bashrc`. `git` never gets an interactive shell, and the hook loads fnm itself.
- `export PATH=...`: put the freshly installed `fnm` on the `PATH` for this one command.
- `fnm install 26 && fnm default 26`: download Node 26 and make it the default version.

Astro requires Node `>=22.23.4`. This project targets **Node 26**, pinned in `.node-version`.
The hook runs `fnm use --install-if-missing` in each checkout, so if you change `.node-version`
in a commit, the next deploy installs that version automatically.

### 1.4 Create the web root

```bash
sudo mkdir -p /var/www/cookies && sudo chown git:git /var/www/cookies
```

- `mkdir -p`: create `/var/www/cookies` (and `/var/www` if needed). It's not an error if it
  already exists.
- `chown git:git`: make `git` the owner, so the hook can write the site there.

The hook syncs files with mode `755`/`644` (`RSYNC_CHMOD`), so the Caddy container can read them
whatever user it runs as.

### 1.5 Create the bare repository and install the hook

```bash
sudo -u git -H bash -c 'cd ~ && mkdir -p ~/repos && git init --bare --initial-branch=main ~/repos/cookies.git'
```

- `mkdir -p ~/repos`: create `/home/git/repos`.
- `git init --bare`: create a repository with no working files, only Git's data. It can
  receive pushes, but you can't edit files in it.
- `--initial-branch=main`: name the default branch `main`, matching Forgejo.

Copy the hook from your machine. Run this from your checkout of this repo. It copies the file to
`/tmp` on the server, because you log in as yourself and can't write to `/home/git` directly:

```bash
scp deploy/post-receive you@caddy.example.com:/tmp/post-receive
```

Then, on the production server, put it in place:

```bash
sudo install -o git -g git -m 755 /tmp/post-receive /home/git/repos/cookies.git/hooks/post-receive && rm /tmp/post-receive
```

- `install`: copy a file and set its owner and permissions in one step.
- `-o git -g git`: owner and group `git`.
- `-m 755`: make it executable. Git silently skips a hook that isn't executable.

The hook that runs is this server copy, not the one in the repo. Copy it again whenever you
change `deploy/post-receive`.

Don't set `receive.denyDeletes` or `receive.denyNonFastForwards` on this repo. The push mirror
copies every branch change from Forgejo, including deleted and rebased feature branches, and
those settings would make it fail. `main` is protected in Forgejo instead.

### 1.6 Check the hook's environment

Hooks run without any shell profile, so test with the same minimal environment the hook gets:

```bash
sudo -u git env -i HOME=/home/git PATH=/usr/local/bin:/usr/bin:/bin bash -c 'export PATH="$HOME/.local/share/fnm:$PATH"; eval "$(fnm env --use-on-cd --shell bash)"; command -v git rsync flock fnm && node -v'
```

- `env -i`: start with an empty environment, then set only `HOME` and a basic `PATH`. This is
  close to what a hook gets.
- `eval "$(fnm env ...)"`: load fnm the same way the hook does.
- `command -v ...`: print where each tool is. A missing tool prints nothing and the line stops.

You should see four paths (`/usr/bin/git`, `/usr/bin/rsync`, `/usr/bin/flock`,
`/home/git/.local/share/fnm/fnm`) and then `v26.x`.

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
2. **Git Remote Repository URL**: `ssh://caddy.example.com/home/git/repos/cookies.git`.
   Replace `caddy.example.com` with your server's address. **Don't put a username in the URL**:
   Forgejo removes it and connects as `git` anyway (see
   [why `git`](#why-a-dedicated-git-user)). Add `:PORT` after the host if SSH doesn't use
   port 22.
3. Choose **SSH authentication** and leave **Username** and **Password** empty. Forgejo
   generates an Ed25519 key pair for this mirror. The option only appears if Forgejo can find an
   `ssh` executable; the official Forgejo Docker image includes one.
4. Tick **Sync when commits are pushed**. Keep a **Mirror Interval** (for example `8h`) as a
   safety net.
5. Click **Add Push Mirror**, then copy the new mirror's **public key** (it starts with
   `ssh-ed25519`). If you ever delete and re-add the mirror, Forgejo makes a **new** key, and
   you must replace the old one on the server.
6. On the production server, allow that key to log in as `git`:

   ```bash
   sudo -u git mkdir -p -m 700 /home/git/.ssh
   ```

   ```bash
   echo 'restrict ssh-ed25519 AAAA...paste-the-key... forgejo-push-mirror' | sudo -u git tee /home/git/.ssh/authorized_keys && sudo chmod 600 /home/git/.ssh/authorized_keys
   ```

   - `mkdir -p -m 700`: create `.ssh`, readable only by `git`. SSH ignores keys in a folder
     other users can write to.
   - `echo '...' | sudo -u git tee FILE`: write the line into `authorized_keys` as `git`. `tee`
     is used because a plain `> FILE` redirect would run as you, not as `git`. It replaces the
     file, so this is the only key `git` accepts.
   - `restrict`: turns off port forwarding, agent forwarding and terminals for this key. Pushing
     still works.
   - `chmod 600`: only `git` can read or change the file.
   - `forgejo-push-mirror` at the end is just a comment.

   Don't add `command="git-shell ..."` to this line. `git`'s login shell is already
   `git-shell`, and wrapping it twice makes every push fail.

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

Forgejo pushes **all** branches. The hook logs `Ignoring push to refs/heads/dev` for anything
that isn't `main`.

## 4. First deploy and checks

1. Push `main` to Forgejo, or merge a pull request into it, and wait for the mirror to sync
   (or click **Synchronize now**).
2. On the production server, watch the deploy:

   ```bash
   sudo tail -f /home/git/.cache/cookies-build/deploy.log
   ```

   Every push the server receives is logged here, even one that doesn't change `main`. A good
   deploy ends with `=== deployed <sha> in <n>s ===`. Press `Ctrl+C` to stop watching.
3. Open `https://cookies.hyperlk.com`. Also open a missing URL such as `/nope` to see the 404
   page.
4. Check that the live commit matches `main` in Forgejo:

   ```bash
   sudo cat /home/git/.cache/cookies-build/DEPLOYED_REV.main
   ```

### If nothing deploys

Check these in order.

**1. Did Forgejo's push reach the server?** Look at SSH's log on the production server:

```bash
sudo journalctl -u ssh -u sshd --since "15 min ago" | grep -w git
```

- `Accepted publickey for git`: the push got in. Go to check 2.
- `Connection closed by authenticating user git` or `Failed publickey for git`: the key in
  `/home/git/.ssh/authorized_keys` isn't the mirror's current key. Copy it from Forgejo again
  (step 3.6). Also check the permissions: `sudo ls -ld /home/git /home/git/.ssh` and
  `sudo ls -l /home/git/.ssh/authorized_keys` should show `git git` as owner, `/home/git` not
  writable by others, `.ssh` as `drwx------` and the file as `-rw-------`.
- `Invalid user` or a name other than `git`: the mirror URL or the server is wrong.
- Nothing at all: Forgejo can't reach the server, or hasn't tried yet. Click
  **Synchronize now** and look at the mirror's error in Forgejo.

**2. Did the push change `main`?** List what the bare repo has:

```bash
sudo -u git git -C /home/git/repos/cookies.git branch -v
```

Branch names are case-sensitive: the hook deploys `main`, not `Main` or `master`. If the
branch in Forgejo has a different name, [rename it](#rename-a-branch) or change
`DEPLOY_TARGETS` at the top of the hook. The hook logs a warning when a pushed branch differs
from a deploy branch only by capital letters.

The hook only deploys when `main` **changes**. If the server already had the same `main`
commit (for example from an earlier push), a sync changes nothing and nothing deploys. Run the
hook by hand ([Re-run the deploy on the server](#re-run-the-deploy-on-the-server)).

**3. Did the build fail?** The reason is at the end of `deploy.log`. The live site keeps the
last good build.

## Deploy branches and multiple sites

The hook decides what to deploy from **`DEPLOY_TARGETS`**, near the top of
`deploy/post-receive`. Each line connects one branch to one site:

```bash
DEPLOY_TARGETS="${DEPLOY_TARGETS:-
main   /var/www/cookies   https://cookies.hyperlk.com
}"
```

- **First column: the branch.** A push that changes this branch deploys this site. Names are
  case-sensitive: `Main` is not `main`.
- **Second column: the web root.** The built site is copied here. It must be owned by `git` and
  be inside `/var/www`, which is mounted into the Caddy container.
- **Third column: the public URL.** The build uses it for canonical links and the sitemap. It
  overrides `site` in that branch's `astro.config.mjs`.

Branches that aren't listed are pushed to the server too, but the hook ignores them. Lines
starting with `#` are ignored.

### Change which branch deploys

1. Edit the branch name in `DEPLOY_TARGETS` in your checkout, commit it, and copy the hook to the
   server again ([step 1.5](#15-create-the-bare-repository-and-install-the-hook)). The server
   copy is the one that runs.
2. Push the branch, or run the hook by hand for it
   ([Re-run the deploy on the server](#re-run-the-deploy-on-the-server)).

### Rename a branch

Forgejo's web interface may refuse to rename a branch, for example the default branch or a
protected one. The command line always works. Example: renaming `Main` to `main`.

On your machine, in your checkout:

```bash
git fetch origin
```

```bash
git branch -m Main main
```

```bash
git push -u origin main
```

- `git fetch origin`: get the latest commits from Forgejo first.
- `git branch -m Main main`: rename (`-m` = move) your local branch. Commits and history stay
  the same.
- `git push -u origin main`: create `main` on Forgejo with the same commits. `-u` makes your
  local `main` track it, so later `git pull` and `git push` need no branch name.

Then, in Forgejo:

1. **Settings → Repository → Default Branch**: choose `main` and save. Forgejo won't delete the
   default branch, so this has to come first.
2. **Settings → Branches**: if a protection rule names the old branch, change it to the new
   name.
3. Open pull requests that target the old branch: edit each one and change its target branch.

Back on your machine, delete the old branch on Forgejo:

```bash
git push origin --delete Main
```

The push mirror copies both changes to the server: the new branch arrives (and deploys if it is
in `DEPLOY_TARGETS`), and the old one is deleted (the hook logs it and leaves the site online).
If the renamed branch is a deploy branch, update `DEPLOY_TARGETS` **before** you push the new
name.

Anyone else with a clone runs:

```bash
git fetch --prune origin && git branch -m Main main && git branch -u origin/main main
```

- `--prune`: forget branches that were deleted on Forgejo (here `origin/Main`).
- `git branch -u origin/main main`: make the local `main` track the new branch on Forgejo.

### One repository, several sites

You can keep several doc sites in this one repository, one branch each. For example:

| Branch | Holds | Deploys to |
| --- | --- | --- |
| `main` | The template: shared components, deploy scripts, examples and setup docs. The source of truth. | Nothing, or a preview site |
| `cookies` | The cookies docs | `/var/www/cookies` → `https://cookies.hyperlk.com` |
| `tech-guide` | A tech guide | `/var/www/tech-guide` → `https://tech.example.com` |

The hook config for that layout:

```bash
DEPLOY_TARGETS="${DEPLOY_TARGETS:-
cookies      /var/www/cookies      https://cookies.hyperlk.com
tech-guide   /var/www/tech-guide   https://tech.example.com
}"
```

Every site branch starts as a copy of `main` and gets its own title, URL and pages. A push to
`cookies` rebuilds only the cookies site, and a push to `main` deploys nothing. If one push
changes several site branches, each is built in turn, and a failed build stops only that site.

#### Add a site branch

**1. Create the branch from `main`** on your machine:

```bash
git fetch origin && git switch -c tech-guide origin/main
```

- `git switch -c tech-guide origin/main`: create the branch `tech-guide` starting from the
  latest `main` on Forgejo, and switch to it.

**2. Make it its own site.** Keep these changes to the files that belong to one site, so that
updates from `main` merge cleanly later:

- `astro.config.mjs`: the `title`, `site` (the URL), `footerText`, `navLinks`, the sidebar and
  `siteVersion`.
- `src/content/docs/`: replace the pages with this site's pages.
- `public/`: the favicon and other site-specific files.

Check it locally with `npm run dev`, then commit and push:

```bash
git add -A && git commit -m "tech-guide: initial site" && git push -u origin tech-guide
```

**3. Prepare the server.** On the production server, create the web root, owned by `git`
(see [step 1.4](#14-create-the-web-root) for what each part does):

```bash
sudo mkdir -p /var/www/tech-guide && sudo chown git:git /var/www/tech-guide
```

Add the branch to `DEPLOY_TARGETS` in `deploy/post-receive` on `main`, and copy the hook to the
server again ([step 1.5](#15-create-the-bare-repository-and-install-the-hook)).

**4. Add a Caddy site block** for the new address, the same as the cookies one with a different
name and root, then validate and reload Caddy
([section 2](#2-configure-caddy-docker)). The Docker mount already covers all of `/var/www`:

```text
tech.example.com {
	encode gzip
	root * /var/www/tech-guide
	try_files {path} {path}.html
	file_server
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
}
```

Point the domain's DNS at the server so Caddy can get a certificate.

**5. Protect the branch** in Forgejo (**Settings → Branches**), the same as `main`
([Protect `main`](#protect-main)).

**6. Deploy it.** Push to the branch, or run the hook by hand for it
([Re-run the deploy on the server](#re-run-the-deploy-on-the-server)).

#### Day-to-day with several sites

- **Content for one site:** branch off that site's branch, then open a pull request back into
  it. For example, `git switch -c cookies-new-page origin/cookies`, then a PR from
  `cookies-new-page` into `cookies`. Merging deploys that site.
- **Changes for every site** (components, theme, deploy scripts, examples): make them on `main`
  through the usual `dev` → `main` pull request. Then bring them into each site with a pull
  request **from `main` into the site branch**. Merging it redeploys that site.
- **Roll back one site:** revert on its branch, or run the hook by hand with an older commit of
  that branch. The other sites aren't affected.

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
sudo -u git -H bash -c 'cd ~/repos/cookies.git && echo "0000000000000000000000000000000000000000 $(git rev-parse --verify main) refs/heads/main" | GIT_DIR=. hooks/post-receive'
```

- `cd ~/repos/cookies.git`: hooks expect to run inside the bare repo.
- `echo "0000… <sha> refs/heads/main"`: a hook reads `<old commit> <new commit> <branch>` lines
  from Git. This fakes the line Git would send when `main` moves to `<sha>`.
  `$(git rev-parse --verify main)` is the commit `main` points to now. If it prints
  `fatal: Needed a single revision`, the server has no branch called `main` (check the exact
  name, including capitals, with `branch -v`).
- `GIT_DIR=. hooks/post-receive`: run the hook as if Git had started it.

The output shows on screen and is also added to `deploy.log`.

To redeploy **another deploy branch**, replace `main` with its name in both places, for
example `$(git rev-parse --verify cookies) refs/heads/cookies`. The branch must be listed in
`DEPLOY_TARGETS`; the hook uses that line's web root and URL.

To deploy **any other commit** that is in the bare repo, for example to roll back, replace
`$(git rev-parse --verify main)` with that commit's SHA.

### Deploy with `deploy/manual-deploy.sh`

The script clones the repo, checks out a ref, runs `fnm use` with `.node-version`, installs from
the lockfile, builds, and syncs `dist/`. It refuses to publish if the build fails. Most of the
time the command above is all you need. Use the script when you want `--dry-run` or a build
from somewhere other than the bare repo.

**On the production server**, as `git`, from the bare repo:

```bash
sudo -u git -H bash -c 'cd ~ && git -C repos/cookies.git show main:deploy/manual-deploy.sh > manual-deploy.sh'
```

```bash
sudo -u git -H bash -c 'cd ~ && bash manual-deploy.sh local --source ~/repos/cookies.git --ref main'
```

The first command saves the script from `main` into `/home/git/manual-deploy.sh`; the second
runs it. Add `--dry-run` to see what would change without publishing.

For another site branch, give its branch, web root and URL, for example:

```bash
sudo -u git -H bash -c 'cd ~ && SITE_URL=https://tech.example.com bash manual-deploy.sh local --source ~/repos/cookies.git --ref tech-guide --web-root /var/www/tech-guide'
```

**From your machine over SSH** (`remote USER@HOST`): this builds locally and rsyncs `dist/` to
the server, so it needs an SSH login that can write to `/var/www/cookies`. With this setup only
`git` can, and `git` only accepts Git commands, so use the server commands above instead.

Options: `--web-root DIR` (default `/var/www/cookies`) and `--dry-run`. Environment variables:
`SITE_URL`, `SSH_OPTS="-p 2222"`, `BUILD_DIR` and `FNM_PATH`.

### Roll back to a previous audited commit

First, find a good commit:

```bash
git log --first-parent --oneline origin/main       # one line per publish
```

On the server, `sudo cat /home/git/.cache/cookies-build/DEPLOYED_REV.main` shows what is live
now (use the branch name for other sites, for example `DEPLOYED_REV.cookies`).

**1. Preferred: revert through the normal workflow.** This keeps the audit trail intact.

```bash
git switch dev && git pull --ff-only
git revert --no-edit <bad-commit>         # for a merge commit: git revert -m 1 <merge-commit>
git push origin dev
# open PR dev → main, review, merge → the mirror and hook redeploy
```

**2. Emergency: put an old build live now, then fix `main`.** Republish a known-good commit
without touching Git history. On the production server:

```bash
sudo -u git -H bash -c 'cd ~/repos/cookies.git && echo "0000000000000000000000000000000000000000 <good-sha> refs/heads/main" | GIT_DIR=. hooks/post-receive'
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
Neither Starlight nor lucode-starlight has this option, so this repo adds it. It's **optional**:
configure it, or switch it off, in the "Optional features" block at the top of
`astro.config.mjs`:

```js
const siteVersion = {
  enabled: true,          // false removes the badge completely
  label: 'v0.1.0',        // the text shown; update it when you release
  link: changelog.enabled ? '/changelog/' : undefined,   // optional: makes the badge a link
};
```

**To turn it off**, set `enabled: false`. The badge is removed, and the header is exactly the
theme's own: nothing of this feature is left in the page. Leaving `label` empty (`''`) does the
same.

`link` points the badge to the [changelog](#changelog) while that is enabled, and the badge is
plain text when it isn't. Set any other URL, or `undefined` for no link.

How it works: lucode-starlight's header imports its site title directly, so Starlight's
`components.SiteTitle` override can't replace it. `src/lib/site-version/vite-plugin.mjs`
redirects that one import to `src/components/SiteTitle.astro`, which renders the theme's own
site title followed by the badge. When `enabled` is `false`, nothing is redirected. If a future
theme update renames that file, the badge silently disappears and the site still builds.

## Changelog

The site has an optional **Changelog** page (`/changelog/`, linked from the sidebar and the version badge)
that lists what changed in the docs, newest first. It is generated from Git history on every
build, so there is nothing to write or update by hand.

**What counts as a change:** only commits that change pages in `src/content/docs/` (`.md`,
`.mdx`, `.mdoc`). Changes to `astro.config.mjs`, components, styles, images or deploy scripts
never appear. A pull request that changes both shows only its page changes.

**One entry per merged pull request.** The page reads the history of the branch being built
with `git log --first-parent`, so the small commits inside a pull request don't appear one by
one. Each entry shows:

- the date it was merged, as a heading for all entries from that day
- the pull request's title, and the short commit ID for audits
- which pages were **added**, **updated** or **removed**, linked to the current pages

Each site branch (see [One repository, several sites](#one-repository-several-sites)) gets
its own changelog, because each branch has its own history.

**Control an entry from the merge message.** When you merge in Forgejo, you can add a line
to the merge commit message:

| Line in the merge message | Effect |
| --- | --- |
| *(nothing)* | The entry uses the pull request title. |
| `Changelog: Clearer steps for installing Node` | The entry uses this text instead. |
| `Changelog: skip` | The change is left out, for example for typo fixes. |

The same lines work in a commit you push straight to the branch.

**To turn it off**, set `enabled: false` in the "Optional features" block at the top of
`astro.config.mjs`:

```js
const changelog = {
  enabled: false,
};
```

The page isn't built, Git isn't read, and the sidebar link and the version badge's link go
away with it.

**Page settings** are at the top of `src/lib/changelog/ChangelogPage.astro`: the page title and
description, `LIMIT` (the most entries to show; `0` shows all) and the date format.

The page needs the full Git history. The deploy hook and normal clones have it. In a shallow
clone (`git clone --depth ...`), the build prints a warning and the page only shows the recent
history. Run `git fetch --unshallow` to fix that.

## Videos

Embed a video with the same syntax as an image. Put the file in `public/` and write:

```md
![Training video](/Training1.mp4)
```

The page shows a video player with play, volume and full-screen controls. It's as wide as the
video, and shrinks to fit narrow screens. Files in `public/` are served from the site root, so
`public/Training1.mp4` is `/Training1.mp4`, the same as images.

- **Alt text** (`Training video`) is read out by screen readers. It's also the text of a
  download link that browsers without video support show instead of the player.
- **A title** in quotes after the path becomes a tooltip: `![Training video](/Training1.mp4 "Week 1")`.
- **File types:** `.mp4`, `.m4v`, `.webm`, `.ogv` and `.mov`. Any other path stays an image.
- **File names:** avoid spaces. If a name has one, write it as `%20`, as with images:
  `![Training](/training%201.mp4)`.
- **Subfolders** work too: `public/videos/safety.mp4` is `/videos/safety.mp4`.
- **Full URLs** work too, for a video hosted elsewhere: `![Demo](https://media.example.com/demo.mp4)`.

This works in `.md` and `.mdx` pages. For more control (autoplay, looping, a preview image),
write the HTML yourself. That works in both file types too:

```html
<video controls muted loop playsinline poster="/videos/safety-poster.jpg" style="max-width:100%">
  <source src="/videos/safety.mp4" type="video/mp4" />
</video>
```

**Use MP4 (H.264 video, AAC audio).** It plays in every browser. Some `.mov` files from phones
use other codecs that Chrome and Firefox can't play. To convert and shrink a video with
[ffmpeg](https://ffmpeg.org):

```bash
ffmpeg -i input.mov -c:v libx264 -crf 26 -preset slow -c:a aac -b:a 128k -movflags +faststart public/Training1.mp4
```

- `-c:v libx264`: encode the video as H.264.
- `-crf 26`: quality. Lower numbers mean better quality and bigger files (18 to 28 is typical).
- `-preset slow`: take longer to compress, for a smaller file.
- `-c:a aac -b:a 128k`: AAC audio at 128 kbit/s.
- `-movflags +faststart`: put the index at the start of the file, so playback starts before
  the whole file has downloaded.

**Keep videos small.** Every file in `public/` is stored in Git forever, even after you delete
it, and every clone and deploy downloads it. A few short clips are fine. For long or many
videos, host them outside the repo, for example in their own folder on the production server
that Caddy serves, and link them with a full URL.

How it works: `src/lib/markdown/video-plugin.mjs` is a plugin for Sätteri, Astro's Markdown
processor. It turns each image whose path ends in a video extension into a `<video>` element.
It's registered in `astro.config.mjs` under `markdown.processor`.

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
│   ├── lib/changelog/            # Changelog: page, git history reader, on/off integration
│   ├── lib/markdown/             # Markdown plugin: ![alt](/clip.mp4) embeds a video
│   ├── content.config.ts         # docs collection: Lucode schema extension + envVars
│   └── content/docs/
│       ├── index.mdx             # landing page (splash)
│       ├── guides/getting-started.mdx
│       ├── guides/using-environment-variables.md   # Environments authoring guide
│       ├── guides/docker-compose-example.md        # Environments example (plain .md)
│       └── operations/deployment-and-auditing.mdx   # mirrors the ops guide below
└── deploy/
    ├── post-receive              # hook for the production bare repo: build + deploy the branches in DEPLOY_TARGETS
    ├── manual-deploy.sh          # manual / fallback deploy (on the VPS or over SSH)
    └── Caddyfile                 # Caddy site block for cookies.hyperlk.com + error_handling snippet
```
