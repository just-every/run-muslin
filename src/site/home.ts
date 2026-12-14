import { iconHead } from '../base/icon-head'
import { escape } from '../base/run-site'
import { identity } from '../identity'
import './home.css'

export function homeHtml(repository: string, styles: string[]): string {
  const product = escape(identity.product)
  const runLink = `<a class="button" href="/run">Run ${product}</a>`
  const links = `<a href="${escape(repository)}/blob/v0.1.2/README.md">Docs</a>
      <a href="${escape(repository)}">GitHub</a>`

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${product} · Which version is on file?</title>
  <meta name="description" content="Find the image version recorded for a placement, see who looks after the copy and follow up with them.">
  ${iconHead}
  <link rel="stylesheet" href="/fonts/fonts.css">
  ${styles.map(href => `<link rel="stylesheet" href="${escape(href)}">`).join('\n  ')}
</head>
<body>
  <header>
    <nav class="nav" aria-label="Main navigation">
      <a class="brand" href="/"><img src="${escape(identity.mark)}" alt=""><span>${product}</span></a>
      ${links}
      ${runLink}
    </nav>
  </header>
  <main class="content">
    <section>
      <div class="intro">
        <h1>Which version is <span>on file?</span></h1>
        <p>${product} records where each image appears, who has a copy and how you’re allowed to use it.</p>
      </div>
      <figure class="example" aria-label="Fictional example. Guide Desk is listed for the Morrow Field Guide copy of Pack light for the field.">
        <figcaption>Fictional example</figcaption>
        <p class="version">Pack light for the field</p>
        <div class="metadata">
          <strong>website · landscape</strong>
          <span>Placements for this version · <b>1</b></span>
        </div>
        <div class="placement">
          <strong>Morrow Field Guide</strong>
          <span>Guide Desk · website</span>
          <span class="trace">
            <svg aria-hidden="true" viewBox="0 0 12 14" width="12" height="14"><path fill="currentColor" d="M0 0L12 7 0 14Z"/></svg>
            Trace placement
          </span>
        </div>
        <img class="landscape" src="/brand/field.svg" alt="">
      </figure>
    </section>
    <section class="follow">
      <h2>Follow up on copies</h2>
      <p>Find the contact for a logged copy. Record their confirmation of removal.</p>
    </section>
    <section>
      <h2>Same headline, different versions</h2>
      <p>Muslin shows a separate cut ID when two versions have the same title.</p>
    </section>
    <section>
      <h2>Try it with one image</h2>
      <p>Make a website banner and an organic square. Give each a link. Restrict website use and check both links.</p>
      ${runLink}
    </section>
  </main>
  <footer>
    <nav class="nav" aria-label="Footer navigation">
      ${links}
    </nav>
  </footer>
</body>
</html>`
}
