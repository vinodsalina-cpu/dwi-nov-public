# 02. Which parts of a request carry obligations?

Research group 1. What exactly is the first skill?

**Research phase** Now

**Primary input** Your product judgment

Start with actions, targets, exclusions, conditions, sequencing, permissions, and exact literals. Which distinctions change what someone downstream would do?

## Repository answer

**Coverage** 6/10

The rewrite prompt explicitly asks Qwen to preserve intent, scope, constraints, filenames, identifiers, and literal code. The mapper distinguishes tasks from context, records ordered actions, and collects exact quotes for scope and constraints. Permissions, exclusions, and conditions have no separate required fields. [Qwen transport and prompt](../../src/core/qwen-rewrite.ts#L2) · [Intent mapper](../../src/core/prompt-mapping.ts#L9) · [Intent mapper](../../src/core/prompt-mapping.ts#L21)

## Extracted evidence from supplied papers — 22 November 2026

*Locators use PDF page numbers. DWI implications below are proposals; repository coverage is unchanged.*

**Reported evidence — textual requirements.** *Automatic Information Extraction from Text-Based Requirements* separates actors, subjects, objects, process words, priority words, properties, property values and comparison operators. This provides a vocabulary for distinguishing “what acts,” “what is affected,” and quantitative restrictions. Its shall/should/will interpretation comes from requirements templates; the study's extraction relies on POS/dependency rules and domain word lists. It does not establish that these categories cover informal developer instructions or that modal words always encode the same authority. [Fritz et al. (2021), §§II.B, IV–VI, PDF pp. 2–5](</Users/vi/Downloads/134-IJKE-C0002.pdf#page=2>)

**DWI inference.** Add quantities and their comparison operators to the obligation annotation candidates. Preserve the link between each restriction and its action/target; a list of extracted words alone is insufficient. Keep DWI's permission, exclusion and approval distinctions explicit rather than importing the template vocabulary as universal semantics.

## Evidence and next steps

**Next work.** Draft the obligation frame with actions, targets, polarity, permissions, conditions and scope; annotate examples while implementing it.

### Evidence awaits — proceed

- [Awaiting — Check this role vocabulary against real DWI requests, particularly “may,” “must not,” limits, exceptions and user approval; establish which categories and links are actually needed.]

### Conclusions from grounded deduction

*Design decisions — 22 November 2026. Implementation and measurements remain follow-up work; repository coverage and the question's research phase are unchanged.*

<a id="q02-d1"></a>

#### Q02-D1 — Represent obligations as source-bound spans and typed relations

**Decision.** Use a revision-bound obligation frame: actions and targets; required, prohibited or permitted modality; conditions and exceptions; ordering/scope; quantities/comparators; protected literal occurrences. Keep each role's source spans and connect them with typed edges. Store unknown references explicitly. Allow overlapping roles and multi-span evidence rather than forcing the whole request into one sentence label.

**Grounding.** The current frame stores quoted actions, scope and constraints but lacks explicit permission and condition links. Adding those fields follows directly from the preservation contract and the requirement-role distinctions discussed above. [Current intent frame and quote checks](../../src/core/prompt-mapping.ts#L9) · [Current rewrite contract](../../src/core/qwen-rewrite.ts#L2)

[Follow-up — Annotate the frame on representative examples and refine the role inventory; measure linked-obligation recovery rather than only token accuracy.]
