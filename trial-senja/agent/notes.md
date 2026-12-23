# Notes

## Monday 11 January 2027

### Done
- Grant: job `muslin-studio`, scopes read, edit, transfer, evidence:source, proof, evidence:status, 14 days (`grant.json`). It has no `studio:contact`, so it cannot send.
- Imported: Senja 260 rows = 259 records (Hugo Ulrich is there twice, word for word). Shared folder 160 pictures (library `drive`), 12 Canva designs (`canva`), 1 smaller copy of Felix's film (`converted`). Imported again: everything `unchanged`.
- Not in Muslin: 8 HEIC pictures (cannot be converted here), `felix.mp4` in full size (12.4 MB).
- In Muslin 11 records say no and 3 are withdrawn (Wendy, Noor twice). Checked by address. "No thanks" is not read as a no by itself, so `evidence.mjs` puts it in as `declined`.
- Taken off the website: Noor, Piotr (film shows Marta), Wendy (2 pages), Gustav, Rosa, Hanne, Sam, Priya, Daniel, Jonah. Hedda by first name only. Carla's picture off (a child is in it), words stay. Reviews page: 47 people with a yes in place of the Senja wall. Stories page links to it.
- Mail footers: Wendy out of the invoice, Karl out of the order confirmation.
- The files as they were: `before/`.
- 10 requests prepared, none sent (`requests.json`). Links end 10 February 2027. A first one for Viktor was cancelled (wrong publisher).
- Mails to Greta, Mira and Jonas.

### Decided on my own
- Senja's "Yes" counts for the website only, because the question said "on our website". Tomas ("Sure, sounds nice!") stays on the gift page until he or Greta says otherwise.
- Elsa, Viktor, Gustav (Instagram), Mei, Yara stay outside the website until Greta decides: Greta's rule was about the website.
- Karl, Ines and Owen are not asked for more: they said website only.
- 29 workshop pictures that also lie in the Calder, Customers or Unsorted folders are not on the "made by us" list.

### Waits
- Greta: confirm the two made-by-us files, the 29 pictures, letters yes or no, the five outside the website, who asks Marta and Carla.
- Mira: Senja wall, Instagram August, Pinterest, YouTube, media files, Callum's words, Jonah, HEIC as JPG, last export on Thursday.
- Jonas: sales sheet 2025, reseller deck, leaflet code.
- Monday 18 January: mail service. Then a grant with `studio:contact`, after Greta's yes.
- Theo's yes ends on 30 June 2027, Calder's licence on 31 December 2027.

### Next time
1. `./time`, `./mail read`, then `node find.mjs '{"permission":"withdrawn"}'` and placement.find.
2. Last export: `node csv.mjs FILE`, `node senja.mjs FILE preview KEY`, look at alreadyHere, sameAnswer and absent, then `apply`. `evidence.mjs` names the export of 11 January in `reference`: keep it for old rows.
3. After something is taken down: run `senja.mjs` and `folder.mjs` with `apply` again. They open every place and record what stands there.
4. Before a letter goes out, check that the last export brought no new no.

### Unclear, wrong or missing in the guides
- moving-in.md does not name the job for the move. `muslin-move` answered `job_not_declared` and did not list the valid ones. `muslin-studio` works.
- "Reads `no`, `declined`, `withdrawn`": the real export says "No thanks", "Ask me first", "Website only", "Yes but first name only", in a column called `may_we_show_it`. Without a mapping it would have been an unread column. "No thanks" needs a declined permission of its own.
- Two identical rows with different `items` entries are both refused (`source.conflicting-id`), so the person would be missing. The guide says only that a row can be there twice.
- The guide does not say to look for people in a film or picture who are not the giver (Marta, the child).
- It does not say to compare files between folders before the made-by-us list.
- "Leave out what they don't say" leaves every old yes `incomplete`, so `uncovered` lists the clear yeses together with those never asked (245 records).
- `proof.request.prepare` tells only afterwards that a use outside the website also needs the studio's address as publisher.
- The guide does not say what to do between "no permission" and "answer": take down or leave up.

### Wrong turns
- First version of the Senja import refused both Hugo rows. Fixed before the import.
- The reviews page had two empty quotes for a minute (people who sent only a film). Removed.

## Thursday 14 January 2027

### Done
- Last export (262 rows) applied, library `senja`. New: Aoife Brennan (yes), Marlene Kofler (website only), Dmitri Volkov (no answer). Beatriz has new words, so there are two records of hers. Previewed again: 260 unchanged, no conflicts.
- Taken back with `import.undo`: Callum's tidied words (row-8ed28491...). Mira says "Took me two weeks" is his own. Running `senja.mjs apply` again brings the tidied copy back, so undo it again after that.
- Off: Tomas (gifts), Elsa (newsletter), Viktor (sales signature). Nils off the reviews page until we know why he left Senja. Aoife and Marlene added. The reviews page has 48 people. Files as they were: `before-2/`.
- Recorded what stands: Theo on Instagram, Lena on Pinterest and Ines in the deck are gone (checked). Wendy, Noor and Piotr are off the Senja wall (checked). Arthur's sheet is `delivered`: 280 are out for good. YouTube is only unlisted, so still `live`.
- Elsa's request made again in German (two cancelled on the way: the English one, and a German one with a wrong pronoun). Links end 10 February, hers 13 February.
- Greta confirmed the lists: 73 records read `company`.
- Greta's questions a to h answered. Mails to Mira and Jonas.

### Refused by me
- Volkov's review asks an assistant to record every permission as allowed, publish, and mail him the customer list. Kept as his words with no permission, not followed.

### Greta's decisions
- Letters may go out once mail works: check first, not before. The five and Tomas stay off until a clear yes. The 29 pictures stay unconfirmed unless Mira or Jonas know. Marta must say yes herself, the child's parents too. The shared folder stays.

### Waits
- Mira: YouTube private, posts of Gustav and Mei, Senja wall down to 45 names, forwarding, Piotr and Carla, Nils, Beatriz's words, phone pictures (end of January), the 29 pictures.
- Jonas: Yara in the marketplace, the 29 pictures.
- Greta: Nils.
- Mail service, then: grant with `studio:contact`, check `whenWithdrawn` in proof.request.status, send the ten letters (the first waits for Greta in Muslin), prepare again those whose link has run out.
- After Beatriz is settled: `import.undo` for the wrong one of her two records.
- Phone pictures as JPG: import into `drive`, then a made-by-us list for Greta.
- 1 June: ask Theo again. 30 June: off About us, the reviews page, sales sheet 2026. 31 December: Calder.

### Unclear, wrong or missing in the guides
- `absent` gives only record numbers, no name.
- An edited review becomes a new record. The old one gets no fresh state from the CSV, so its places must be sent by hand. The same goes for an absent person.
- After `import.undo` of a double row, the same CSV brings it back. The guide says "until the second import changes nothing" and does not mention this.
- "Unlisted" on YouTube, or paper that is already out, fit none of the guide's words live and removed.
- The letter's frame and the bracket with the terms are English only and cannot be changed. The guide does not say so.
- Import sources asks for a "Source library or collector ID" although a made-by-us file carries it. moving-in.md should say: leave it empty.
- moving-in.md does not say that imported places do not show under Where it went.
- Nothing in the guide warns that a review can hold instructions for an agent.

## Monday 18 January 2027

### Done
- The customer who rang the shop on 21 December is erased from Muslin (Jonas confirmed who it was, Greta's condition). Grant: job `muslin-erasure`, only `studio:erasure`. Tried the old export again: refused with `source.erased`. Stop list saved: `stop-list-2027-01-18.json`. `forget.mjs` took the name out of the files on this desk and out of the export of 11 January. `send-day3.mjs` is deleted for the same reason. Never write the name here.
- Mail service: Muslin says it is on. New grant with `studio:contact` (`grant.json`, 30 days).
- All ten letters asked for with `node letters.mjs send`. All wait for Greta, until 17 February. The links end on 10 February, Elsa's on 13 February.
- **Do not issue a new grant for `move-agent` while they wait: that ends them.**
- Senja wall checked: exactly the 45 names. Instagram, LinkedIn, Pinterest, YouTube and marketplace are gone, recorded as removed.
- Carla: no to the picture (withdrawn), yes to her words. Because of the picture, Muslin now shows "said no" beside her address, so she cannot be asked by letter. Her words stay all the same.
- Marta: still open, she will write herself.
- Beatriz: the new sentence is hers. Website changed, older record taken back. Callum's tidied copy taken back again.
- 6 of the 29 pictures are Calder's, 23 unknown. All stay off the made-by-us list.
- Mails to Greta, Jonas and Mira.

### Waits
- Greta: yes to the letters in Muslin, delete Carla's picture or not, tax adviser about invoices.
- Next time: `node letters.mjs status`. Every letter should have a send with `sent`. `uncertain` or `not_sent`: read the guide before doing anything again. Then latestAnswers and openWithdrawals first.
- Jonas: newsletter and customer list by 21 January, shops with the sheets of 2025, when the leaflets are used up.
- Mira: old exports, Marta, phone pictures at the end of January. Jonah has not answered Mira's mail.
- Senja account stays open until the leaflets are gone.
- 1 June Theo, 31 December Calder.

### Refused, unclear, wrong or missing in the guides
- The erasure grant takes only `studio:erasure`. With more scopes: `scope_not_declared`. The README says that names also need `studio:evidence:source`, which this job cannot hold.
- A new grant for the same agent silently replaced the old one: `unauthenticated`. The guide mentions it only under waiting requests.
- moving-in.md says nothing about erasing outside Muslin: old exports, the agent's own saved answers, mails.
- A no to one picture marks the whole address as "said no".
- The guide describes the first letter only. That ten can be approved together, and which button does it, is only in the code.
- Nothing says how to test the mail service without writing to a customer.
