// The CDN keeps index.html cached for a long time, so the uploaded index.html is a small shell that never changes and
// loads the page itself as app.js?v=<hash> (see scripts/upload.mjs).
// site/index.html -> { shell: small index.html that loads app.js, app: the page as one script }.
export function splitPage(html) {
  const head = /<head>([\s\S]*?)<\/head>/i.exec(html)?.[1];
  const body = /<body>([\s\S]*?)<\/body>/i.exec(html)?.[1];
  const m = body && /^([\s\S]*?)<script>([\s\S]*)<\/script>\s*$/i.exec(body);
  if (!head || !m) throw new Error('site/index.html: expected <head>, <body> and one <script> at the end of <body>');
  // Page meta stays in the shell; styles and font links move to app.js.
  const meta = head.match(/<meta[^>]*>|<title>[\s\S]*?<\/title>/gi).join('\n');
  const looks = head.match(/<link[^>]*>|<style>[\s\S]*?<\/style>/gi).join('\n');
  const app = `// Built by scripts/upload.mjs from site/index.html: styles, page markup, then the page script.
document.getElementById('bootcss')?.remove();
document.head.insertAdjacentHTML('beforeend',${JSON.stringify(looks)});
document.body.innerHTML=${JSON.stringify(m[1].trim())};
${m[2]}
`;
  const boot = `(async()=>{let v='';try{const s=await fetch('status.json?t='+Date.now(),{cache:'no-store'});if(s.ok)v=(await s.json()).app||''}catch{}
const e=document.createElement('script');e.src='app.js?v='+encodeURIComponent(v||Math.floor(Date.now()/36e5));
e.onerror=()=>{document.getElementById('boot').textContent='Could not load the page. Please reopen it in a little while.'};
document.body.appendChild(e)})();`;
  const shell = `<!DOCTYPE html>
<html lang="en">
<head>
${meta}
<style id="bootcss">body{margin:0;font:15px system-ui,sans-serif;background:#f4f6fa;color:#5b6474}@media (prefers-color-scheme:dark){body{background:#0b0f1a;color:#a3abbe}}#boot{padding:24px}</style>
</head>
<body>
<p id="boot">Loading…</p>
<script>
${boot}
</script>
</body>
</html>
`;
  return { shell, app };
}
