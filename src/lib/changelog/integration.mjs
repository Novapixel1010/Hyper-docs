// @ts-check
/**
 * Adds the changelog page (/changelog/) when it is enabled in astro.config.mjs.
 * When disabled, the page isn't built at all and git isn't read.
 *
 * @param {{ enabled?: boolean }} [options]
 * @returns {import('astro').AstroIntegration}
 */
export function docsChangelog({ enabled = true } = {}) {
  return {
    name: 'docs-changelog',
    hooks: {
      'astro:config:setup': ({ injectRoute }) => {
        if (!enabled) return;
        injectRoute({
          pattern: '/changelog',
          entrypoint: new URL('./ChangelogPage.astro', import.meta.url),
        });
      },
    },
  };
}
