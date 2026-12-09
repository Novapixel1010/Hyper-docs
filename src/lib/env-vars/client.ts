/**
 * Browser side of the Environments feature.
 *
 * - Fills inputs from localStorage (`docs_env_<KEY>`), falling back to defaults.
 * - Sets the text of every `.env-token` span (created at build time by the
 *   Expressive Code plugin) to the current value, highlighting it.
 * - Rebuilds each copy button's `data-code` from its `data-env-template`, so
 *   Expressive Code's Copy button copies the substituted text.
 * - Code outside Expressive Code (inline `code`, plain `pre`) is tokenised here.
 *
 * Everything works from snapshots of the original markup, so changes are
 * reversible: clearing a value restores the original `{{KEY}}` token.
 */
import { substitute, tokenRegExp } from './tokens.mjs';

export const STORAGE_PREFIX = 'docs_env_';

const storage = {
  get(key: string): string | null {
    try {
      return localStorage.getItem(STORAGE_PREFIX + key);
    } catch {
      return null; // storage disabled (privacy mode, sandboxed iframe, ...)
    }
  },
  set(key: string, value: string) {
    try {
      localStorage.setItem(STORAGE_PREFIX + key, value);
    } catch {
      /* ignore */
    }
  },
  remove(key: string) {
    try {
      localStorage.removeItem(STORAGE_PREFIX + key);
    } catch {
      /* ignore */
    }
  },
};

/**
 * Wraps tokens found in code that Expressive Code did not tokenise at build
 * time: inline `code`, plain `pre`, and code-block titles (title="...").
 */
function tokeniseLooseCode(scope: ParentNode) {
  const codes = [
    ...[...scope.querySelectorAll('code')].filter(
      (el) => !el.closest('.expressive-code, [data-env-bar]'),
    ),
    ...scope.querySelectorAll('.expressive-code figcaption .title'),
  ];
  for (const code of codes) {
    const walker = document.createTreeWalker(code, NodeFilter.SHOW_TEXT);
    const textNodes: Text[] = [];
    while (walker.nextNode()) textNodes.push(walker.currentNode as Text);

    for (const node of textNodes) {
      const text = node.data;
      const re = tokenRegExp();
      if (!re.test(text)) continue;
      re.lastIndex = 0;

      const frag = document.createDocumentFragment();
      let last = 0;
      for (const m of text.matchAll(re)) {
        const start = m.index ?? 0;
        if (start > 0 && text[start - 1] === '\\') {
          // Escaped: drop the backslash, keep the token literal.
          frag.append(text.slice(last, start - 1), m[0]);
        } else {
          const span = document.createElement('span');
          span.className = 'env-token';
          span.dataset.envKey = m[1] ?? m[2];
          span.dataset.envRaw = m[0];
          span.textContent = m[0];
          frag.append(text.slice(last, start), span);
        }
        last = start + m[0].length;
      }
      if (last === 0) continue;
      frag.append(text.slice(last));
      node.replaceWith(frag);
    }
  }
}

export function initEnvBar(bar: HTMLElement) {
  if (bar.dataset.envReady) return;
  bar.dataset.envReady = 'true';

  const scope: ParentNode = bar.closest('main') ?? document;
  const inputs = [...bar.querySelectorAll<HTMLInputElement>('input[data-env-key]')];
  const status = bar.querySelector<HTMLElement>('[data-env-status]');
  const byKey = new Map(inputs.map((input) => [input.dataset.envKey!, input]));

  tokeniseLooseCode(scope);

  // Snapshots of the original markup / copy text.
  const tokens = [...scope.querySelectorAll<HTMLElement>('.env-token[data-env-key]')].filter(
    (el) => byKey.has(el.dataset.envKey!),
  );
  const originalHtml = new WeakMap(tokens.map((el) => [el, el.innerHTML]));
  const copyButtons = [...scope.querySelectorAll<HTMLElement>('[data-env-template]')];

  const currentValues = () => {
    const values = new Map<string, string>();
    for (const [key, input] of byKey) {
      values.set(key, input.value.trim() === '' ? input.dataset.envDefault ?? '' : input.value);
    }
    return values;
  };

  const apply = () => {
    const values = currentValues();

    for (const el of tokens) {
      const key = el.dataset.envKey!;
      const value = values.get(key) ?? '';
      if (value === '') {
        el.innerHTML = originalHtml.get(el) ?? el.innerHTML;
        delete el.dataset.envActive;
        el.removeAttribute('title');
        continue;
      }
      el.textContent = el.dataset.envCont !== undefined ? '' : value;
      el.dataset.envActive = '';
      el.title = `${byKey.get(key)?.dataset.envLabel ?? key} (from Environments)`;
    }

    for (const button of copyButtons) {
      button.dataset.code = substitute(button.dataset.envTemplate!, values);
    }
  };

  // Initial values: stored value > default.
  for (const [key, input] of byKey) {
    const stored = storage.get(key);
    if (stored !== null) input.value = stored;
  }

  let announceTimer: number | undefined;
  bar.addEventListener('input', (event) => {
    const input = event.target as HTMLInputElement;
    const key = input.dataset.envKey;
    if (!key) return;
    if (input.value.trim() === '') storage.remove(key);
    else storage.set(key, input.value);
    apply();
    window.clearTimeout(announceTimer);
    announceTimer = window.setTimeout(() => {
      if (status) status.textContent = `Code blocks updated with ${input.dataset.envLabel ?? key}.`;
    }, 600);
  });

  bar.querySelector('[data-env-reset]')?.addEventListener('click', () => {
    for (const [key, input] of byKey) {
      storage.remove(key);
      input.value = input.dataset.envDefault ?? '';
    }
    apply();
    if (status) status.textContent = 'Environment values reset to defaults.';
  });

  // Keep several open tabs in sync.
  window.addEventListener('storage', (event) => {
    if (!event.key?.startsWith(STORAGE_PREFIX)) return;
    const input = byKey.get(event.key.slice(STORAGE_PREFIX.length));
    if (!input) return;
    input.value = event.newValue ?? input.dataset.envDefault ?? '';
    apply();
  });

  apply();
}
