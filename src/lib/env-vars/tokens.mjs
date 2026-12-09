// @ts-check
/**
 * Shared token syntax for the Environments feature. Used at build time by the
 * Expressive Code plugin and in the browser by the Environments bar.
 *
 *   {{KEY}}   primary syntax
 *   __KEY__   alternative syntax (handy inside YAML/strings where braces are awkward)
 *
 * KEY: uppercase letters, digits and underscores, starting with a letter and
 * not ending with an underscore. Examples: USERNAME, DATA_DIR, PUID.
 *
 * Escaping: put a backslash in front of a token to print it literally:
 *   \{{KEY}}  ->  {{KEY}}     \__KEY__  ->  __KEY__
 */

export const KEY_SOURCE = '[A-Z](?:[A-Z0-9_]*[A-Z0-9])?';
export const KEY_RE = new RegExp(`^${KEY_SOURCE}$`);

const TOKEN_SOURCE = `\\{\\{(${KEY_SOURCE})\\}\\}|__(${KEY_SOURCE})__`;

/** Fresh global regexp matching unescaped tokens. Group 1 or 2 holds the key. */
export const tokenRegExp = () => new RegExp(TOKEN_SOURCE, 'g');

/** Fresh global regexp matching backslash-escaped tokens. */
export const escapedTokenRegExp = () => new RegExp(`\\\\(?:${TOKEN_SOURCE})`, 'g');

/**
 * Private-use characters that stand in for the opening "{{" / "__" of an escaped
 * token between build steps, so later steps don't treat it as a real token.
 * They never reach the reader: they are turned back into "{{" / "__".
 */
export const ESC_BRACES = '';
export const ESC_UNDERSCORES = '';

/** `\{{KEY}}` -> `<ESC_BRACES>KEY}}`, `\__KEY__` -> `<ESC_UNDERSCORES>KEY__` */
export const protectEscapes = (/** @type {string} */ text) =>
  text.replace(escapedTokenRegExp(), (match) =>
    match.startsWith('\\{{') ? ESC_BRACES + match.slice(3) : ESC_UNDERSCORES + match.slice(3),
  );

/** Turns the escape stand-ins back into literal "{{" / "__". */
export const restoreEscapes = (/** @type {string} */ text) =>
  text.replaceAll(ESC_BRACES, '{{').replaceAll(ESC_UNDERSCORES, '__');

/**
 * Replaces tokens in `template` with values from `values` (a Map of key -> value).
 * Tokens whose key has no non-empty value are left as they are.
 */
export const substitute = (
  /** @type {string} */ template,
  /** @type {Map<string, string>} */ values,
) =>
  restoreEscapes(
    template.replace(tokenRegExp(), (match, k1, k2) => {
      const value = values.get(k1 ?? k2);
      return value ? value : match;
    }),
  );
