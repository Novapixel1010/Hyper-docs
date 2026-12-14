// Lets Markdown image syntax embed videos:
//
//   ![Training video](/Training1.mp4)
//   ![Training video](/videos/training%201.webm "Shown as a tooltip")
//
// Any image whose path ends in a video extension becomes a <video> player
// with controls. The alt text becomes the player's accessible name and the
// fallback link text. Works in .md and .mdx pages.
//
// This is a hast plugin for Sätteri, Astro 7's default Markdown processor.
// It is registered in astro.config.mjs: markdown.processor = satteri({ hastPlugins }).
const VIDEO_TYPES = {
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  webm: 'video/webm',
  ogv: 'video/ogg',
  // No type for .mov: Chrome rejects "video/quicktime" but plays most
  // .mov files (H.264) when the browser is left to check the file itself.
  mov: '',
};

function videoType(src) {
  const path = String(src).split(/[?#]/)[0];
  const ext = path.slice(path.lastIndexOf('.') + 1).toLowerCase();
  return ext in VIDEO_TYPES ? VIDEO_TYPES[ext] : undefined;
}

/** @returns {import('satteri').HastPluginDefinition} */
export function videoPlugin() {
  return {
    name: 'markdown-video',
    element: {
      filter: ['img'],
      visit(node, ctx) {
        const { src, alt, title } = node.properties ?? {};
        if (typeof src !== 'string') return;
        const type = videoType(src);
        if (type === undefined) return;

        const label = typeof alt === 'string' && alt ? alt : 'Video';
        ctx.replaceNode(node, {
          type: 'element',
          tagName: 'video',
          properties: {
            controls: true,
            preload: 'metadata',
            playsInline: true,
            ariaLabel: label,
            ...(typeof title === 'string' && title ? { title } : {}),
            className: ['md-video'],
            style: 'display:block;max-width:100%;height:auto;border-radius:0.5rem',
          },
          children: [
            { type: 'element', tagName: 'source', properties: type ? { src, type } : { src }, children: [] },
            {
              type: 'element',
              tagName: 'a',
              properties: { href: src },
              children: [{ type: 'text', value: `Download: ${label}` }],
            },
          ],
        });
      },
    },
  };
}
