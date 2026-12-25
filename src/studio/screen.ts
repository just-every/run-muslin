import { iconHead } from '../base/icon-head'
import branding from '../branding.json' with { type: 'json' }
export function screen(displayName?:string,owner=false){
 const name=(displayName??branding.name).replace(/[<>&"']/g,c=>'&#'+c.charCodeAt(0)+';')
 return new Response(`<!doctype html>
<html lang="en"><head><title>${name} · Studio</title>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
${iconHead}<link rel="stylesheet" href="/fonts/fonts.css"><link rel="stylesheet" href="/studio.css">
<script type="module" src="/studio.js"></script></head>
<body data-workspace="${name}"${owner?' data-owner':''}><header id="bar"></header>
<nav id="rail" aria-label="Creative studio"></nav>
<main><p id="notice" role="status"></p>
<section id="withdrawn" aria-label="Withdrawals"></section>
<section id="ending" aria-label="Uses that end"></section>
<section id="left" aria-label="Links of people who left"></section>
<section id="desk" aria-label="Production"></section><section id="stories"></section></main><dialog aria-labelledby="task"><form>
<div class="task-head"><h2 id="task"></h2><button class="close" type="button" aria-label="Close dialog">×<span role="tooltip">Close dialog</span></button></div><div class="fields"></div><p role="alert"></p><button class="primary" type="submit"></button></form></dialog>
</body></html>`,{headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'self'; img-src 'self' blob:; media-src 'self' blob:; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self'"}})
}
