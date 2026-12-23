import { escape } from '../base/run-site'
import { brand, header, page } from './shell'
import { card, frame, placements, recording } from './fernway'
import { needs } from './needs'
import './home.css'
import './frames.css'

const run='<a class="cta" href="/run">Run Muslin →</a>'
const docs='<a href="/docs">Read the docs</a>'
const credit='Open source. Does part of the work of <b>Screen Studio</b>, <b>Canva</b> and <b>Senja</b>.'

export function homeHtml(repository: string, styles: string[]): string {
  return page('Muslin · Your real product. Your customers’ words.',
    'Turn a screenshot into finished pictures and a customer’s answer into a page you can link to. Keep a record of what you may use and where you put it. Open source.',styles,`
  ${header(true)}
  <main>
    <section class="hero">
      <div class="shoot">
        <div class="monitor">${frame('laptop')}</div>
        <span class="sign">Dana Okafor <span>· Brightline HVAC</span></span>
      </div>
      <div class="billing">
        <h1>Your real product.<br>Your customers’ words.</h1>
        <p>Turn a screenshot into finished pictures, and a customer’s answer into a page you can link to. Muslin keeps what you may use and where you put it.</p>
        <div class="links">${run}<a href="/docs/exercise">Your first two pictures</a>${docs}<span>${credit}</span></div>
      </div>
    </section>
    <section class="film">
      <h2>Start with the real screen.</h2>
      <p>Add a screenshot, or record a browser tab or window. The build you note stays with it.</p>
      ${recording()}
      <p class="fine">Files up to 8 MB. Recordings have no sound and stay private in your studio. To publish, start from a screenshot.</p>
    </section>
    <section class="story">
      <div class="phone"><div><strong>Recording is on</strong><span>Stop recording</span></div></div>
      <div><h2>In her own words.</h2>
        <blockquote>“We stopped losing Mondays to the schedule.”</blockquote>
        <p><b>Dana Okafor</b> · Ops Director, Brightline HVAC</p>
        <p class="fine">Invented example</p>
        <p class="permission">Allowed: website · Worldwide · No end date</p>
        <p>Your customer opens a private link, writes or records, and ticks what you may use. They can take it back on the same page, and Muslin’s own link to it closes.</p>
        <p class="fine">You publish a written answer as a plain page with their words and name, or a recording of up to 8 MB as a simple player. Customers can open their link once your Muslin is online.</p>
      </div>
    </section>
    <section class="sizes">
      <div class="projection">
        <div class="outputs">
         <figure>${card('landscape','Bulk reschedule')}<figcaption>Wide</figcaption></figure>
         <figure>${card('square','Move a whole day at once')}<figcaption>Square</figcaption></figure>
         <figure>${card('portrait','Move a whole day at once')}<figcaption>Tall</figcaption></figure>
        </div>
      </div>
      <div><h2>One screenshot. Three shapes.</h2>
      <p>First note who owns the screenshot and what they allow. Then add a headline, a call to action and your brand colour. Muslin makes one finished PNG at a time: 1920×1080, 1080×1080 or 1080×1920.</p></div>
    </section>
    ${placements()}
    ${needs()}
    <section class="close">
      <div class="lamp"><i>Take 1</i></div>
      <div class="invite"><h2>Start with one<br>screenshot.</h2>
      <div class="links">${run}${docs}</div>
      <p>Free and open source. One line in a terminal starts it on macOS, Linux or Windows with WSL2. You need Git.</p></div>
    </section>
  </main>
  <footer>${brand(true)}<span>${credit}</span><a href="/docs">Docs</a><a href="${escape(repository)}">Source</a></footer>`,'home')
}
