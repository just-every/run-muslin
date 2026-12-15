import { escape } from '../base/run-site'
import { brand, header, page } from './shell'
import { frame, placements, take } from './fernway'
import './home.css'
import './frames.css'

const run='<a class="cta" href="/run">Run Muslin →</a>'
const docs='<a href="/docs">Read the docs</a>'
const credit='Open source alternative to <b>Screen Studio</b>, <b>Canva</b> and <b>Senja</b>.'

export function homeHtml(repository: string, styles: string[]): string {
  return page('Muslin · Demos that match what you shipped.',
    'Film the product, collect customer stories and track where each version is used and what the holder allowed.',styles,`
  ${header(true)}
  <main>
    <section class="hero">
      <div class="shoot">
        <div class="monitor">${frame('laptop')}</div>
        <span class="sign">Dana Okafor <span>· Brightline HVAC</span></span>
      </div>
      <div class="billing">
        <h1>Demos that match<br>what you shipped.</h1>
        <p>Film the real product and your customers’ own words, then update every place you’ve used them.</p>
        <div class="links">${run}<a href="/docs/exercise">Try the demo</a>${docs}<span>${credit}</span></div>
      </div>
    </section>
    <section class="film">
      <h2>Film the real build.</h2>
      <p>Record your product in the browser or on a Mac. Every take keeps its build.</p>
      ${take()}
    </section>
    <section class="story">
      <div class="phone"><div><strong>REC</strong></div></div>
      <div><h2>In her own words.</h2>
        <blockquote>“We stopped losing Mondays to the schedule.”</blockquote>
        <p><b>Dana Okafor</b> · Ops Director, Brightline HVAC</p>
        <p class="permission">Website and LinkedIn · Name and title <span>· Until Dec 31, 2027</span></p>
        <p>Customers record from a private link. What they allowed stays with the clip.</p>
      </div>
    </section>
    <section class="sizes">
      <div class="projection">
        <div class="outputs">
         <figure>${frame('wide')}<figcaption>16:9 Homepage</figcaption></figure>
         <figure>${frame('square')}<figcaption>1:1 LinkedIn ad</figcaption></figure>
         <figure>${frame('portrait')}<figcaption>9:16 Reels</figcaption></figure>
        </div>
      </div>
      <div><h2>One cut. Every size.</h2>
      <p>Homepage, LinkedIn ad and Reels, all from Take 3.</p></div>
    </section>
    ${placements()}
    <section class="close">
      <div class="lamp"><i>Take 1</i></div>
      <div class="invite"><h2>Film the next<br>release.</h2>
      <div class="links">${run}${docs}</div>
      <p>Free and open source. One line runs it on your computer.</p></div>
    </section>
  </main>
  <footer>${brand(true)}<span>${credit}</span><a href="/docs">Docs</a><a href="${escape(repository)}">Source</a></footer>`,'home')
}
