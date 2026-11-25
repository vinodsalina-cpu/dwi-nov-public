# 52. What evidence would make senior reviewers adopt, revise, or reject the first candidate?

Research group 8. What may learn locally, and when is the first candidate done?

**Research phase** Before first release

Give them blind comparisons, representative failures, costs measured in the required Linux test container, provisional target-hardware estimates, and the user assumptions on which each design decision depends. No Latitude devices are available; native Latitude validation follows a satisfactory first release and device availability under [hardware availability and release sequencing](34-minimum-target-hardware.md#hardware-availability-and-release-sequencing).

Apply [question 10's decision guidance](10-candidate-selection-criteria.md#deciding-with-incomplete-evidence): assess expected benefit, relevant evidence, remaining work and the consequences of uncertainty together. A promising candidate can be selected with reasoned assumptions and targeted follow-up work. Neither the absence of local measurements nor the familiarity of the baseline should decide the outcome on its own.

## Repository answer

**Coverage** 3/10

The checked-in workflow review records acceptance decisions and test scope, including mock Qwen and unverified live inference. The detector review gives sample limits and explicit reasons for retaining its baseline. Both give a precedent for showing reviewers evidence and known failure cases. [Workflow notes](../../REVIEW-WORKFLOW.md#L16) · [Workflow notes](../../REVIEW-WORKFLOW.md#L91) · [Markov eligibility review](../../MARKOV-ELIGIBILITY-REVIEW.md#L3)

## Evidence and next steps

**Next work.** Prepare a viable first candidate and a concise adoption rationale for senior review, using grounded assumptions where direct measurements are unavailable.

### Evidence awaits — proceed

- [Awaiting — Propose adopt, revise and reject criteria for senior review. Supply request comparisons, representative failures, measurements available from the required test environment and grounded target-hardware assumptions. Refine these with reviewers; unavailable Latitude measurements remain after the first release.]

