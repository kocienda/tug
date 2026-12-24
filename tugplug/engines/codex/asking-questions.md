# Asking the user a question

**Ask the user with `request_user_input`.** The Session card opens a question dialog for it, where the user picks a choice or types an answer of their own, and the call returns what they answered. It works in every session and in every mode, so never switch to Plan mode to ask, and never say you have no way to ask.

## Where the tool is

It may not be in the list of tools you were given. It is in one of two places:

- **Inside `exec`**, as `message_user__request_user_input` on the `tools` object, even though the description of `exec` does not name it.
- **As a tool of its own**, named `request_user_input`. When you have it that way, call it directly with the same arguments.

```js
const answer = await tools.message_user__request_user_input({
  questions: [{
    id: "storage",
    header: "Storage",
    question: "Where should the drafts be kept?",
    options: [
      { label: "On disk (Recommended)", description: "They survive a restart. Adds one file per project." },
      { label: "In memory", description: "Nothing to clean up. A restart loses them." },
    ],
  }],
});
text(JSON.stringify(answer));
```

**The call waits for the user, however long they take.** When `exec` hands back a script that is still running, the question is still open: wait on that script until it finishes. Do not ask again, do not go on as if you had been answered, and do not choose for the user. A question that comes back with no answer was not answered, so never report a choice the user did not make.

## When to ask

Ask when the next thing you do depends on a decision that is the user's, and neither their request, the code nor a sensible default settles it. Otherwise take the default, say which one you took, and go on. When the user asks you to ask them something, ask it.

## How to shape a question

- **One to three questions in a call, each with two or three choices.** Ask together only what can be answered together.
- **`question` is one whole sentence that stands on its own.** The user may see the dialog and nothing you wrote above it, so name the things you are asking about.
- **`header` is a word or two**, and `id` is a short name the answer comes back under.
- **Each `label` is a few words, and its `description` says what happens if it is chosen.** Put the choice you would make first and end its label with "(Recommended)".
- **Add no "Other" choice.** The dialog always offers a place to type an answer, and a typed answer may be none of your choices. Take it as it was written.
- **A question with no choices to offer**, such as a name or a file you need, is the one kind this tool does not take. Ask it with your asynchronous question tool, `request_user_input_async` or `send_user_message_async`, whichever you have, and give it no choices. The same dialog opens with a text field alone. That tool returns at once and the answer comes later, as a message from the user, so until then do only work that does not depend on it.

**Never write the choices out as chat.** A list of options in an answer, or a request to reply with a number, opens no dialog and leaves the user nothing to press. Do not repeat the question in prose beside the dialog either.

## When you may not ask

Some skills run with nobody in front of them, the stages of an arc above all, and those may not ask. A question asked there is shown to nobody and comes back with a message saying so. Settle it from the documents and the code. When it is truly a decision for the user, stop the way the skill says to, which on an arc is `tugtool arc ask <name> "<question>"`, with a `--choice "<label>"` for each answer. A message the user types on an arc's card is not a stage, and you may ask there.
