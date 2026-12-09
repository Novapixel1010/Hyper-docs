---
title: 'Example: Docker Compose Stack'
description: Deploy a reverse proxy, an app and a database with Docker Compose, using your own username, paths and domain.
envVars:
  - key: USERNAME
    label: System username
    default: ubuntu
    placeholder: e.g. deploy
  - key: DATA_DIR
    label: Stacks directory
    default: /opt/stacks
  - key: DOMAIN
    label: Domain
    default: docs.example.com
  - key: PUID
    label: User ID (PUID)
    default: 1000
  - key: PGID
    label: Group ID (PGID)
    default: 1000
  - key: TZ
    label: Time zone
    default: Etc/UTC
    placeholder: e.g. Europe/Berlin
---

This page is a plain `.md` file. The **Environments** bar above comes from the `envVars`
frontmatter. Change a value there and every code block below updates. The **Copy** button copies
your values too.

## 1. Prepare the directories

Run as `{{USERNAME}}` on the server:

```bash
sudo mkdir -p {{DATA_DIR}}/app/{caddy,data,db}
sudo chown -R {{USERNAME}}:{{USERNAME}} {{DATA_DIR}}/app
cd {{DATA_DIR}}/app
id {{USERNAME}}   # check that uid/gid match PUID={{PUID}} / PGID={{PGID}}
```

## 2. Create `docker-compose.yml`

```yaml title="{{DATA_DIR}}/app/docker-compose.yml"
services:
  caddy:
    image: caddy:2
    restart: unless-stopped
    ports:
      - "80:80"
      - "443:443"
    volumes:
      - {{DATA_DIR}}/app/caddy/Caddyfile:/etc/caddy/Caddyfile:ro
      - {{DATA_DIR}}/app/caddy/data:/data
    environment:
      - TZ={{TZ}}

  app:
    image: ghcr.io/linuxserver/code-server:latest
    restart: unless-stopped
    environment:
      - PUID={{PUID}}
      - PGID={{PGID}}
      - TZ={{TZ}}
      - DEFAULT_WORKSPACE=/config/workspace
      - PROXY_DOMAIN={{DOMAIN}}
    volumes:
      - {{DATA_DIR}}/app/data:/config
    depends_on:
      - db

  db:
    image: postgres:17
    restart: unless-stopped
    environment:
      POSTGRES_USER: {{USERNAME}}
      POSTGRES_PASSWORD_FILE: /run/secrets/db_password
      TZ: {{TZ}}
    volumes:
      - {{DATA_DIR}}/app/db:/var/lib/postgresql/data
```

## 3. Point Caddy at the app

```text title="{{DATA_DIR}}/app/caddy/Caddyfile"
{{DOMAIN}} {
	encode zstd gzip
	reverse_proxy app:8443
}
```

## 4. Start and check the stack

```bash
cd {{DATA_DIR}}/app
docker compose up -d
docker compose ps --format 'table {{.Name}}\t{{.Status}}'
curl -I https://{{DOMAIN}}
```

The `ps` command above uses Docker's own Go-template syntax (`{{.Name}}`). That is left alone,
because only `UPPERCASE` names are tokens. To show a literal uppercase token, see
[Escaping literal tokens](/guides/using-environment-variables/#escaping-literal-tokens).
