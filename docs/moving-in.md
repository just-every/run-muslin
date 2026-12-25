# Move in from other tools

Ask an agent to do the move. Say what you use now, and that nothing may go out twice or get lost.

It needs a grant for the job `muslin-studio` with `studio:read studio:edit studio:transfer studio:evidence:source`. Without `studio:transfer` the import tools are not even listed, and no key from `/agents/keys` holds it. Add `studio:proof studio:evidence:status` to prepare permission requests and `studio:contact` to send them, and `stops:read stops:write` to write down who wants no more mail at all. Erasing a person needs a grant of its own, for the job `muslin-erasure`. Whoever installed the studio [issues the grant](https://github.com/just-every/run-muslin/blob/main/src/studio/agent/README.md#connect-an-agent-to-a-local-studio). You see it, and can revoke it, in `/agents`.

It also needs these from you:

- the shared folder, downloaded from Google Drive or Dropbox
- Canva designs, downloaded as PNG, JPG or MP4
- the collector’s own export. In Senja choose **Export all to CSV**. In Testimonial.to open the space, then **Options → Export to CSV**. Download the videos as well, because their links can expire
- the list of where things are used, as CSV
- the mails or messages in which people said yes, no or stop
- who made the files that don’t say

## Bring it in

1. Preview, then import. Keep one library name per source, such as `drive` or `senja`, for good. Use the path in the folder as each file’s `sourceId`.
2. Say which files your own people made. Only those can later carry a permission, and only you can say it. The agent writes a small `.json` file with `product`, `sourceSet`, `sourceIds` and, in `rightsRef`, the statement that says so. Choose **+ → Import sources**, add that file, read the list and confirm it. The list leaves everything else out, including a hired photographer’s pictures and what customers sent. Compare the folders first: a picture that also lies with theirs stays off the list until somebody knows who took it. If people can be seen in a picture of yours, ask them too: that you took it is no yes from them.
3. Give a picture called IMG_4131 a `title` that says what it shows. That is how you find it next year.
4. Send the collector’s CSV as it is. Read `unreadColumns`, and map any that matter with `columns`. Map the column with the date before the first import: with who, when and what it names each row, so a date mapped later brings every row in a second time. The collector’s “approved” is not a permission. In a Senja export Muslin takes a column called `Consent` as what the person chose, and `no`, `no thanks`, `declined` or `withdrawn` in it as their no. That is an assumption: it was never checked against a real export. A form of your own has its own column, so map it with `columns: {"consentChoice": "…"}`. The preview then lists every answer in it under `consentWords`, with `countsAsNo`. Read them all: a refusal in other words counts only once you put it in as in step 5. When a row is in the file twice and you send an item with it, send the same item for both, or both are refused.
5. Put each permission in as its words say. A question already asked by hand and not answered goes in too, with `decision: unknown`. Leave out what they don’t say. Write no name, date or channel that isn’t there. Look at every film and picture for people who did not send it. The sender’s yes does not speak for them. Ask them, or a child’s parents, and show it nowhere until they answer. Look for names written or spoken in it too: a card can leave a surname out, but the film still shows it.
6. Open every link in the where-used list. Record what you saw as `live` or `removed` with the time in `observedAt`. Use `unknown` for what nobody can check, such as printed sheets that were handed out. A film that is only unlisted is still `live`. `asset.search` with `inUse: true` finds these places again. **Where it went** in the studio lists only what was made here.
7. The agent brings in every original up to 8 MB itself. It sends one over about 6 MB [in parts](https://github.com/just-every/run-muslin/blob/main/src/studio/agent/README.md#send-a-large-file), or one over 1.3 MB if you approve each call. You can still add files yourself under **+ → Import sources**, up to 20 MB at a time.

HEIC, SVG, PSD and Office files, PDFs on their own, and originals over 8 MB don’t become library originals. Convert them, or keep the old folder for them.

## Check it

Compare the counts of the preview with the old product. Then import the same files again: everything should read `unchanged`. Search with `imported: true` for the totals, the missing originals and how many permissions are unknown.

## Bring in a later export

People still write to the old product after the first import. Preview its new export whole, under the same library name and with a later `asOf`. The answer says what an import would do:

- `alreadyHere` counts what stays the same and names what changes. A corrected tagline, title, rating or tag replaces the old one.
- `sameAnswer` names two records of one person and one moment. Somebody edited the words, or the row is there twice. Decide which one stays, and take the other back with `import.undo`. Leave its row out when you import the file again, or it comes back.
- `absent` names records that are no longer in the export. Ask why. Somebody may have asked the company to delete them, and then they go here too.

If something came in wrong, `import.undo` takes one library or some of its files back. Records already used here stay, and so does every no.

When a customer asks for everything to go, the agent lists every imported record of their address, and separately those with only the same name. After your yes it erases them together. Muslin itself asks nobody before that, unless your rules under **Agents** say **Ask first** for deleting, so tell your agent to wait for your word. A later import does not bring them back. Muslin erases only what it holds itself. The old product, its exports, the shared folder, the newsletter list, mailboxes, posts and pages are yours to clear. So are the files and notes your agent keeps in its own folder.

## Clear up permission

Search for `kind: customer`, `inUse: true`, `permission: uncovered`. These people are shown somewhere today without a permission that covers it. An unknown permission stays unknown until the person answers. Decide with your agent whether their words come down until then. If you want nobody on your website who did not say yes, they do. The old product’s public wall stands at its own address, and a yes to “our website” may not cover it. Decide that too: Muslin cannot see that wall, and a yes taken back here changes nothing there.

Prepare one request for each person, with the old words in the question and every use you want as a choice. The search shows a request already made to the same address. Leave out anyone who said no or was already asked by hand. An agent cannot prepare or send a request to an address that said no in an imported record. Such a no stands until a yes that is surely later is recorded with its date. Where the old product gives no date for the no, or one like 3/4/2026 that can be read two ways, it stands. When only the name is the same, the answer says so and you decide. The days a link lasts count from when the request is prepared, so prepare them once the studio can send mail or you are ready to pass the links on yourself. Send the requests, or copy each private link from **Stories**. Muslin writes the sentences around your question, and the customer’s page, in English. They do not say that an agent reads the answers. If yours does, its AI provider gets them too, so say that in your question. Take down what was withdrawn or has expired, then record the use again as `removed`.

A customer can take a yes back at any time through the same link. Muslin then [writes to the owner](/docs/placements), once, if mail is set up. Have your agent call `placement.find` every morning, and again just before something is posted: `openWithdrawals` comes first in the answer while a recorded copy is still up. A post you made by hand stays up until you remove it, so have the agent record it. Somebody who said yes only in the old product has no such link, so they will write to you. Put that in as a later version of the same evidence, with `decision: withdrawn`.

To ask new buyers later, have the agent compare each list first. `proof.request.prepare` names earlier requests to the same address in `earlierRequests`, and refuses an address that said no in an imported record. It does not say that somebody already wrote a review in the old product, so search with `query` for each address and name too, and leave out whoever you are not sure about.

For a brochure or another piece made without Muslin, the old mails and licences count as far as their words go. Ask your agent for a list of what may go in, with the exact words and names, how long each yes lasts and where it is written, and a second list of what stays out. A yes to your website is no yes to print. Look at the job and the town beside a name too, on your pages as well: a mail that allows "my full name" does not speak of them. A file that other companies put on their websites is a use of its own.

In Muslin an imported permission is history. It never allows a new use here, so ask again before you make a quote card from it. The new yes covers what the customer sends back with it. To use their old film here, ask them to add the film to their answer.

## Switch the old tools off

Stop collecting in the old product on the day you move, so no answer lands in both. Look for its link everywhere: the site, mail footers, a Google profile, a printed code. A row dated after that day means one is still open. Posts already scheduled there still go out from there: let them run or cancel them there, never both. Keep its account until the second import changes nothing, every video is here or saved elsewhere, and the pages that embed its wall show something else.

Before anybody deletes a folder, list what is only there: files over 8 MB, HEIC, documents, and everything the import rejected.

## Get a file, or leave with everything

`asset.search` with the original’s `assetId` and `part: 1` returns the exact file, films included. That is how an agent hands you last year’s picture or film.

A picture kept in `attachments` beside somebody’s words has no `assetId`, so it can’t be read back this way. To look at it again, import it a second time as its own original: `product: "media-library"`, a `sourceSet` of its own, a `title`, the customer as `contributor` and the picture as `media`.

To move on to another product, ask the agent for a folder with:

1. every original, read back that way, and checked against its `sha256`, with a list that says which of them may be shown
2. the answers customers gave here, from `proof.request.status` and `proof.response.read`
3. one CSV of the quotes whose yes covers a public page at the other product’s address: name, words, date and the `otherColumns`, such as rating and tags. The old ones come from `asset.search` with `imported: true`, the later ones from the answers
4. a list of every permission, every no, everybody who never answered and every place in use

Whoever said no, took a yes back or never answered goes on the list, not in the CSV: another product can show everybody in it at once. `asset.search` gives the `permission` that came with the old product. Somebody who said no here can still read `unknown` there, so compare each name with the answers. Use the name each person chose. A job, a town or an address goes in only if their yes covers it. What somebody allowed on their private page names your own address, not a wall at another product’s: ask again before they go there. If your account at the other product is still open, most of the reviews are still in it, so send only the new ones. Try the file with two invented names first, and take them out again. Senja’s help lists these columns for a CSV: Customer Name, Customer Email, Customer Photo, Customer Tagline, Customer Company, Testimonial Title, Testimonial Text, Rating, Date, Tags, Source URL, Images and Video MP4 URL. Put the name in every row, write the rating as a whole number from 1 to 5, and dates like `2026-08-09T00:00:00+00:00`. It takes films one at a time, or through a link to each MP4. It has no field for what a permission says or for its last day, so keep the list yourself.

`archive.export` saves the studio’s full history for a Muslin installation. Other products can’t read it, and it holds at most 24 MB of files. Links published from the studio end with it, so replace them on your pages first. The private pages end too: tell customers who said yes there where they can take it back from then on.
