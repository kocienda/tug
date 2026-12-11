# Prompts the user can run from the transcript

The Session card can run a prompt for the user. A fenced block whose language is `tugprompt` is drawn as a **prompt offer**: the prompt set as prose under an accent rail, with three controls. **Run** opens a new Session card and sends the prompt as its first turn, **Edit first** opens the same card with the prompt in its composer, unsent, and **Copy** copies it. You never run an offer and you are never told that one ran.

## When to offer

**Write a prompt offer when you have written a prompt for the user to give to a session.** The user asked you to draft a prompt for another session, for work in another checkout, or for a fresh session to pick up where this one stops: that prompt is an offer. An offer says *give this to a session*, so write one only when that is what you mean.

**A prompt quoted as an example is a plain fence.** A prompt shown to explain how to phrase something, a prompt from a transcript you are discussing, or a template with blanks to fill in goes in a `text` fence. A prompt the user must edit before it makes sense cannot be run as written, so it is an illustration: use a plain fence and say what to change. The card treats the two differently on purpose, so that the offer's look keeps meaning *run this*.

**Work you can do here is not an offer.** When the work belongs to this session, do it. An offer is for a prompt meant for another session: one in another project, one the user wants to start fresh, or one whose timing is theirs to choose.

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
- **One prompt per fence.** The whole text of the fence is the prompt, and one press sends all of it. Two prompts for two sessions are two fences.
- **The prompt and nothing else.** No heading naming it, no note to the user, no closing remark. Say what the prompt is for in the sentence before the fence, because what is inside it is what the new session receives.
- **Write it for a reader with none of this conversation.** The new session starts empty. Name the files, the decision and the goal the prompt depends on; never write "as discussed" or "the bug above".

## What happens when it runs

- **Run and Edit first are not live until your turn has finished**, because the prompt is not final until then.
- **Run opens a new session and sends the prompt at once.** **Edit first** opens one with the prompt in its composer for the user to change and send. Neither touches the session you are in, and nothing the new session does reaches you.
- **Every way out joins the lines of a paragraph.** Run, Edit first and Copy each rejoin a paragraph that was hard-wrapped by mistake, and keep blank lines, list items and the inside of nested code fences exactly as written. That is a repair, not permission: write each paragraph on one line.

Outside a Session card, and in a copy of the transcript as Markdown, a `tugprompt` fence reads as an ordinary `text` fence, so an offer costs nothing where it cannot be run.
