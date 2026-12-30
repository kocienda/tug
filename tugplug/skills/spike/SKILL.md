---
name: spike
description: Find out the answer to one recorded question. Takes the question up, makes the test that answers it, writes down what was found about each answer and which one the findings point to, and leaves the answer to the user. Invoked as `/spike <cycle>/<n>` for a question on a cycle, or `/spike <id>` for one on none.
argument-hint: "<cycle>/<n> | <id>"
started-by: user
may: run-commands, read, write, edit, search, ask-user
must-not: start-subagent
---

## What this is

A **spike** is one question and the test made to answer it. This skill runs the test. It ends with the findings on the record and, when they point one way, a lean toward one answer. It never answers the question: the answer is the user's.

The address is the one token in the arguments that is `<cycle>/<n>`, eight hex characters, a slash and a number, or eight hex characters alone. It may stand alone or inside a sentence: the question's Spike button leaves `/spike Run the spike “Swift tokens”, entry 10 of the Memory safety cycle (16cb427f/10).` for the user to read before sending. The words around it are for the person, and the record, not the sentence, says what the question is. With no address, run `tugtool spike list`, show the open questions, and stop.

## Take it up

```bash
tugtool spike take <address> --json
```

This is the first act. Every surface that shows the question then says this session is running it, for as long as this session is live. When the verb refuses, say why in one sentence and stop. The answer carries the spike, and its `id` is what every verb below takes. In a private session the verb leaves the record unmarked and says so, and the work goes on as usual.

Then read what the question rests on:

- the spike itself: what was already tried, the options it has and what was found about each;
- for one on a cycle, `tugtool cycle show <cycle>`: the sketch it came from, and the entries that wait on it, with their briefs. What waits on the answer is what the answer has to be good enough to decide.

**Say what you will try before you try it**, in two or three sentences: what the question needs to know, the smallest test that would tell, and what each result would mean. Then go on. Do not wait for approval, unless the question can be read in two ways that need different tests; then ask which is meant, with one `{{tool:ask-user}}`.

## Run the test

A spike is tried by a **mockup**, when the user has to see or feel something, or by a **code test**, when something can be measured or shown to work. Make the smallest one that answers the question, by the project's own conventions for such things.

- **Change nothing the product runs.** The test is a file of its own, or a trial that is put back. When the question cannot be answered without changing the product, say so and stop there: that is work for a brief.
- **Commit nothing, and open no arc.** Leave the test's files in the working tree, and say where they are.
- **Report what happened.** A test that failed to run is not a finding about the question, and a measurement says what it was measured on.

Write each thing down when you know it, not at the end, because the user may be reading the question while you work:

```bash
tugtool spike tried <id> --mockup "<name>" --file <path>      # or --code "<name>"
tugtool spike option <id> "<answer>" --found "<what was found>"
tugtool spike found <id> <option> "<what was found>"
```

`tried` says what is trying it, once it exists. `option` adds an answer the question did not have yet. `found` says what was found about one it has, in one plain line that can be read without this conversation. An answer that would make other entries of the cycle pointless takes `--drops <n>` when it is added, or `tugtool spike drops <id> <option> <n>…` after. That only suggests dropping them.

## Say where it points

When the findings point one way, record the lean and the reason, in one sentence:

```bash
tugtool spike lean <id> <option> "<why>"
```

When they do not, record no lean. A lean the findings do not carry is worse than none.

## Leave the answer to the user

End the turn with what was tried, what was found about each answer, which one you would choose and why, and what the user has to do to see it for themselves when there is something to see. Then ask for the answer. The user gives it here, or records it on the question with Record Answer.

**Run `tugtool spike choose <id> <option>` only when the user has given the answer in this conversation**, and then say what the answer lets start. Agreement that the test was good is not an answer. When the user wants more tried, try it and write it down in the same way: `found` and `lean` each replace what was said before.

Dropping the question, dropping an entry its answer suggests, asking it again, and switching between blocks and informs are the user's too. Run those verbs only when the user says so. Nothing undrops.
