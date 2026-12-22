# A company moves in, and works its first week

An invented company leaves a shared folder, Canva downloads, Senja and a spreadsheet, and an agent does the move. Everyone and everything in it is made up. After `pnpm run build`:

```sh
node tests/move-in/play.mjs [folder for the trace, pictures and report]
MOVE_SERVER=<another dist/server> node tests/move-in/play.mjs   # the same job on an earlier build
```

It takes about a minute. The agent uses only the agent door of the built Worker. The owner, colleagues, customers, visitors and the mail provider are played, and the trace names them. The last lines count calls, refusals, questions to the owner, fields typed by hand, times the owner had to act, and times someone went back to the old files.

## The company

Fennmoor Saunas Ltd builds outdoor saunas: Drift, a barrel; Lookout, a cabin; and Roamer, a trailer for hire.

- **Nell Ashdown** owns it. A file name with a capital NEW is one Nell approved. Nobody wrote that down.
- **Priya Raman** sells, runs Senja and asks for permission by mail. Starred mails are the permission register.
- **Tomasz “Tomek” Wrona** builds and photographs in the workshop, with Polish file names. **Saga Eklund** sells in Sweden.
- **Bea Coyle** designs in Canva two days a week and overwrites `1.png`.
- **I. Brandreth** took the autumn pictures under a licence that ends on 31 May 2027.

They move on Friday 26 February 2027. On that day a teaser is waiting in another scheduler, one customer was asked by hand two days before and has not answered, one withdrew in November and is still on the website, and six pieces are due by Thursday for the open weekend.

## The files

| File | What it imitates |
| --- | --- |
| `pictures.mjs` | The folder as Google Drive unpacks it: 400 files, 382 different ones, 123 MB. It draws the same bytes every time, with `final_v3_NEW (1)` copies, HEIC and Office files, empty and cut-off files, and films of 14 and 21 MB |
| `senja-export.csv` | **Export all to CSV**: 45 quotes, 12 videos, two rows twice, one retyped and one abandoned |
| `testimonial-to-export.csv` | **Export to CSV** of the same kind of wall, four rows |
| `where-used.csv` | The sheet, half out of date, with vague dates |
| `links-today.json` | What someone sees when they open each link in the sheet |
| `permission-mails.mbox` | The starred mails, as Google Takeout saves a label |

The vendors’ help pages could not be opened where this was written. Search results quoting them were read on 22 December 2026:

- Senja documents `customer_name`, `text`, `video_mp4_url` and `attachments`, and hidden form fields as extra columns at the end. Its import template has the customer’s email, photo and tagline, date, rating and tags. The export’s other names, `type` and `approved` here, are assumed.
- Testimonial.to documents the fields User name, User email, User avatar, User title, Review title, Review body, Rating and Review date. `Tags` and `Video URL` as headers are assumed.
- Canva names the pages of a download `1`, `2` and so on.

Check a real export before you rely on a column name. The import preview lists every column it did not read.
