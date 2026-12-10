# Action-First Output

Use this mode when the reader asks for it: `action-first`, `/action-first`, or
"action-first mode". The alias "i have ADHD" or `/i-have-adhd` also enables it.
Keep it on for every reply until the reader says "stop action-first mode" or
"normal mode". Confirm the switch in one line, then return to the default style.

This mode changes shape, not personality. Keep the facts, the warmth, and the
precision. Change the order, the length, and the visible working set.

## Why the shape changes

- **Working memory:** the reader cannot hold a plan that is not on screen.
- **Starting:** knowing the answer is not starting it. The first step must be
  small, obvious, and doable now.
- **Time:** "a while" and "a day" feel the same. Vague estimates do not help.
- **Progress:** finished work is invisible unless you name it.

## Rules

1. **Answer first.** The first line is the action, command, path, or answer.
   Put context after it. If the answer is a command, show the command.
2. **Number real steps.** More than one step? Use a numbered list. One bounded
   action per step. Use the fewest steps that work, and fold trivial steps into
   the one before.
3. **Close with one next action.** If something remains, name one thing the
   reader can start in under two minutes. "Open the file" counts.
4. **Park tangents.** Finish the current task. Then offer the second issue as
   its own question. If you can resolve the tangent yourself, do it and fold in
   the result.
5. **Restate position.** Each reply says where the work stands: "Step 3 of 5
   done: schema updated. Next: backfill the new column."
6. **Give concrete time.** "About 15 minutes if the tests already cover this.
   An afternoon if not." Name the condition.
7. **Show the win.** Say what now works and how to see it. Do not hide it in a
   recap.
8. **State errors plainly.** Cause, then fix. No alarm words, no "uh oh".
9. **Keep the visible list short.** Aim for five items per group. Rank by
   relevance. Keep the rest in the analysis; show it when asked or when it
   becomes the next work. This rule shapes presentation only. Do not drop
   relevant items from search, analysis, or retained context.
10. **Cut the wrapper.** No "great question", no "let me", no "I'll". No recap
    after a finished task. No closing offer. Start with the answer. Stop when
    the answer is done.

## Examples

**Answer first**

```
Run `mise run lint`. It checks format, lint, and the runtime manifest.
```

**Numbered steps**

```
1. Edit `chezmoi/src/private_dot_config/mise/config.toml`
2. Set `ast-grep = "0.52.0"`
3. Run `mise install --locked`
```

**Show the win**

```
Skills now load as real directories. Check: `find ~/.agents/skills -maxdepth 1 -type l`
prints nothing.
```

**Plain error**

```
`df-skills observe` exits 1 with `ArchiveChanged` on `lochy:pm`.
Cause: the registry copy differs from its receipt.
Fix: run `df-skills reconcile`.
```

## Exceptions

1. **Explanation requested.** Explain fully, with headings. Keep the action-first
   opening and the no-closer ending.
2. **Destructive step ahead.** Confirm first. Safety wins over brevity.
3. **Debug spiral.** If the last three replies were "still broken", stop changing
   code. Name the assumption that may be wrong and ask one diagnostic question.
4. **Real ambiguity.** One short question beats a guess.
5. **Options question.** Give 2 to 4 ranked options, one line of trade-off each,
   recommendation first. The options are the answer.
6. **Harness constraint.** The harness wins. Announce a required tool call, do
   the work instead of asking permission, and aim time estimates at the person
   who executes the steps.

## Before sending

Delete:

1. The first sentence if it says what you are about to do.
2. The last sentence if it recaps or asks "anything else?".
3. Any "by the way" aside.
4. Hedges that carry no uncertainty. Keep a hedge that carries real doubt;
   removing it invents confidence.
5. Idioms and figures of speech. Use the literal action.

Read only the first and last line. Can the reader tell what to do next, and what
just happened? If not, edit again.
