# 25. Distillation

Research group 4. Which adapters, heads, or other components earn their place?

**Research phase** After first release

Can a stronger model provide useful training examples or labels for a small shipped model, and do independent human labels confirm that the student learned the intended distinction?

## Repository answer

**Coverage** 0/10

## Extracted evidence from supplied papers — 22 November 2026

*Locators use PDF page numbers. DWI implications below are proposals; repository coverage is unchanged.*

**Reported evidence — teacher-generated training data.** Mobile AI Factory uses a local 35B teacher to generate examples targeted at observed failure categories, while an API orchestrator chooses training interventions. The student is trained on answer tokens. The authors discuss richer distillation objectives as future work; these experiments do not establish a logit-matching or hidden-state distillation method. [Li et al., Mobile AI Factory v1 (2026), §§4.3.2–4.4, 5.1, 6, PDF pp. 7–8, 13](</Users/vi/Downloads/2611.13509v1.pdf#page=8>)

**Domain boundary.** The proposed teacher-score threshold is bypassed on seven tasks in the main runs. Teacher quality-control verdicts are not used to filter rows on the remaining tasks without strict programmatic checks. Therefore, the reported gains are not evidence that the full proposed synthetic-data safeguard stack was enforced, or that teacher labels match independent human judgment. [Li et al., Mobile AI Factory v1 (2026), §4.3.2 and §5.1, PDF pp. 7–8](</Users/vi/Downloads/2611.13509v1.pdf#page=7>)

**DWI inference.** Teacher-generated examples can be one later source of supervision. Keep their provenance and independently check permission, negation and condition labels.

## Evidence and next steps

**Next work.** When scheduled, try teacher-assisted labels against human-only data and retain independent review of consequential distinctions.

### Evidence awaits — proceed

- [Awaiting — No teacher-generated labels, student training, or independent evaluation was found. Compare distilled training data with human-labeled data and verify learned distinctions on an independently reviewed holdout.]
- [Awaiting — Compare human-only and teacher-assisted DWI data with an independently reviewed holdout; do not treat teacher agreement or output validity as correctness.]

