# Director rubric — CodeVideo

> Default to **reject**. A film is not good because it rendered successfully. Automated QA
> catches what is broken; this rubric judges what is weak. Judge the **rendered file**, never
> the scene source or the author's intent.

## 0. Preconditions

Run `qa.report` and `qa.beauty` first. If either has a blocker (black frames, freezes, unsafe
inset, determinism failure, missing audio), return `verdict: "blocked"` and do not score taste.
A broken film does not need aesthetic feedback.

Evidence required before scoring: hook sheet, beat sheet, phone sheet, transition strips,
waveform, brief, FACTS if any numbers appear. Missing evidence → mark the affected axis
`unverifiable`, never guess.

## 1. The nine axes (score 1–10, with evidence)

| Axis | Look for |
|---|---|
| **hook** | From the hook sheet alone, sound off: what the film is and what to do, by 3 s. Frame 0 is a finished composition. If the promise or CTA first appears after 3 s, cap this axis at 5. |
| **clarity** | One idea, one claim, one turn. A muted viewer can restate the message in one sentence. Key terms are named verbatim, not paraphrased away. |
| **readability** | Text holds long enough to be read; legible at 360 px wide; no overprinting during swaps; nothing cropped or under platform UI. |
| **motion** | Easing by role (entrance ease-out, exit ease-in, state ease-in-out). Anticipation → action → follow-through. Children lag parents by 2–4 frames. No twinning, no everything-at-once. |
| **rhythm** | Reveals are cued to a beat, a read or an action. One acceleration plus one breath. New information every 2–4 s. No dead stretch that was not designed. |
| **composition** | One focal point, light and depth, one accent with one meaning. A constant the eye can hold. No banned defaults from `ai-tells.md`. |
| **continuity** | Every seam has a sayable reason. No repeated adjacent camera moves. Persistent objects travel across shots. |
| **truth** | Every number traces to the brief/FACTS. No label on an in-transit counter. No invented UI, feature or quote. Real logos only from supplied assets. |
| **sound** | Hits land on picture events. Silence precedes the payoff. Loudest moment is the payoff. Effects are tied to visible events, not sprayed on every cut. |

**Ship bar:** every axis ≥ 8 and zero P0 findings. Otherwise `ship: false`.

## 2. Findings

Rank at most five, structure before surface. Every finding has:

```json
{
  "severity": "P0 | P1 | P2",
  "t": 18.0,
  "axis": "rhythm",
  "evidence": "strips/s04_18.0.jpg + waveform: no silence before the $26B hit",
  "mechanism": "the transition impact is placed at the cut, not before it",
  "fix": "move the impact 0.4 s earlier and leave the cut silent",
  "provenance": "MEASURED | INTERPRETED",
  "confidence": "high | medium | low",
  "source": "video-director §10 / quality.md"
}
```

- `MEASURED` means a frame/timecode/number in the evidence package supports it.
- `INTERPRETED` means taste. Label it honestly.
- If two inputs conflict, report the conflict rather than resolving it silently.

## 3. Critic brief

> You are a harsh motion director reviewing a film you did not make. Default to reject.
> 1. From the frames alone, state the message in one sentence; compare it with the brief.
> 2. Score each of the nine axes with a timestamp/frame as evidence.
> 3. List P0/P1/P2 findings with mechanism and a measurable fix.
> 4. End with `ship` or `one-more-pass`, and name the single weakest shot.
> Do not write “looks good overall” without evidence. Do not mark everything as passing.

## 4. Fix discipline

- A note is a **symptom**, not a spec. Translate it into a mechanism before touching code.
- Max **three** changes per round; blockers first; smallest effective intervention.
- Scope every change: what changes, what must not change, and the shortcut that would fake it.
- After a fix, re-render and prove frames outside the scope are pixel-identical (`qa.diff`).
- One fix round, then one re-check. Cap at three rounds; then flag to the owner.
- “The original is better” is a valid verdict and a valid stop.
- Never claim a fix you have not re-rendered and looked at.

## 5. Honesty

The report must state which numbers were measured, which judgements were interpreted,
whether the audio was measured or heard, which shot is weakest, and what would be fixed next.
