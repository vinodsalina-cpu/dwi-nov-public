import assert from "node:assert/strict";
import test from "node:test";
import {
  advisoryNoiseAnalysisSchema,
  templateDefinitions,
  templateScopes,
  templateSelectionSchema,
  validateAdvisoryNoiseAnalysis,
  ZodRecommendationValidator,
  type ProjectRecommendation,
  type SemanticRecommendationAssistant
} from "@dwi/application";

const base: ProjectRecommendation = {
  template: { family: "bug-fix", scope: "Focused" },
  alternatives: [{
    id: "guarded-fix", title: "Fix with regression guard", description: "Correct the defect and retain a regression test.",
    template: { family: "bug-fix", scope: "Focused" }, developerConstraintFit: "complies", violatedConstraints: [],
    evidence: [{ sourceId: "source-1", excerpt: "Observed behavior", supports: "Reproduces the reported defect" }],
    conflicts: [], missingInformation: []
  }],
  developerConstraints: ["Preserve the public API"], conflicts: [], missingInformation: [],
  outcome: { kind: "recommend", alternativeId: "guarded-fix" }, rationale: "The evidence supports this bounded change.",
  authority: "recommendation-only"
};

test("all ten template families expose all three bounded scopes", () => {
  assert.equal(templateDefinitions.length, 10);
  assert.equal(new Set(templateDefinitions.map(item => item.id)).size, 10);
  for (const family of templateDefinitions) for (const scope of templateScopes) {
    assert.equal(templateSelectionSchema.parse({ family: family.id, scope }).family, family.id);
  }
});

test("structural recommendation validation accepts varied alternatives but rejects invalid output and constraint breaches", () => {
  const validator = new ZodRecommendationValidator();
  const varied = structuredClone(base);
  varied.alternatives.push({
    id: "architectural-option", title: "Broader design option", description: "A distinct alternative profile.",
    template: { family: "architecture", scope: "Connected" }, developerConstraintFit: "complies", violatedConstraints: [],
    evidence: [], conflicts: ["Needs a migration decision"], missingInformation: ["Migration horizon"]
  });
  assert.equal(validator.validate(varied).success, true);

  const wrongSelectedProfile = structuredClone(base);
  wrongSelectedProfile.alternatives[0]!.template = { family: "architecture", scope: "Connected" };
  assert.equal(validator.validate(wrongSelectedProfile).success, false);

  const malformed = { ...base, alternatives: [] };
  assert.equal(validator.validate(malformed).success, false);

  const violatesConstraint = structuredClone(base);
  violatesConstraint.alternatives[0]!.developerConstraintFit = "violates";
  violatesConstraint.alternatives[0]!.violatedConstraints = ["Preserve the public API"];
  assert.equal(validator.validate(violatesConstraint).success, false);
});

test("noise analysis is advisory, bounded to source text, and never assesses request validity", () => {
  const empty = advisoryNoiseAnalysisSchema.parse({ advisory: true, spans: [], requestValidity: "not-assessed" });
  assert.deepEqual(empty.spans, []);
  assert.throws(() => advisoryNoiseAnalysisSchema.parse({ advisory: true, spans: [], requestValidity: "valid" }));
  assert.throws(() => validateAdvisoryNoiseAnalysis({ advisory: true, requestValidity: "not-assessed", spans: [{ start: 1, end: 9, reason: "boilerplate", explanation: "Possible boilerplate" }] }, "short"));
  assert.equal(validateAdvisoryNoiseAnalysis({ advisory: true, requestValidity: "not-assessed", spans: [{ start: 0, end: 5, reason: "uncertain", explanation: "Review this phrase" }] }, "short").spans.length, 1);
});

test("structural validation does not invoke optional semantic assistance", () => {
  let calls = 0;
  const semantic: SemanticRecommendationAssistant = { async assess() { calls++; return { concerns: [] }; } };
  assert.equal(new ZodRecommendationValidator().validate(base).success, true);
  assert.equal(typeof semantic.assess, "function");
  assert.equal(calls, 0);
});
