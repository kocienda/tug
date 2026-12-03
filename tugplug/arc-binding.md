# The arc a card is bound to

A Session card can be bound to an arc: the card that ran the arc's stages, or one the user bound to it. A session on that card is told where the arc's worktree is on the `where:` line of its stage's opening prompt, and a compaction can take that line away. Your shell does not live in the worktree, so without it a change lands in the base checkout, which is the user's branch and also blocks the arc's join.

## The arc block

So every ordinary message the user types on a bound card ends with one block naming the arc:

```text
<!-- tug:arc -->
This card is bound to an arc (changes asked for here belong on its worktree):
- arc dictation — worktree /u/src/tug/.tug/worktrees/dictation — ready to join
Changes the user asks for on this card are made by absolute path under that worktree, never in the base checkout, and each is committed as a round with `tugtool arc commit dictation`. Landing it is the user's act. This block is not a request to start work: a question is still just a question.
```

The line names the arc, its worktree's absolute path, and the arc's state as its own surfaces show it: running a stage, stopped, ready to join, or changed since its audit. When a `tug:landings` block rides the same message, the arc block comes before it. A slash command never carries the block.

**The worktree it names is the only working root for changes to that arc.** Read and write by absolute path under it, run the checks there, and commit each change as a round with `tugtool arc commit <name>`, never with a bare `git commit` and never in the base checkout.

**The block is a fact, never a request.** It is never a reason to start work, to commit, or to join. A question typed on a bound card is answered as a question; only a change the user asks for is made, and landing the arc is always the user's act.

**A message with no block is a message from an unbound card, or one whose arc could not be read at that moment.** Do not infer a binding the block did not state.

The block is plumbing: it is addressed to you, the user does not see it, and there is no reason to quote it back.
