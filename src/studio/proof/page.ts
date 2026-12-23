import { browser } from "./browser.ts"

const css = `
:root{color-scheme:light;--mulberry:#691948;--rose:#E7527C;--blush:#FAE1EB;--ink:#29252a;--muted:#615862;--line:#e6dbe1}
*{box-sizing:border-box}
[hidden]{display:none!important}
body{margin:0;background:#fcf8fa;color:var(--ink);font:1rem/1.55 system-ui,sans-serif}
header,main{max-width:62rem;margin:auto;padding-inline:clamp(1rem,5vw,3rem)}
header{padding-block:1rem;color:var(--mulberry);font-weight:750;letter-spacing:.045em}
main{padding-bottom:3rem}
.hero{background:var(--blush);padding:clamp(1.2rem,5vw,3rem);border-radius:1.35rem;border-top:4px solid var(--rose)}
h1,h2,h3,p,ol{margin-top:0}
h1,h2,h3{color:var(--mulberry);line-height:1.15}
h1{font-size:clamp(2rem,6vw,3.8rem);margin-bottom:.65rem;letter-spacing:-.04em}
h2{font-size:1.5rem;margin-bottom:.7rem}
h3{font-size:1.06rem}
.hero p:last-child,.card > :last-child{margin-bottom:0}
.grid{display:grid;gap:1rem;align-items:start;margin-top:1rem}
.card{background:white;border:1px solid var(--line);border-radius:1rem;padding:clamp(1rem,3vw,1.6rem);min-width:0}
.section,.taken-back{margin-top:1rem}
.taken-back{border:2px solid #1f6b43}
fieldset{min-inline-size:0;margin:1.3rem 0;padding:.9rem;border:1px solid var(--line);border-radius:.7rem}
legend,label{font-weight:650}
label{display:block;margin-bottom:.8rem}
label > input:not([type=checkbox]),label > select,label > textarea{display:block;margin-top:.27rem}
input:not([type=checkbox]),textarea,select{width:100%;font:inherit;color:inherit;background:#fff;border:1px solid #968792;border-radius:.45rem;padding:.57rem}
input[type=file]{padding:.35rem;overflow:hidden}
input[type=checkbox]{inline-size:1.15rem;block-size:1.15rem;margin:.2rem .45rem .2rem 0;vertical-align:middle;accent-color:var(--mulberry)}
textarea{min-height:7rem;resize:vertical}
button{font:inherit;font-weight:650;min-height:2.75rem;border-radius:.55rem;border:1px solid var(--mulberry);background:var(--mulberry);color:#fff;padding:.5rem 1rem;cursor:pointer}
button.secondary{background:#fff;color:var(--mulberry)}
button:disabled{opacity:.65;cursor:wait}
:focus-visible{outline:3px solid var(--mulberry);outline-offset:3px}
.actions{display:flex;align-items:center;gap:.55rem;flex-wrap:wrap;margin-top:.7rem}
.term{padding:.8rem 0;border-bottom:1px solid var(--line)}
.term:last-child{border:0}
.term + :not(.term){margin-top:1rem}
.actions + .detail{margin-top:.5rem}
.term label{margin-bottom:.3rem}
.detail{color:var(--muted);font-size:.93rem}
.block{white-space:pre-wrap;overflow-wrap:anywhere}
#status{display:block;margin-block:1rem;padding:.7rem;background:var(--blush);border:1px solid var(--rose);border-radius:.55rem;color:var(--mulberry);font-weight:650;scroll-margin:1rem}
#status:empty{display:none}
.card > #status:first-child{margin-top:0}
[data-receipt],[data-taken-back]{scroll-margin-top:7rem}
video,audio{width:100%;display:block;margin:.6rem 0;background:#201e20;border-radius:.5rem}
video{max-height:23rem}
blockquote{margin:.7rem 0;padding:.25rem 0 .25rem .85rem;border-left:4px solid var(--rose);font-size:1.15rem}
dl{margin:.4rem 0;display:grid;grid-template-columns:max-content 1fr;gap:.15rem .65rem;font-size:.9rem}
dt{font-weight:650}dd{margin:0;overflow-wrap:anywhere}
@media(min-width:48rem){.grid{grid-template-columns:minmax(14rem,1fr) minmax(0,1.75fr)}}
`

export function contributionPage(nonce: string, company?: string): string {
  const name = company?.replace(/[<>&"']/g, c => "&#" + c.charCodeAt(0) + ";")
  const title = name ? "A question from " + name : "A question for you"
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style nonce="${nonce}">${css}</style>
</head>
<body>
<header>${name ?? ""}</header>
<main>
  <div class="hero">
    <h1 id="title">${title}</h1>
    <p id="intro">${name ? name + " sent you this private link." : "This private link was sent to you."} Open it to ${name ? "" : "see who asks, "}read the question and answer it, or to see what you answered and take it back.</p>
    <button id="open" type="button">Open private request</button>
  </div>
  <output id="status" role="status" aria-live="polite"></output>
  <div id="content"></div>
  <noscript>This private page uses JavaScript to open your request and send your response.</noscript>
</main>
<script nonce="${nonce}">${browser}</script>
</body>
</html>`
}
