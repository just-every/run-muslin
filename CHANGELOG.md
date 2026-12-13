# Muslin releases

## 0.1.1

Muslin now identifies the two scopes that can bring in history. Batch imports use `studio:transfer`. Archive restore shares `studio:archive` with export and search. The [agent instructions](AGENTS.md#save-a-first-private-creative-brief) explain how to save a private brief before any footage is available. Saving and reading it back require neither import scope.

Update the existing installation. No new migrations or changes to stored data, permissions or publishing.

## 0.1.0

The first studio release adds a private media library, versioned briefs, image rendering, guided walkthroughs and traceable placements. Editors can limit a use and check which managed links stopped serving. Capture and timeline tools run alongside the Worker. Provider integrations require an eligible existing configuration.

This is an initial installation. Apply the listed migrations in order. Retain a private copy of any source material before importing it. Restored history grants no distribution authority.
