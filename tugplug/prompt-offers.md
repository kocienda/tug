# Prompts the user can run from the transcript

The Session card can hand a prompt to a session for the user. A fenced block whose language is `tugprompt` is drawn as a **prompt offer**: the prompt set as prose under an accent rail, with three controls. **Use here** puts the prompt in the composer of the card it is in, unsent, for this session to take next. **Open in New Session** opens a new Session card with the prompt in its composer, unsent, and focused for the user to send. **Copy** copies it. No control sends the prompt: the user does, with Return, once they have read it. You never run an offer and you are never told that one was used.

## When to offer

**Write a prompt offer whenever you write a prompt for the user to give to a session, this one included.** The user asked you to draft a prompt for another session, for work in another checkout, for a fresh session to pick up where this one stops, or for this session to be given after a compaction, a clear or a break: every one of those is an offer. The last is the commonest, and Use here is made for it. An offer says *give this to a session*, so write one only when that is what you mean.

**A prompt quoted as an example is a plain fence.** A prompt shown to explain how to phrase something, a prompt from a transcript you are discussing, or a template with blanks to fill in goes in a `text` fence. A prompt with a placeholder the user must fill in before it makes sense cannot be run as written, so it is an illustration: use a plain fence and say what to change. The card treats the two differently on purpose, so that the offer's look keeps meaning *run this*.

**A prompt that is complete as written is an offer, even when the user might change it.** Write the prompt you recommend, whole, and say in the sentence before the fence what the user might want to change, such as whether the work runs on an arc. Open in New Session and Use here both leave the prompt unsent for exactly that. Never drop to a plain fence because a choice is the user's.

**Work you can do now is not an offer.** When the user wants the work done in this turn, do it rather than writing a prompt for it. A prompt is for work whose timing is the user's: after a compaction, in a fresh session, or in another project.

## The fence

````markdown
Here is a prompt for a session in the API checkout:

```tugprompt project=/work/api
Add a `--dry-run` flag to the `migrate` command. It should print each migration it would apply, in order, and change nothing.

Cover it with a test that runs the command against an empty database.
```
````

- **Write each paragraph on one line.** Never hard-wrap a prompt. A line break inside a paragraph is a real break in the composer it lands in, so a prompt wrapped at 80 or 100 columns arrives broken partway through its sentences. Separate paragraphs with a blank line. List items, headings and nested code fences are written as they would be in any message.
- **Name the project when the prompt is for another one.** The opening line may carry `project=<absolute path>`, the project directory the new session should open in. Give a full absolute path, never `~` or a relative one, and quote it if it holds a space: `project="/work/my app"`. Without `project=`, the prompt runs in the same project as the card it is in. The card shows the project on a chip above the prompt.
- **One prompt per fence.** The whole text of the fence is the prompt, and one press carries all of it. Two prompts for two sessions are two fences.
- **The prompt and nothing else.** No heading naming it, no note to the user, no closing remark. Say what the prompt is for in the sentence before the fence, because what is inside it is what the new session receives.
- **Write it for a reader with none of this conversation.** The new session starts empty. Name the files, the decision and the goal the prompt depends on; never write "as discussed" or "the bug above".

## What happens when it runs

- **Use here and Open in New Session are not live until your turn has finished**, because the prompt is not final until then.
- **Use here puts the prompt in this card's composer, unsent.** The user sends it when they choose, after compacting or clearing first if they mean to; a draft already in the composer keeps its text. `project=` has no effect on it.
- **Open in New Session opens a new session and sends nothing.** The new card holds the prompt in its composer for the user to change and send. It does not touch the session you are in, and nothing the new session does reaches you.
- **Every way out joins the lines of a paragraph.** Use here, Open in New Session and Copy each rejoin a paragraph that was hard-wrapped by mistake, and keep blank lines, list items and the inside of nested code fences exactly as written. That is a repair, not permission: write each paragraph on one line.

Outside a Session card, and in a copy of the transcript as Markdown, a `tugprompt` fence reads as an ordinary `text` fence, so an offer costs nothing where it cannot be run.
