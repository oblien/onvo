import { fileURLToPath } from 'node:url';
export const src = (name) => fileURLToPath(new URL(name, import.meta.url));

export function browserBundle(input, output, format = 'esm') {
  return {
    entryPoints: [src(input)],
    outfile: src(output),
    bundle: true,
    format,
    target: 'es2022',
    minify: true,
    loader: { '.html': 'text', '.css': 'text', '.png': 'dataurl' },
  };
}
