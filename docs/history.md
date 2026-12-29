# History and policy

## Keep a private archive

Choose **⋯ → Export archive** in the top bar. Keep the file private and store its checksum separately. **Restore history** checks the expected checksum. **Search history** searches a restored archive by source, placement, receipt or grant. It does not reopen links or grant permissions.

Search by the full placement ID and read the state beside that ID. A search for `live` can match the word `delivered`. Two copies can share the same picture, destination and custodian. Placement details in the archive omit the address entered in **Log external copy**. Use **Where it went** in the original or recovered installation to match each ID to its address.

In a fresh export of current records, read the placement’s `observedState` alongside `details.status`.

- Logged copies and issued downloads read `unconfirmed`, with or without an address. A permitted copy and one awaiting removal can both have this label.
- `live` means a managed link was available or a controller confirmed the placement on readback. An available link proves only that Muslin made the file available. A blocked link reads `disabled`. A confirmed removal reads `removed`.

Match the placement’s grant IDs to `rightsHistory` and check the channel on each withdrawal. For example, taking back website use can leave an organic post of the same picture permitted. Check removal requests separately for each placement ID.

Older exports can label a logged address `live` without a publication receipt. Exports through 0.1.41 can also do this for downloads. Keep the archive and checksum intact. In an otherwise empty studio with one restored history, **Export archive** returns that history with its original labels.

Only the operator who restored a history can search it here. If another operator restores the same archive here, the result is `conflict`. Keep the receipt and verify each ID against the current installation.

Ask the custodian what arrived and check publication with the publisher. For a new handoff, [check the exact copy in Studio](/docs/placements#hand-off-approved-downloads). Private history cannot replace an installation backup and its stop lists.

## Control agent work

Choose **Agents** to review the installation’s policy and recent activity, and to take back a yes you gave for later mails. Owners can use **Pause agents** to suspend agent work. Browser sessions remain available. An agent approval cannot replace a participant’s own permission.

For an installation update, keep a private backup and verify the restore before switching. See [deployment and recovery](https://github.com/just-every/run-muslin/blob/main/OPERATIONS.md).
