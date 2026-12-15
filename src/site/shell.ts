import { iconHead } from '../base/icon-head'
import { escape } from '../base/run-site'
import run from './run.json'
import './shell.css'

export function brand(inverse = false) {
  return `<a class="muslin" href="/"><img src="/brand/mark${inverse ? '-light' : ''}.svg" alt="">Muslin</a>`
}
export function header(home = false) {
  const phoneMenu=home?`<details class="mobile-nav"><summary aria-label="Menu">
    <svg width="22" height="18" viewBox="0 0 22 18" aria-hidden="true"><path d="M2 2H20M2 9H20M2 16H20" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/></svg>
    </summary><nav aria-label="Main"><a href="/docs">Docs</a><a href="${escape(run.repository)}">Source</a></nav></details>`:''
  return `<header class="mast">${brand(home)}${phoneMenu}
    <nav aria-label="Main"><a href="/docs">Docs</a>
    ${home ? '' : '<a href="/contract">Roadmap</a>'}
    <a href="${escape(run.repository)}">Source</a>
    ${home ? '' : '<a class="run" href="/run">Run Muslin</a>'}</nav></header>`
}
export function page(title:string, description:string, styles:string[], body:string, cls:string) {
  return `<!doctype html><html lang="en"><head>
    <meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>${escape(title)}</title><meta name="description" content="${escape(description)}">
    ${iconHead}<link rel="stylesheet" href="/fonts/fonts.css">
    ${styles.map(href=>`<link rel="stylesheet" href="${escape(href)}">`).join('')}
    </head><body class="${cls}">${body}</body></html>`
}
