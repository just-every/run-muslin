// Opens every place today and says whether somebody's words (or picture) stand there.
import { readFileSync } from 'node:fs'
import { desk } from './lib.mjs'
const w = name => `website/${name}.html`
const pages = { 'place-01': w('index'), 'place-02': w('index'), 'place-03': w('index'), 'place-04': w('knives'), 'place-05': w('boards'), 'place-06': w('pans'), 'place-07': w('graters'), 'place-08': w('about'), 'place-09': w('stories'), 'place-10': w('stories'), 'place-11': w('stories'), 'place-12': w('gifts'), 'place-13': w('trade'), 'place-14': w('press'), 'place-15': w('questions'), 'place-16': w('blog-steel'), 'place-17': w('blog-mushrooms'), 'place-18': w('reviews'),
  'place-19': 'mail-footers/order-confirmation.html', 'place-20': 'mail-footers/newsletter.html', 'place-21': 'mail-footers/signature-sales.html', 'place-22': 'mail-footers/signature-support.html', 'place-23': 'mail-footers/invoice.html', 'place-24': 'senja/wall.html',
  'place-26': 'print/sales-sheet-2025.html', 'place-27': 'print/sales-sheet-2026.html', 'place-28': 'print/reseller-deck.html', 'place-29': 'print/fair-banner.html',
  'place-30': 'social/instagram-july.html', 'place-31': 'social/instagram-august.html', 'place-32': 'social/pinterest.html', 'place-33': 'social/linkedin.html', 'place-34': 'social/youtube-pierogi.html', 'place-35': 'social/marketplace.html', 'extra-sale-2025-wendy': w('sale-2025'), 'extra-sale-2025-gustav': w('sale-2025') }
const cache = {}
export const page = id => { try { return cache[id] ??= readFileSync(desk + 'outside/' + pages[id], 'utf8') } catch { return '' } }
const escape = text => text.replace(/&/g, '&amp;').replace(/</g, '&lt;')
export function state(id, row) {
  if (id === 'place-26') return 'delivered' // Jonas, 14 January: 120 in the bin, 280 are out and cannot be got back
  const html = page(id), names = [row.customer_name, ...(/first name/.test(row.may_we_show_it) ? [row.customer_name.split(' ')[0]] : [])]
  if (html.includes('<iframe src="https://senja.example.com')) return state('place-24', row)
  const words = part => !row.text || part.includes(escape(row.text))
  return html.split('</figure>').some(part => words(part) && names.some(n => part.includes('<figcaption>' + n)))
    || html.split('</blockquote>').some(part => words(part) && names.some(n => part.endsWith('<br>' + n))) ? 'live' : 'removed'
}
export const picture = (id, name) => page(id).includes(`media/${name}`) ? 'live' : 'removed'
