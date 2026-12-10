// @ts-check
/**
 * Site version badge: shows a small version label (e.g. "v1.0.0") next to the
 * site title in the header. Configured in astro.config.mjs:
 *
 *   siteVersionBadge({ enabled: true, label: 'v1.0.0', link: '/changelog/' })
 *
 * How it works: lucode-starlight's Header imports its SiteTitle with a relative
 * import, so Starlight's `components.SiteTitle` override can't reach it. When
 * the badge is enabled, this Vite plugin points that one import at
 * src/components/SiteTitle.astro, which renders lucode's own SiteTitle plus the
 * badge. When disabled, nothing is redirected and the header is untouched.
 */
import { fileURLToPath } from 'node:url';

const WRAPPER = fileURLToPath(new URL('../../components/SiteTitle.astro', import.meta.url));
const VIRTUAL_ID = 'virtual:site-version';
const RESOLVED_VIRTUAL_ID = '\0' + VIRTUAL_ID;

/**
 * @typedef {object} SiteVersionOptions
 * @property {boolean} [enabled=true] Show the badge.
 * @property {string} label Text of the badge, e.g. "v1.0.0".
 * @property {string} [link] Optional URL the badge links to (e.g. a changelog page).
 */

/** @param {SiteVersionOptions} options */
export function siteVersionBadge(options) {
  const enabled = options.enabled !== false && Boolean(options.label?.trim());
  const data = enabled ? { label: options.label.trim(), link: options.link ?? null } : null;

  /** @type {import('vite').Plugin} */
  const plugin = {
    name: 'site-version-badge',
    enforce: 'pre',
    resolveId(source, importer) {
      if (source === VIRTUAL_ID) return RESOLVED_VIRTUAL_ID;
      if (
        data &&
        source === './SiteTitle.astro' &&
        importer?.replaceAll('\\', '/').includes('lucode-starlight/components/overrides/Header.astro')
      ) {
        return WRAPPER;
      }
      return null;
    },
    load(id) {
      if (id === RESOLVED_VIRTUAL_ID) return `export default ${JSON.stringify(data)};`;
      return null;
    },
  };
  return plugin;
}
