// @ts-check
import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';
import lucode from 'lucode-starlight';

// Set SITE_URL at build time (e.g. in the post-receive hook) to get correct
// canonical URLs and sitemap entries. Falls back to a placeholder.
const site = process.env.SITE_URL ?? 'https://docs.example.com';

// https://astro.build/config
export default defineConfig({
  site,
  integrations: [
    starlight({
      title: 'Hyper Docs',
      description: 'Project documentation, built with Astro Starlight and the Lucode theme.',
      favicon: '/favicon.svg',
      lastUpdated: true,
      plugins: [
        lucode({
          navLinks: [
            { label: 'Docs', link: '/guides/getting-started/' },
            { label: 'Operations', link: '/operations/deployment-and-auditing/' },
          ],
        }),
      ],
      sidebar: [
        {
          label: 'Start Here',
          items: [{ label: 'Getting Started', link: '/guides/getting-started/' }],
        },
        {
          label: 'Operations',
          items: [
            { label: 'Deployment & Auditing', link: '/operations/deployment-and-auditing/' },
          ],
        },
      ],
    }),
  ],
});
