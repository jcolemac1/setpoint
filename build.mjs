import { build } from 'esbuild'
import { readFileSync, writeFileSync, mkdirSync, cpSync, rmSync } from 'node:fs'
import { createHash } from 'node:crypto'

// `node build.mjs` builds the single-file page for Claude. `node build.mjs web` builds the standalone web app.
const web = process.argv.includes('web')
const emulator = process.argv.includes('emulator')
const out = web ? 'dist-web' : 'dist'
if (web) rmSync(out, { recursive: true, force: true })
mkdirSync(out, { recursive: true })

const r = await build({
  entryPoints: [web ? 'src/web/main.tsx' : 'src/main.tsx'], bundle: true, minify: true, format: web ? 'esm' : 'iife', target: ['es2020', 'safari15'],
  jsx: 'automatic', jsxImportSource: 'preact', write: false, legalComments: 'none', metafile: true,
  define: { __EMULATOR__: emulator ? 'true' : 'false', __WEB__: web ? 'true' : 'false' },
  // The web app loads rarely used parts (like the barcode decoder) only when they're opened.
  ...(web ? { splitting: true, outdir: out, entryNames: 'app-[hash]', chunkNames: 'app-c-[hash]' } : {}),
})
const entryOut = web ? Object.entries(r.metafile.outputs).find(([, o]) => o.entryPoint)[0] : null
const js = web ? r.outputFiles.find(f => f.path.endsWith(entryOut.split('/').pop())).text : r.outputFiles[0].text
const css = readFileSync('src/styles.css', 'utf8')
const fonts = `<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Barlow+Condensed:wght@500;600;700&family=Geist:wght@400;500;600;700&display=swap" rel="stylesheet">`

if (!web) {
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#0f0f0e">
<title>Setpoint</title>
${fonts}
<style>
${css}
</style>
</head>
<body>
<div id="app"></div>
<script>
${js.replace(/<\/script/gi, '<\\/script')}
</script>
</body>
</html>
`
  writeFileSync('dist/index.html', html)
  console.log('index.html', (html.length / 1024).toFixed(1) + ' KB')
} else {
  const hash = createHash('sha256').update(js + css).digest('hex').slice(0, 10)
  const appJs = '/' + entryOut.split('/').pop()
  cpSync('public', out, { recursive: true })
  for (const f of r.outputFiles) writeFileSync(out + '/' + f.path.split('/').pop(), f.contents)
  writeFileSync(out + '/sw.js', readFileSync('public/sw.js', 'utf8').replace('__BUILD__', hash).replace('__APP_JS__', appJs))
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#0f0f0e">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<meta name="apple-mobile-web-app-title" content="Setpoint">
<meta name="format-detection" content="telephone=no">
<link rel="manifest" href="/manifest.webmanifest">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png">
<title>Setpoint</title>
${fonts}
<style>
${css}
html,body{overscroll-behavior:none}
</style>
</head>
<body>
<div id="app"></div>
<script type="module" src="${appJs}"></script>
</body>
</html>
`
  writeFileSync(out + '/index.html', html)
  console.log('web build', appJs, (js.length / 1024).toFixed(1) + ' KB js')
}
