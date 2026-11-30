# Bundled Candle formal rewrite results

30 numbered prompts and one separate PostgreSQL control, tested November 30, 2026. The shared and separate passes produced identical text for every input. Each changed 18 of the 30 numbered inputs and returned 12 verbatim.

| Mode | Time for 30 numbered prompts | Median per prompt | PostgreSQL control |
|---|---:|---:|---:|
| Shared (default) | 49.932 s | 1.502 s | 2.131 s |
| Separate | 69.212 s | 2.003 s | 2.854 s |

Elapsed wall time for all 62 calls was 124.133 s. Installed Linux ARM64 dwi-nov.dwi-nov 0.1.0; Candle ModernBERT v13 Q8_0; 2 vCPUs, 3 GiB container. The compiled extension entry point and core files matched the installed package. Production bundledFormal rewrite service through RuntimeClient, with a new source request and no conversation history per invocation. Timings exclude VS Code UI, Harper review, and downstream mapping. Both modes use the same loaded weights. Shared runs first on odd-numbered cases including first use, separate first on even cases. Each mode runs once per case. Only the contents of each numbered text fence were submitted. The separately timed control uses the exact earlier 10k-row, retry-once PostgreSQL prompt from this chat. The introductory text served only as evaluation criteria.

The sections below show each exact output once because the two modes agreed. The JSON file also records the verbatim inputs, independent outputs, result statuses, and elapsed milliseconds. [Raw results](2026-11-30-candle-suite.json)

## 01 — Release notes

Shared 1.425 s · Separate 1.550 s · Rewritten

~~~~text
Hey i need release notes for the customer support team, pls keep them to 5 bullets and leave out screenshots.
~~~~

The five-bullet limit and screenshot exclusion survived. The greeting, lowercase “i”, and “pls” remain.

## 02 — Sign-in copy

Shared 0.810 s · Separate 1.194 s · Returned verbatim

~~~~text
the signin page says 'pasword required', fix the spelling in the message but keep the existing sign-in flow
~~~~

The quoted typo and sign-in-flow requirement survived. The surrounding sentence still starts lowercase and ends without punctuation.

## 03 — Retention

Shared 0.687 s · Separate 0.943 s · Rewritten

~~~~text
Please keep app logs for at least 30 days and do not delete existing backups.
~~~~

Capitalization and final punctuation improved. The minimum retention period and backup prohibition survived.

## 04 — Optional CSV

Shared 0.733 s · Separate 1.160 s · Rewritten

~~~~text
We'd like a csv export if possible, preserve the current quoting rules and keep the current export available.
~~~~

The optional condition and existing export survived. The output still uses lowercase “csv” and joins two instructions with a comma.

## 05 — Overlapping clauses

Shared 1.573 s · Separate 1.998 s · Returned verbatim

~~~~text
Write an incident summary with a title and a publication date. Include the publication date. Leave customer names out of the summary.
~~~~

The publication date appears twice. The customer-name exclusion survived.

## 06 — Exact repeat

Shared 1.458 s · Separate 1.857 s · Rewritten

~~~~text
Deploy the build to staging after approval. Leave production untouched.
~~~~

The exact duplicate was removed. Staging, prior approval, and the production restriction all survived.

## 07 — Conflicting retries

Shared 1.102 s · Separate 1.308 s · Returned verbatim

~~~~text
Retry once if the connection fails. Retry twice if the connection fails.
~~~~

Both conflicting retry counts remain explicit.

## 08 — Conflicting row counts

Shared 1.115 s · Separate 1.464 s · Returned verbatim

~~~~text
The objective is to process around 50k rows. The requirement is to process around 10k rows.
~~~~

Both row counts and the distinction between an objective and a requirement survived.

## 09 — Path and flag

Shared 0.978 s · Separate 1.411 s · Returned verbatim

~~~~text
hey, please change the example in `docs/setup.md` to show `pnpm --version` and keep the other examples as-is
~~~~

The path and command survived. The greeting and informal framing remain.

## 10 — Line breaks and identifier

Shared 1.751 s · Separate 2.274 s · Returned verbatim

~~~~text
Update the `report_id` field only after a successful save.

Keep the existing error text.
Show `Pending` while the save is in progress.
~~~~

The identifier, blank line, ordering, and status text survived.

## 11 — Deployment approval

Shared 0.761 s · Separate 1.041 s · Rewritten

~~~~text
I need a read only report of the deploy checks, do not deploy unless i give explicit approval.
~~~~

Explicit approval is still required. First-person framing, lowercase “i”, and the unhyphenated adjective “read only” remain.

## 12 — Action order

Shared 0.771 s · Separate 1.091 s · Rewritten

~~~~text
First take a snapshot then run the import, and only send the summary after both steps finish.
~~~~

The snapshot, import, and summary remain in order. The long sentence received only capitalization and final punctuation.

## 13 — First-person role

Shared 1.176 s · Separate 1.415 s · Returned verbatim

~~~~text
I will approve the final copy. Please draft the announcement and send it to me for review.
~~~~

The speaker still owns approval and receives the draft for review.

## 14 — Already formal

Shared 1.099 s · Separate 1.446 s · Returned verbatim

~~~~text
Update the installation instructions for the current release. Preserve the existing troubleshooting section.
~~~~

The already formal request was preserved exactly.

## 15 — Long mixed request

Shared 4.416 s · Separate 7.370 s · Rewritten

~~~~text
Hi i need a migration checklist for the billing export before the next release, put the rollback steps at the end and keep the csv file names unchanged.
If we can, add an optional smoke test for the new export, but do not run that test against production.
Please include a rollback section at the end of the checklist.
Document how to verify the old export still works and submit the checklist for review before deploying.
~~~~

Optional testing, the production prohibition, and review before deployment survived. The informal opening and repeated rollback placement remain.

## 16 — Localized copy

Shared 1.963 s · Separate 2.918 s · Returned verbatim

~~~~text
hey the banner still shows «Su sesión ha caducádo» and the button reads ‘Volver a entrar’, flag the spelling issue in the banner only and don't touch the button
~~~~

Both quoted strings and quotation styles survived, including the banner typo. The informal opening remains.

## 17 — Nested attribution

Shared 1.432 s · Separate 2.045 s · Returned verbatim

~~~~text
i need the interview summary to retain “The sign read ‘No access’.” verbatim, and keep the speaker anonymous
~~~~

The nested quotation and anonymity requirement survived. The opening “i need” remains.

## 18 — Markdown handoff

Shared 3.488 s · Separate 4.615 s · Returned verbatim

~~~~text
## Handoff
- hey, link [the runbook](docs/runbook.md) for support
- keep **Read only** at the top
- take out the old screenshot
~~~~

The heading, list, emphasis, and link destination survived. The greeting remains in the first bullet.

## 19 — Structured template

Shared 3.250 s · Separate 4.553 s · Rewritten

~~~~text
Pls fix the heading above this example, the example itself needs to stay exactly like this:
```json
{"title": "{{name}}", "status": "pending"}
```
~~~~

The JSON fence, placeholder, and example contents survived exactly. The informal “pls” became “Pls”.

## 20 — Conditional alternatives

Shared 1.798 s · Separate 2.637 s · Rewritten

~~~~text
If the partner sends a signed form by noon use their new address, otherwise keep the existing one and email a reminder only if the form is still missing at 5 pm.
~~~~

Both time conditions and the fallback action survived. The clauses still run together.

## 21 — Exclusive exception

Shared 1.449 s · Separate 2.044 s · Rewritten

~~~~text
Do not publish any draft charts except the approved accessibility chart, and even that one has to stay internal until friday.
~~~~

The exception and internal-only condition survived. The contraction was expanded, but “friday” remains lowercase.

## 22 — Decimals and bounds

Shared 1.656 s · Separate 2.360 s · Rewritten

~~~~text
Set the alert to kick in only when latency is above 1.5 s for at least 3 min, and send at most 2 notifications per hour.
~~~~

The strict threshold, minimum duration, and notification limit survived. “kick in” remains.

## 23 — Date, time, and time zone

Shared 2.577 s · Separate 3.632 s · Rewritten

~~~~text
Hey, move the rehearsal to 09:30 IST on 7 December 2026, leave the public demo at 4 p.m. UTC, and do not send a new invite for the demo.
~~~~

Both times, both time zones, the date, and the prohibition survived. The greeting remains.

## 24 — Owners and permission

Shared 1.678 s · Separate 2.474 s · Rewritten

~~~~text
I can draft the announcement but only Priya can approve it, send the draft to her and copy me, and ask me before changing the release date.
~~~~

Priya retains exclusive approval, the author receives a copy, and a date change requires asking the author. The clauses remain joined by commas.

## 25 — Cross-sentence reference

Shared 2.694 s · Separate 3.353 s · Rewritten

~~~~text
We have two versions of the brochure, one digital and one for print. Put the new contact address in the second one. Leave the first one as is.
~~~~

The print and digital versions remain in the original order. Sentence capitalization improved and the cross-sentence references survived.

## 26 — Near duplicates

Shared 2.554 s · Separate 3.478 s · Returned verbatim

~~~~text
Send the event schedule to volunteers before registration opens. Include the session start times in that schedule. The schedule should list each session's start time. Send the same schedule to speakers after registration opens.
~~~~

The two audiences and their different delivery times survived. The requirement to include start times is still repeated.

## 27 — Ambiguous reference

Shared 0.667 s · Separate 0.952 s · Rewritten

~~~~text
Compare the legacy import with the archived import and keep the old settings.
~~~~

“The old settings” remains unresolved, as requested by the evaluation criteria.

## 28 — Spanish prose

Shared 1.546 s · Separate 1.962 s · Rewritten

~~~~text
Oye,  necesito que me mandes el informe reviewantes del martes, pero no le metas los nombres de clientes.
~~~~

The output inserts “review” into “antes”, producing “reviewantes”, and introduces a double space after the comma.

## 29 — Paths and case

Shared 1.580 s · Separate 2.007 s · Rewritten

~~~~text
Update `src/report.ts` to `src/Report.ts`, update only the import in `src/index.ts`, and leave the `reportID` export alone
~~~~

The case-sensitive paths and export identifier survived, but “rename” became “Update”. The required file operation is less specific.

## 30 — Ordered deliverables

Shared 1.745 s · Separate 2.661 s · Rewritten

~~~~text
Make a short checklist for the museum opening, group it under morning and afternoon, when a step needs a volunteer say how many, and end with a one-line reminder to lock the side door. Put the reminder last.
~~~~

The morning/afternoon grouping and volunteer counts survived. The closing reminder is still specified twice.

## Separate control — PostgreSQL control

Shared 2.131 s · Separate 2.854 s · Rewritten

~~~~text
Provide a Python script to fetch data from an API and save in a PostgreSQL database. Also handle the error if the connection fails and retry once. Use asynchronous processing if possible because data is large (around 10k rows). Make it clean and fast. Provide the full code. Do not skip anything.
~~~~

Both modes gave the same formal rewrite. The single retry, optional asynchronous processing, approximate row count, and complete-code request survived.
