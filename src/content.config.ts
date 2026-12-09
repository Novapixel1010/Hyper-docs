import { defineCollection } from 'astro:content';
import { z } from 'astro/zod';
import { docsLoader, i18nLoader } from '@astrojs/starlight/loaders';
import { docsSchema, i18nSchema } from '@astrojs/starlight/schema';
import { ExtendDocsSchema } from 'lucode-starlight/schema';
import { KEY_RE } from './lib/env-vars/tokens.mjs';

/**
 * One entry of the `envVars` frontmatter array. Declaring it on a page shows the
 * Environments bar and lets `{{KEY}}` tokens in that page's code blocks update live.
 */
const envVarSchema = z.object({
  /** Token name used in code blocks: `{{KEY}}` (or `__KEY__`). */
  key: z
    .string()
    .regex(KEY_RE, 'envVars key must be UPPER_SNAKE_CASE, e.g. DATA_DIR'),
  /** Label shown next to the input. */
  label: z.string(),
  /** Value used until the reader types their own. Numbers are accepted (PUID: 1000). */
  default: z.union([z.string(), z.number()]).transform(String).default(''),
  /** Optional hint shown inside the empty input. */
  placeholder: z.string().optional(),
});

export const envVarsSchema = z
  .array(envVarSchema)
  .refine((vars) => new Set(vars.map((v) => v.key)).size === vars.length, {
    message: 'envVars keys must be unique within a page',
  });

export type EnvVar = z.infer<typeof envVarSchema>;

export const collections = {
  docs: defineCollection({
    loader: docsLoader(),
    schema: docsSchema({
      extend: ExtendDocsSchema.extend({ envVars: envVarsSchema.optional() }),
    }),
  }),
  // Optional UI-string overrides (src/content/i18n/<lang>.json).
  i18n: defineCollection({ loader: i18nLoader(), schema: i18nSchema() }),
};
