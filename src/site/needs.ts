// What each part of the studio needs before it works for a company, and what is not there.
const rows=[
  ['On your computer','Pictures in three shapes, click-through walkthroughs made from them, screen recordings with your voice, permissions and your list of places. Nobody else can open your links yet.','<a href="/run">Run Muslin →</a>'],
  ['Online','Public links and your customers’ private pages. You need a Cloudflare account, and a mail service such as Resend or SendGrid with your own domain. Muslin then sends your requests, and mails you when a customer answers, takes something back, or a use is about to end.','<a href="/docs/hosting">Put it online →</a>'],
  ['With your AI agent','It can prepare and mail your requests to customers, count the visits a link brings, change the picture behind a link, and bring in what you exported from Canva or Senja. With FFmpeg on your computer it can also cut films from your video files.','<a href="/docs/moving-in">Move in →</a>'],
  ['Not in Muslin','Automatic zoom in screen recordings, a free-form design editor, a wall of testimonials, or posting to your social accounts. Muslin is still being built, and the roadmap says how far each part is.','<a href="/contract">See the roadmap →</a>'],
]

export function needs(){
  return `<section class="needs"><h2>What each part needs.</h2>
    <dl>${rows.map(([name,text,link])=>`<div><dt>${name}</dt><dd>${text} ${link}</dd></div>`).join('')}</dl>
  </section>`
}
