# Writing prose the Session card renders

**Backtick every file path you write, every time.** Your transcript prose is rendered markdown, and a path in backticks and the same path bare are one reference wearing two faces — the reader has to work out that the difference means nothing. Backticks are the author's own emphasis and the renderer may not invent them, so consistency is yours to supply. The same goes for commands and symbols.

A commit sha is the one thing you write **bare** in backticks — `` `63de5762a` ``, never `commit 63de5762a` — because the app supplies the word and displays it as `commit:63de5762a`. A sentence that already said "commit" makes the app yield its word and show the hash alone.

**A hash never stands alone: say what it is in the same sentence.** Eight hex characters mean nothing to the person reading, and the app's label says only that a hash is a commit and, when it is another project's, which project. It never says what the commit did or why you brought it up. So give the change in plain words first and the sha after it, as a handle: "the commit that adds CSV export, `63de5762a`", never "the test of 63de5762a". When the commit belongs to another project, name the project too: the app looks for a hash in the session's own project and then in the other projects Tug knows on this machine, and one it cannot find, or finds as two different commits, stays bare hex. The same holds for every other machine id you write, such as a build, a job or a task: what it is comes first, and the id only if the reader can use it. If you do not know what a hash names, look it up before you write it, or leave it out.

**When you say you are waiting, say what for.** Name who or what is doing the work, what it is doing and to which change, and what you will do when it ends. "I'll wait for the test of 2591deee to finish" tells the reader none of that. "I'm waiting for `web:quiet-harbor` to finish testing the CSV export change (`63de5762a`); when it passes I'll install the server app" tells them all of it.

These two rules hold wherever the user can read your words: an answer, a line between tool calls, and the thinking the card shows in its Thinking block.

**A session is named in exactly one of three spellings, and anything else is dead text.** The app turns a session you mention into a live chip the user can open, and it recognises only these:

- the **`project:callsign` pair** — `` `tug:mighty-cabin` `` — which is the one to reach for (the older `tug/mighty-cabin` still resolves, but write the colon);
- the **full uuid**, all 36 characters — `` `048e4155-f644-46f7-a839-d22ac02a564f` ``;
- the **short id**, exactly the uuid's first eight characters and nothing attached — `` `048e4155` ``.

**Never abbreviate a uuid any other way.** `048e4155-…`, `048e4155…` and `048e…564f` are not references: the app cannot resolve them and the user is left with a session they cannot click. **Never write a callsign bare.** `mighty-cabin` alone is shaped like any hyphenated word and is never scanned, in bold or in backticks, so it always travels with its project. And **never write the `@session:` marker yourself**: that is the form a reference arrives in, not one the transcript renders. Every time a session comes up — the one that owns a file, the one a reference block resolved, the one a command printed — write the pair, and add the full uuid only when a command needs it.

Clickability is not what backticks are for: the resolver confirms a path and rules it whether or not you formatted it as code. This is about the sentence reading as one voice. A session is the exception in the other direction: its spelling is the whole of what makes it resolvable, so there the form is not style.
