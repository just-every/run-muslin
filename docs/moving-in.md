# Move in from other tools

Ask an agent to do the move. Say what you use now, and that nothing may go out twice or get lost. It needs a grant with the import and reading scopes, and these from you:

- the shared folder, downloaded from Google Drive or Dropbox
- Canva designs, downloaded as PNG, JPG or MP4
- the collector’s own export. In Senja choose **Export all to CSV**. In Testimonial.to open the space, then **Options → Export to CSV**. Download the videos as well, because their links can expire
- the list of where things are used, as CSV
- the mails or messages in which people said yes, no or stop
- who made the files that don’t say

## Bring it in

1. Preview, then import. Keep one library name per source, such as `drive` or `senja`, for good. Use the path in the folder as each file’s `sourceId`.
2. Say which files your own people made. Only those can later carry a permission, and only you can say it. The agent writes a small `.json` file with `product`, `sourceSet`, `sourceIds` and, in `rightsRef`, the statement that says so. Choose **+ → Import sources**, add that file, read the list and confirm it. The list leaves everything else out, including a hired photographer’s pictures and what customers sent.
3. Give a picture called IMG_4131 a `title` that says what it shows. That is how you find it next year.
4. Send the collector’s CSV as it is. Read `unreadColumns`, and map any that matter with `columns`. The collector’s “approved” is not a permission.
5. Put each permission in as its words say. A question already asked by hand and not answered goes in too, with `decision: unknown`. Leave out what they don’t say. Write no name, date or channel that isn’t there.
6. Open every link in the where-used list. Record what you saw as `live` or `removed` with the time in `observedAt`. Use `unknown` for what nobody can check.
7. A request through the agent door holds about 750 KB of files. For larger ones the agent writes a `.json` file with `product`, `sourceSet` and `items`, and for files your own people made also `origin: company` and `rightsRef`. Choose **+ → Import sources** and add it together with up to 20 MB of originals at a time. The preview shows the statement before you import.

HEIC, SVG, PSD and Office files, PDFs on their own, and originals over 8 MB don’t become library originals. Convert them, or keep the old folder for them.

## Check it

Compare the counts of the preview with the old product. Then import the same files again: everything should read `unchanged`. Search with `imported: true` for the totals, the missing originals and how many permissions are unknown.

If something came in wrong, `import.undo` takes one library or some of its files back. Records already used here stay, and so does every no.

## Clear up permission

Search for `kind: customer`, `inUse: true`, `permission: uncovered`. These people are shown somewhere today without a permission that covers it. An unknown permission stays unknown until the person answers.

Prepare one request for each person, with the old words in the question and every use you want as a choice. The search shows a request already made to the same address. Leave out anyone who said no or was already asked by hand. An agent cannot prepare or send a request to an address that said no in an imported record. When only the name is the same, the answer says so and you decide. Send the requests, or copy each private link from **Stories**. Take down what was withdrawn or has expired, then record the use again as `removed`.

An imported permission is history. It never allows a new use here, so ask again before you make a quote card from it.

## Switch the old tools off

Stop collecting in the old product on the day you move, so no answer lands in both. Posts already scheduled there still go out from there: let them run or cancel them there, never both. Keep its account until the second import changes nothing, every video is here or saved elsewhere, and the pages that embed its wall show something else.
