import branding from '../branding.json' with { type: 'json' }
export function screen(displayName?:string){
 const name=(displayName??branding.name).replace(/[<>&"']/g,c=>'&#'+c.charCodeAt(0)+';')
 return new Response(`<!doctype html>
<html lang="en"><head><title>${name} · Studio</title>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="icon" href="/brand/mark.svg"><link rel="stylesheet" href="/fonts/fonts.css"><link rel="stylesheet" href="/studio.css">
<script type="module" src="/studio.js"></script></head>
<body><header><a class="wordmark" href="/app"><img width="35" height="35" src="/brand/mark.svg" alt="">${name}</a><span>Creative studio</span><a href="/agents">Agents &amp; policy</a></header>
<main><nav><button id="capture">Record a demo</button><button id="story">Collect a story</button><button class="primary" id="upload">＋ Add source</button></nav>
<p id="notice" role="status" aria-live="polite"></p>
<section id="desk" aria-label="Production"></section><section id="uses" aria-label="Known placements"></section>
<section id="stories"></section><footer><button id="import">Import sources</button><button id="archive">Export archive</button><button id="restore">Restore history</button><button id="history">Search history</button></footer></main><dialog><form><button class="close" type="button" aria-label="Close">×</button><h2></h2><div class="fields"></div><p role="alert"></p><button class="primary" type="submit"></button></form></dialog>
</body></html>`,{headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'self'; img-src 'self' blob:; media-src 'self' blob:; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self'"}})
}
