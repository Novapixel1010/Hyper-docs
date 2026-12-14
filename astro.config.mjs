// @ts-check
import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';
import lucode from 'lucode-starlight';
import { pluginEnvVars } from './src/lib/env-vars/expressive-code-plugin.mjs';
import { siteVersionBadge } from './src/lib/site-version/vite-plugin.mjs';
import { satteri } from '@astrojs/markdown-satteri';
import { videoPlugin } from './src/lib/markdown/video-plugin.mjs';
import { docsChangelog } from './src/lib/changelog/integration.mjs';

// ---------------------------------------------------------------------------
// Optional features. Each one can be switched off on its own.
// ---------------------------------------------------------------------------

// Changelog page (/changelog/), generated from the git history of
// src/content/docs. `enabled: false` removes the page and its sidebar link.
const changelog = {
  enabled: true,
};

// Version badge shown next to the site title in the header.
// `enabled: false` removes it; the header is then exactly the theme's own.
// `link` is optional: it makes the badge a link. By default it points to the
// changelog when that's enabled.
const siteVersion = {
  enabled: true,
  label: 'v0.1.0',
  link: changelog.enabled ? '/changelog/' : undefined,
};

// Set SITE_URL at build time (e.g. in the post-receive hook) to get correct
// canonical URLs and sitemap entries. Falls back to a placeholder.
const site = process.env.SITE_URL ?? 'https://cookies.hyperlk.com';

// https://astro.build/config
export default defineConfig({
  site,
  markdown: {
    // Astro's default Markdown processor (Sätteri), plus our plugin that makes
    // `![alt](/clip.mp4)` embed a video player (see README "Videos").
    processor: satteri({ hastPlugins: [videoPlugin()] }),
  },
  vite: {
    plugins: [siteVersionBadge(siteVersion)],
  },
  integrations: [
    docsChangelog(changelog),
    starlight({
      title: 'Hyper Docs',
      description: 'Project documentation, built with Astro Starlight and the Lucode theme.',
      favicon: '/favicon.svg',
      lastUpdated: true,
      // Environments feature: wraps {{KEY}} tokens in code blocks at build time.
      // lucode-starlight merges this with its own Expressive Code settings.
      expressiveCode: {
        plugins: [pluginEnvVars()],
      },
      // Adds the Environments bar above pages that declare `envVars`.
      // It wraps lucode's own MarkdownContent, so the theme styling is kept.
      components: {
        MarkdownContent: './src/components/MarkdownContent.astro',
      },
      plugins: [
        lucode({
          // We intentionally override MarkdownContent (see above).
          warnOverrides: false,
          // Footer text (inline Markdown: **bold**, _italic_, [links](https://...)).
          // Replaces the theme's attribution. The theme shows the footer on
          // splash pages (home, 404); regular doc pages don't have one.
          footerText: '© 2026 Hyper Docs · [cookies.hyperlk.com](https://cookies.hyperlk.com)',
          navLinks: [
            { label: 'Docs', link: '/guides/getting-started/' },
            { label: 'Operations', link: '/operations/deployment-and-auditing/' },
          ],
        }),
      ],
      sidebar: [
        {
          label: 'Start Here',
          items: [
            { autogenerate: { directory: 'guides' } },
          ],
        },
        {
          label: 'Safety & Rules',
          items: [
            { autogenerate: { directory: 'operations' } },
          ],
        },
        // Shown only when the changelog is enabled (see the top of this file).
        ...(changelog.enabled ? [{ label: 'Changelog', link: '/changelog/' }] : []),
      ],
    }),
  ],
});
