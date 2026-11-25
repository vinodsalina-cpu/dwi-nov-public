# 09. How will we measure useful improvement alongside harm?

Research group 2. How will we recognize a good answer?

**Research phase** Now

**Primary input** DWI code, examples, and experiments

Track harmful omissions, invented requirements, unnecessary edits, useful clarifications, and the fraction of requests helped. An always-unchanged model makes the last measure essential.

## Repository answer

**Coverage** 2/10

The Markov study counts probe hits and false alarms, reviews their effect on real prompts, and explains why the sample cannot establish real-prompt recall. The checked-in Qwen suite uses controlled outputs, so its passes describe workflow behavior. [Markov eligibility review](../../MARKOV-ELIGIBILITY-REVIEW.md#L3) · [Markov eligibility review](../../MARKOV-ELIGIBILITY-REVIEW.md#L31) · [Workflow notes](../../REVIEW-WORKFLOW.md#L91)

## Extracted evidence from supplied papers — 22 November 2026

*Locators use PDF page numbers. DWI implications below are proposals; repository coverage is unchanged.*

**Reported evidence — role extraction errors hidden by an average.** Fritz et al. evaluate role extraction on 150 requirements. Table III reports average precision 0.890, recall 0.801 and F1 0.830, while comparison-operator F1 is 0.400 and property recall is 0.451. Property precision is 1.000: the table indicates missed properties, not frequent false property detections. Their separate requirement/non-requirement classifier's F1 of 0.946 must not be presented as extraction accuracy. [Fritz et al. (2021), §VI.A–B, Tables II–III, PDF p. 4](</Users/vi/Downloads/134-IJKE-C0002.pdf#page=4>)

**DWI inference.** Report role-specific misses and invented findings, then measure whether each complete action–target–condition relation survives. A favourable aggregate could conceal failures on exactly the limits or prohibitions that matter most. Keep useful rewrite improvement and unnecessary edits alongside extraction metrics.

## Evidence and next steps

**Next work.** Implement measures of useful improvement, harmful change and review burden; use initial product judgments while calibration data accumulates.

### Evidence awaits — proceed

- [Awaiting — Define and measure useful clarifications, harmful omissions, invented requirements, unnecessary edits, and the share of eligible requests helped on a held-out rewrite set.]
- [Awaiting — Measure DWI harm by obligation type and end-to-end relation preservation; this paper supplies neither DWI thresholds nor acceptable harm rates.]

