// The run site `rer build --site` writes: the homepage with its Run action,
// /run, the Markdown guides, /docs/hosting, /contract when the seed has a CONTRACT.md, the not-found
// page and the public files they use. Every Run page string and command is in
// run.json; nothing here reads installation data.
import { contractPageHtml } from '../base/contract-page'
import { hostingPageHtml } from '../base/hosting-page'
import { runPageHtml, siteNotFoundHtml, type RunData, type SiteBuild, type SiteContext } from '../base/run-site'
import { identity } from '../identity'
import { runPricing } from '../base/run-pricing'
import { docs } from './docs'
import { header } from './shell'
import { homeHtml } from './home'
import run from './run.json'

const family = '<a class="family" href="https://justevery.com/">Part of JustEvery</a>'

export function sitePages({ contract, hosting, styles = [] }: Partial<SiteContext> = {}): SiteBuild {
  const data: RunData = { ...run, pricing: runPricing }
  const mast = {html:header(), styles}
  return {
    pages: [
      { path: '/', html: homeHtml(data.repository, styles) },
      ...docs(styles),
      { path: '/run', html: runPageHtml(identity, data, contract, mast) },
      // rer supplies hosting (null when the seed does not deploy to Workers); a caller without it gets no hosting page.
      ...(hosting !== undefined ? [{ path: '/docs/hosting', html: hostingPageHtml(identity, data, hosting, contract, mast) }] : []),
      ...(contract ? [{ path: '/contract', html: contractPageHtml(identity, data, contract, mast) }] : []),
      { path: '/404', html: siteNotFoundHtml(identity, data, contract, mast) },
      // The last thing in each page's footer. An installation serves none of these pages.
    ].map(page => ({ ...page, html: page.html.replace('</footer>', family + '</footer>') })),
    assets: ['rer-theme.css', 'fonts', 'brand'],
  }
}
