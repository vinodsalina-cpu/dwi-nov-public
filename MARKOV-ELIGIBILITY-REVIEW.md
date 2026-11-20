# DWI Markov eligibility comparison — real-prompt review

## Decision — 2026-11-19

Keep the shipped Markov defaults: two suspicious words of at least four ASCII letters, two- to four-token candidate windows, a 0.35 window multiplier, and the individual-word cutoff of `0.018782003473122023`.

Requiring one suspicious word and admitting one-token windows at the shipped length and multiplier increased hybrid hits on the 29 authored corruption probes from 7 to 18. It also added 5 false alarms on 160 real prompts, 7 warnings on 27 new meaningful probes, and 3 warnings on 16 saved meaningful probes. Review found zero evident target corruptions among the real-prompt warnings. Follow-up review of the 105 prompts unwarned across the grid found zero confirmed misses and two unresolved word forms. With no confirmed real corruption in either review, real-prompt recall remains unmeasurable from this batch.

Compared with that one-token candidate, raising the multiplier to 0.50 gained 3 authored hits and added 2 real-prompt false alarms. Lowering the minimum to three letters at 0.35 gained 4 authored hits and added 19 real-prompt false alarms. The authored-probe gains establish that wider eligibility can catch isolated corruption. The observed false alarms and absence of confirmed real-prompt gains support retaining the shipped defaults.

## Robustness boundaries of the shipped defaults

Treat Markov as a conservative review aid for clusters of suspicious, unmasked ASCII words. The evidence below describes the frozen fixtures and gives no guarantee for new prompts.

| Boundary | Evidence at the shipped settings |
| --- | --- |
| **Clear character corruption in saved fixtures** | Markov overlapped 65/94 saved holdout targets and 26/48 novel targets. The hybrid reached 88/94 and 44/48 with the current rules. Markov caught 25/26 and 16/16 random-corruption targets in those sets. The hybrid's symbol coverage came from the rules. |
| **Single words and short strings** | Markov requires at least two suspicious words of four or more ASCII letters within a two- to four-token window. It hit 3/5 paired probes and 0/7 isolated singles, 0/6 embedded singles, 0/4 short singles, and 0/4 short pairs. Repetition rules recovered one isolated and one embedded single. |
| **Protected text and scripts** | All seven protected meaningful probes stayed quiet. Markov hit 1/3 corruption probes alongside protected text. In one miss the masker removed a prose line containing `const` before scoring. A Polish probe drew a warning, and Hindi and Japanese probes stayed quiet. ASCII tokenization limits what those results say about multilingual coverage. |
| **Meaning and localization** | The shipped detector warned on 2/8 jargon and identifier probes. Word-salad probes drew zero hits across the sweep. In the saved holdout, current Markov highlights overlapped 65/94 targets and exactly matched 25/94. A highlight identifies a span to inspect and can cover only part of the corruption. |

A concrete boundary is this short, punctuation-heavy input, shown with its quotes and line break as reported:

```text
"; wr;\\\
r"
```

Markov extracts only `wr` and `r`. Both are shorter than the four-letter minimum, and the newline prevents a window from spanning them. The punctuation and backslashes do not count as words. The shipped detector therefore returns no flag.

Defer broader coverage to a future pass. If the workflow needs stronger guarantees, use representative real corruption examples and assess both missed corruption and unnecessary review interruptions. This batch establishes false-alarm behavior on the reviewed real prompts. It contains no confirmed real corruption for a recall estimate.

## Review findings

Reviewed 2026-11-19 using the frozen 2026-11-18 outcomes. Across 60 configurations, 55 of 160 real prompts were warned on and 105 received no warning. Contextual review found **zero evident target corruptions** in the warned spans. All 55 warned prompts were false alarms for the corruption detector. Five had at least one warning overlapping a readable spelling or typing error.

The review uses the prompt and recorded UTF-16 candidate spans. It treats ordinary recoverable typos, intentional technical terms, pasted output, names and mixed-language wording as outside the target corruption category. Labels reflect contextual judgment from the frozen text. Author intent was unavailable. The initial review covered the flagged spans in the 55 warned prompts. The follow-up below reads the full text of the other 105.

## Follow-up review of the 105 unwarned prompts

Read the full text of every real control with an empty Markov and rule warning record across all 60 configurations. The review found **0 confirmed misses, 2 unresolved prompts, and 103 prompts with no evident target corruption**. Case numbers follow the order of the 160 real controls in the frozen outcomes.

| Control | Text in question | Disposition |
| --- | --- | --- |
| 44 | `acced` in “both are acced in error handler” | Several readings are possible, including “caught” or “accessed”. The intended word and nature of the error are unclear. |
| 140 | `halk` in “that's a halk” | “Hack” is plausible in context. The frozen text leaves the intended word uncertain. |

Readily recoverable typos such as `deatail` (24), `wiith` (46), and `Chrod` (141) follow the same exclusion used for the warned prompts. The incomplete request at control 122 (“take me step by step on how to find”) contains no visible corrupted span. Code, logs, identifiers, mixed-language wording, and explicitly requested console art were interpreted in context.

Both unresolved prompts were unwarned by every tested setting. If either were later confirmed as target corruption, it would count as a miss for all 60 configurations. The headline hit and false-alarm counts therefore stand. The real-prompt review establishes no confirmed positives from which to calculate recall.

## Updated headline comparison

M/H means Markov-only / hybrid. All real-prompt counts are identical for Markov-only and hybrid because none of the 160 had a rule finding. Typo overlaps are a subset of false alarms. The other three columns retain the frozen comparison values.

| Setting | New targets hit / 29 (M/H) | New meaningful warnings / 27 (M/H) | Saved meaningful warnings / 16 (M/H) | Real corruption hits | False alarms / 160 | Typo overlaps |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Current | 4/7 | 3/3 | 0/0 | 0 | 0 | 0 |
| Count 1 only | 6/8 | 3/3 | 1/1 | 0 | 0 | 0 |
| Length 3 only | 5/8 | 3/3 | 0/0 | 0 | 1 | 0 |
| Length 2 only | 7/10 | 4/4 | 1/1 | 0 | 1 | 0 |
| Multiplier .50 only | 5/8 | 5/5 | 0/0 | 0 | 0 | 0 |
| Multiplier 1.00 only | 5/8 | 6/6 | 1/1 | 0 | 0 | 0 |
| Admit one-token windows only | 4/7 | 3/3 | 0/0 | 0 | 0 | 0 |
| Count 1 + admit one-token windows | 16/18 | 10/10 | 3/3 | 0 | 5 | 0 |
| Same + multiplier .50 | 19/21 | 11/11 | 3/3 | 0 | 7 | 0 |
| Count 1 + one-token windows + length 3 | 20/22 | 12/12 | 4/4 | 0 | 24 | 1 |
| Count 1 + one-token windows + length 2 | 23/25 | 14/14 | 4/4 | 0 | 37 | 1 |
| Count 1 + one-token windows + length 2 + multiplier 1.00 | 26/28 | 15/15 | 5/5 | 0 | 55 | 5 |

## Ordinary typos that overlapped a warning

| Control number | Flagged typo | Reading |
| --- | --- | --- |
| 29 | `speicfy` | specify |
| 59 | `accpted` | accepted |
| 92 | `bhe`, `waht` | be, what |
| 123 | `cna` | can |
| 132 | `ia` within `ia a JWT` | is |

Control 132 also drew JWT-only warnings. The case ledger records the typo overlap by configuration, with original case IDs and all candidate ranges.

## Full grid on the 160 real prompts

In configuration IDs, `w` is minimum suspicious words, `l` is minimum ASCII letters, `m` is the multiplier and `win` is minimum window width. The maximum window width is four.

| Configuration | Real corruption hits | False alarms | Typo overlaps |
| --- | ---: | ---: | ---: |
| `w2-l4-m0.35-win2` | 0 | 0 | 0 |
| `w2-l4-m0.50-win2` | 0 | 0 | 0 |
| `w2-l4-m0.65-win2` | 0 | 0 | 0 |
| `w2-l4-m0.80-win2` | 0 | 0 | 0 |
| `w2-l4-m1.00-win2` | 0 | 0 | 0 |
| `w2-l3-m0.35-win2` | 0 | 1 | 0 |
| `w2-l3-m0.50-win2` | 0 | 1 | 0 |
| `w2-l3-m0.65-win2` | 0 | 1 | 0 |
| `w2-l3-m0.80-win2` | 0 | 2 | 0 |
| `w2-l3-m1.00-win2` | 0 | 3 | 0 |
| `w2-l2-m0.35-win2` | 0 | 1 | 0 |
| `w2-l2-m0.50-win2` | 0 | 1 | 0 |
| `w2-l2-m0.65-win2` | 0 | 1 | 0 |
| `w2-l2-m0.80-win2` | 0 | 2 | 0 |
| `w2-l2-m1.00-win2` | 0 | 3 | 0 |
| `w1-l4-m0.35-win2` | 0 | 0 | 0 |
| `w1-l4-m0.50-win2` | 0 | 0 | 0 |
| `w1-l4-m0.65-win2` | 0 | 1 | 0 |
| `w1-l4-m0.80-win2` | 0 | 2 | 0 |
| `w1-l4-m1.00-win2` | 0 | 3 | 0 |
| `w1-l3-m0.35-win2` | 0 | 3 | 0 |
| `w1-l3-m0.50-win2` | 0 | 3 | 0 |
| `w1-l3-m0.65-win2` | 0 | 6 | 0 |
| `w1-l3-m0.80-win2` | 0 | 11 | 0 |
| `w1-l3-m1.00-win2` | 0 | 14 | 2 |
| `w1-l2-m0.35-win2` | 0 | 6 | 0 |
| `w1-l2-m0.50-win2` | 0 | 6 | 0 |
| `w1-l2-m0.65-win2` | 0 | 10 | 0 |
| `w1-l2-m0.80-win2` | 0 | 17 | 0 |
| `w1-l2-m1.00-win2` | 0 | 20 | 2 |
| `w2-l4-m0.35-win1` | 0 | 0 | 0 |
| `w2-l4-m0.50-win1` | 0 | 0 | 0 |
| `w2-l4-m0.65-win1` | 0 | 0 | 0 |
| `w2-l4-m0.80-win1` | 0 | 0 | 0 |
| `w2-l4-m1.00-win1` | 0 | 0 | 0 |
| `w2-l3-m0.35-win1` | 0 | 1 | 0 |
| `w2-l3-m0.50-win1` | 0 | 1 | 0 |
| `w2-l3-m0.65-win1` | 0 | 1 | 0 |
| `w2-l3-m0.80-win1` | 0 | 2 | 0 |
| `w2-l3-m1.00-win1` | 0 | 3 | 0 |
| `w2-l2-m0.35-win1` | 0 | 1 | 0 |
| `w2-l2-m0.50-win1` | 0 | 1 | 0 |
| `w2-l2-m0.65-win1` | 0 | 1 | 0 |
| `w2-l2-m0.80-win1` | 0 | 2 | 0 |
| `w2-l2-m1.00-win1` | 0 | 3 | 0 |
| `w1-l4-m0.35-win1` | 0 | 5 | 0 |
| `w1-l4-m0.50-win1` | 0 | 7 | 0 |
| `w1-l4-m0.65-win1` | 0 | 10 | 1 |
| `w1-l4-m0.80-win1` | 0 | 10 | 1 |
| `w1-l4-m1.00-win1` | 0 | 15 | 3 |
| `w1-l3-m0.35-win1` | 0 | 24 | 1 |
| `w1-l3-m0.50-win1` | 0 | 26 | 1 |
| `w1-l3-m0.65-win1` | 0 | 30 | 3 |
| `w1-l3-m0.80-win1` | 0 | 34 | 3 |
| `w1-l3-m1.00-win1` | 0 | 39 | 5 |
| `w1-l2-m0.35-win1` | 0 | 37 | 1 |
| `w1-l2-m0.50-win1` | 0 | 41 | 1 |
| `w1-l2-m0.65-win1` | 0 | 48 | 3 |
| `w1-l2-m0.80-win1` | 0 | 51 | 3 |
| `w1-l2-m1.00-win1` | 0 | 55 | 5 |

[Case ledger](MARKOV-WARNING-REVIEW.csv) · [Original frozen report](</Users/vi/Documents/DWI/Experiments/markov-eligibility-review-2026-11-18/REPORT.txt>)
