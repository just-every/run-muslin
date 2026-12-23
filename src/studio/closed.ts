/** What a person reads at a public link that shows them nothing: its use has ended, or it is open only to some people
 *  or places. Every one reads the same, so it tells nothing about whose words they were. */
export function closed(what:string){
 return new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Link closed</title><style>body{font:1.1rem/1.5 system-ui,sans-serif;max-width:32rem;margin:15vh auto;padding:0 1.25rem}</style><h1>This link is closed</h1><p>${what} has been taken down, or is not open to everyone. Go back to the page you came from, or write to whoever sent it to you.</p></html>`,{status:410,headers:{
  'Content-Type':'text/html; charset=utf-8','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff',
  'Cross-Origin-Resource-Policy':'same-origin','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; sandbox",
 }})
}
