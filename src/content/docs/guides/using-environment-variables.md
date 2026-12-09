---
title: Using Environment Variables
description: Add an Environments bar to any Markdown page so readers can fill in their own usernames, paths, domains and ports.
---

Any page can ask the reader for their own values, such as a username, a data directory or a
domain. Code blocks on that page then show those values, and the **Copy** button copies them. It
works in plain `.md` files, with no imports and no MDX. See it in action in
[Example: Docker Compose](/guides/docker-compose-example/).

## Enable the Environments bar on a page

Add an `envVars` list to the page's frontmatter:

```md
---
title: Install the agent
envVars:
  - key: USERNAME          # token name: {{USERNAME}}
    label: System username # label shown next to the input
    default: ubuntu        # value used until the reader types their own
    placeholder: e.g. deploy   # optional hint in the empty input
  - key: DATA_DIR
    label: Stacks directory
    default: /opt/stacks
---
```

Then use the tokens in any fenced code block on that page:

````md
```bash
sudo chown -R \{{USERNAME}}: \{{DATA_DIR}}
```
````

| Field         | Required | Description                                                                 |
| ------------- | -------- | --------------------------------------------------------------------------- |
| `key`         | yes      | `UPPER_SNAKE_CASE` name, used as `{{KEY}}` in code. Must be unique per page. |
| `label`       | yes      | Human-readable label shown in the bar.                                      |
| `default`     | no       | Value shown before the reader changes it. Numbers are fine (`default: 1000`). |
| `placeholder` | no       | Hint shown in the input while it is empty. Defaults to `default`.           |

Pages **without** `envVars` render exactly as before: no bar, no script, and any `{{KEY}}` text
stays untouched.

## What the reader gets

- One input per variable, plus **Reset to defaults**.
- Code blocks update as they type. Substituted values get a subtle highlight, and hovering one
  shows which input it came from.
- The **Copy** button copies the substituted text, not the `{{KEY}}` placeholders.
- Values are saved in the browser's `localStorage` as `docs_env_<KEY>` (for example
  `docs_env_USERNAME`). Any other page that declares the **same key** starts with the saved
  value, so readers type it once. Values also sync between open tabs.
- Clearing an input falls back to the default. If the default is empty too, the original
  `{{KEY}}` token is shown again.
- Nothing is sent anywhere. The values never leave the reader's browser.

## Shared variable names

Use these names whenever a page needs one of these values, so a reader's input carries over to
every page:

| Key        | Meaning                                             | Suggested default   |
| ---------- | --------------------------------------------------- | ------------------- |
| `USERNAME` | Login / system user on the server                   | `ubuntu`            |
| `DATA_DIR` | Base directory for stacks, volumes and config       | `/opt/stacks`       |
| `DOMAIN`   | Public domain or hostname                           | `docs.example.com`  |
| `PUID`     | Numeric user ID for containers (`id -u`)            | `1000`              |
| `PGID`     | Numeric group ID for containers (`id -g`)           | `1000`              |
| `TZ`       | IANA time zone                                      | `Etc/UTC`           |
| `PORT`     | Main published port of the service being described | `8080`              |
| `SERVER`   | SSH host or IP of the server                        | `203.0.113.10`      |

Rules for new names:

- `UPPER_SNAKE_CASE` only. Start with a letter and don't end with `_`.
- Reuse an existing name if the meaning is the same. Pick a new name if it differs, for example
  `BACKUP_DIR` rather than reusing `DATA_DIR`.
- Keep labels and defaults consistent across pages. The label is per page, but the stored value
  is shared by key.
- Never use variables for secrets. Values are stored in plain text in the browser.

## Token syntax

| You write                 | Readers see                       |
| ------------------------- | --------------------------------- |
| `{{USERNAME}}`            | their value (highlighted)         |
| `__USERNAME__`            | their value (alternative syntax)  |
| `\{{USERNAME}}`           | the literal text `{{USERNAME}}`   |
| `\__USERNAME__`           | the literal text `__USERNAME__`   |
| `{{.Name}}`, `{{ .Values.x }}` | unchanged (not a token)       |

- Tokens work in **fenced code blocks** (all languages) and in code-block titles
  (`title="{{DATA_DIR}}/docker-compose.yml"`). On pages with `envVars` they also work in
  **inline code**.
- A token is replaced only if its key is declared in that page's `envVars`. Any other
  `{{SOMETHING}}` is left as it is.
- Tokens can sit anywhere in a line, even inside quotes or paths:
  `"{{DATA_DIR}}/app:/config"`.
- `__KEY__` is useful where braces would clash with the surrounding language. Prefer `{{KEY}}`
  everywhere else.

### Escaping literal tokens

You only need to escape **uppercase** tokens. Go templates, Helm, Jinja and Docker format strings
such as `{{.Names}}`, `{{ .Values.image }}` or `{{ item }}` are never tokens and need no escaping.

To show an uppercase token literally, put a backslash in front of it. The backslash is removed
from the output and from the copied text:

````md
```yaml
# Documenting a template that itself uses \\{{TOKENS}}:
greeting: "Hello \\{{NAME}}"
```
````

renders as:

```yaml
# Documenting a template that itself uses \{{TOKENS}}:
greeting: "Hello \{{NAME}}"
```

On pages **without** `envVars`, inline code is not processed at all, so the backslash would stay
visible there. In that case, just write the token without one.

## How it works

- `src/content.config.ts` adds `envVars` to the docs schema, so invalid keys and duplicates fail
  the build with a clear error.
- `src/lib/env-vars/expressive-code-plugin.mjs` runs at build time. It wraps each token in a
  `<span class="env-token">` (even when syntax highlighting splits it up) and stores the
  original copy text in `data-env-template` on the Copy button.
- `src/components/MarkdownContent.astro` overrides Starlight's `MarkdownContent`. It wraps the
  lucode-starlight version and adds `EnvBar.astro` when the page has `envVars`.
- `src/lib/env-vars/client.ts` runs in the browser. It reads and saves values, rewrites the token
  spans from snapshots of the original markup, and rebuilds the Copy button's `data-code` (the
  attribute Expressive Code copies from) on every keystroke.
