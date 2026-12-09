// @ts-check
/**
 * Expressive Code plugin for the Environments feature (build time).
 *
 * 1. Escapes:  `\{{KEY}}` / `\__KEY__` are swapped for private-use stand-ins so
 *    they are never treated as tokens, and restored to literal text at the end.
 * 2. Tokens:   every `{{KEY}}` / `__KEY__` is wrapped in ONE
 *    `<span class="env-token" data-env-key="KEY">`, even when syntax
 *    highlighting splits it into several coloured pieces. The browser script
 *    only has to set that span's text.
 * 3. Copy:     the copy button's `data-code` is kept as the no-JS fallback, and
 *    the original text is also stored in `data-env-template`. The browser script
 *    rebuilds `data-code` from that template whenever a value changes, so the
 *    built-in Copy button copies the substituted text.
 */
import { definePlugin, ExpressiveCodeAnnotation } from '@astrojs/starlight/expressive-code';
import { h, visit } from '@astrojs/starlight/expressive-code/hast';
import { ESC_BRACES, ESC_UNDERSCORES, protectEscapes, restoreEscapes, tokenRegExp } from './tokens.mjs';

class EnvTokenAnnotation extends ExpressiveCodeAnnotation {
  /** @param {{ key: string, raw: string, columnStart: number, columnEnd: number }} opts */
  constructor({ key, raw, columnStart, columnEnd }) {
    // 'latest' renders after syntax highlighting, so EC merges the token's
    // pieces into a single node before handing it to us.
    super({ inlineRange: { columnStart, columnEnd }, renderPhase: 'latest' });
    this.key = key;
    this.raw = raw;
  }

  /** @param {import('@expressive-code/core').AnnotationRenderOptions} opts */
  render({ nodesToTransform }) {
    return nodesToTransform.map((node, i) =>
      h(
        'span.env-token',
        {
          'data-env-key': this.key,
          'data-env-raw': this.raw,
          // Only if another annotation forced a split: later pieces are blanked
          // by the client so the value is shown once.
          ...(i > 0 ? { 'data-env-cont': '' } : {}),
        },
        [node],
      ),
    );
  }
}

const hasStandIns = (/** @type {string} */ s) => s.includes(ESC_BRACES) || s.includes(ESC_UNDERSCORES);

export function pluginEnvVars() {
  return definePlugin({
    name: 'env-vars',
    baseStyles: `
      .env-token[data-env-active] {
        color: var(--env-token-color, inherit);
        background: color-mix(in oklab, var(--sl-color-blue, #3b82f6) 16%, transparent);
        box-shadow: inset 0 -1px 0 color-mix(in oklab, var(--sl-color-blue, #3b82f6) 55%, transparent);
        border-radius: 0.2em;
        transition: background-color 0.2s;
      }
    `,
    hooks: {
      preprocessCode: ({ codeBlock }) => {
        for (const line of codeBlock.getLines()) {
          const protectedText = protectEscapes(line.text);
          if (protectedText !== line.text) line.editText(0, line.text.length, protectedText);
        }
      },
      annotateCode: ({ codeBlock }) => {
        for (const line of codeBlock.getLines()) {
          for (const match of line.text.matchAll(tokenRegExp())) {
            const columnStart = match.index ?? 0;
            line.addAnnotation(
              new EnvTokenAnnotation({
                key: match[1] ?? match[2],
                raw: match[0],
                columnStart,
                columnEnd: columnStart + match[0].length,
              }),
            );
          }
        }
      },
      postprocessRenderedBlockGroup: ({ renderData }) => {
        visit(renderData.groupAst, (node) => {
          if (node.type === 'text' && hasStandIns(node.value)) {
            node.value = restoreEscapes(node.value);
          } else if (node.type === 'element' && typeof node.properties?.dataCode === 'string') {
            const template = node.properties.dataCode;
            if (tokenRegExp().test(template)) node.properties.dataEnvTemplate = template;
            node.properties.dataCode = restoreEscapes(template);
          }
        });
      },
    },
  });
}
