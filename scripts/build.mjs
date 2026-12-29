// Bundles everything into one dist/index.html, so it runs as a web page or inside an Android WebView.
import { build, context } from 'esbuild';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';

const root = new URL('..', import.meta.url).pathname;
const serve = process.argv.includes('--serve');

async function page(js) {
  const fonts = await Promise.all([500, 600].map(async (w) => {
    const f = await readFile(`${root}node_modules/@fontsource/saira-semi-condensed/files/saira-semi-condensed-latin-${w}-normal.woff2`, 'base64');
    return `@font-face{font-family:Saira;font-weight:${w};src:url(data:font/woff2;base64,${f}) format("woff2")}`;
  }));
  const html = await readFile(`${root}src/client/index.html`, 'utf8');
  // Function replacements: bundled code may contain "$&", which a string replacement would expand.
  const out = html.replace('/*FONTS*/', () => fonts.join('\n')).replace('/*GAME*/', () => js.replaceAll('</script', '<\\/script'));
  await mkdir(`${root}dist`, { recursive: true });
  await writeFile(`${root}dist/index.html`, out);
  console.log(`dist/index.html ${(Buffer.byteLength(out) / 1024).toFixed(0)} KB`);
}

const options = {
  entryPoints: [`${root}src/client/main.ts`], bundle: true, format: 'esm', target: 'es2022',
  minify: !serve, write: false, logLevel: 'info', legalComments: 'none',
  loader: { '.webp': 'dataurl', '.mp3': 'binary', '.bin': 'binary' },
};

if (serve) {
  const ctx = await context({
    ...options,
    plugins: [{ name: 'page', setup: (b) => b.onEnd((r) => (r.errors.length ? undefined : page(r.outputFiles[0].text))) }],
  });
  await ctx.watch();
  const port = Number(process.env.PORT ?? 5173);
  createServer(async (_req, res) => {
    try { res.setHeader('content-type', 'text/html; charset=utf-8'); res.end(await readFile(`${root}dist/index.html`)); }
    catch { res.statusCode = 503; res.end('Building, reload in a moment'); }
  }).listen(port, () => console.log(`http://localhost:${port}`));
} else {
  await page((await build(options)).outputFiles[0].text);
}
