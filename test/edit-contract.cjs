const assert = require('node:assert/strict');
const { test } = require('node:test');
const {
	createSourceSnapshot, createEditRequest, sourceRange, sourceRef, applyEditResult, validateObligationFrame,
} = require('../out/core/edit-contract');
const { editContractExamples } = require('../out/test/fixtures/edit-contract-examples');

const source = (text, extra = {}) => createSourceSnapshot({ id: 'draft', revision: 1, text, ...extra });
const at = (snapshot, offset) => {
	const boundary = snapshot.boundaries.find(item => item.offset === offset);
	assert.ok(boundary, `Missing boundary at ${offset}`);
	return boundary.id;
};
const replacement = (snapshot, start, end, text, id = 'replace') => ({
	id, kind: 'replace', range: sourceRange(snapshot, start, end), content: [{ kind: 'text', text }],
});
const insertion = (snapshot, offset, text, id = 'insert') => ({
	id, kind: 'insert', at: at(snapshot, offset), content: [{ kind: 'text', text }],
});
const envelope = request => ({ schemaVersion: 1, jobId: request.jobId, source: sourceRef(request.source) });
const proposal = (request, edits, extra = {}) => ({ ...envelope(request), kind: 'proposal', edits, ...extra });
const accepted = (request, input) => {
	const result = applyEditResult(request, input);
	assert.equal(result.ok, true, JSON.stringify(result));
	return result.value;
};
const rejected = (request, input, code) => {
	const result = applyEditResult(request, input);
	assert.equal(result.ok, false, 'Expected the complete result to be rejected');
	assert.equal(result.error.code, code);
	return result.error;
};

for (const example of editContractExamples) test(`worked example: ${example.id}`, () => {
	// Roundtrip the result through the same JSON boundary a future worker uses.
	const result = accepted(example.request, JSON.parse(JSON.stringify(example.result)));
	assert.equal(result.kind, example.result.kind);
	assert.equal(result.text, example.expectedText);
	if ('changes' in result) {
		// Independent application from right to left, using the existing TextChange contract.
		let replay = example.request.source.text;
		for (const change of [...result.changes].reverse()) {
			replay = replay.slice(0, change.rangeOffset) + change.text + replay.slice(change.rangeOffset + change.rangeLength);
		}
		assert.equal(replay, result.text);
		let cursor = 0;
		for (const segment of result.provenance) {
			assert.equal(segment.output.start, cursor);
			if (segment.source) assert.equal(result.text.slice(segment.output.start, segment.output.end),
				example.request.source.text.slice(segment.source.start, segment.source.end));
			cursor = segment.output.end;
		}
		assert.equal(cursor, result.text.length);
	}
	if (result.obligations) assert.equal(validateObligationFrame(example.request.source, result.obligations).ok, true);
	assert.ok(Object.isFrozen(result));
});

test('snapshot identity binds text, boundaries and protection policy and stays immutable', () => {
	const original = source('abc');
	assert.equal(original.digest, source('abc').digest);
	assert.notEqual(original.digest, source('abc', { allowedOffsets: [0, 3] }).digest);
	assert.notEqual(original.digest, source('abc', { protectedLiterals: [{ id: 'name', kind: 'identifier', start: 0, end: 3 }] }).digest);
	assert.notEqual(original.digest, source('abd').digest);
	assert.notEqual(source('\ud800').digest, source('\ufffd').digest);
	assert.ok(Object.isFrozen(original));
	assert.ok(Object.isFrozen(original.boundaries));
	assert.ok(Object.isFrozen(original.boundaries[0]));
	assert.throws(() => original.boundaries.push({ id: 'injected', offset: 1 }));
});

test('only host-selected whole grapheme boundaries can be addressed', () => {
	const value = '😀e\u0301\r\nx';
	const snapshot = source(value);
	assert.deepEqual(snapshot.boundaries.map(item => item.offset), [0, 2, 4, 6, 7]);
	for (const invalid of [1, 3, 5, -1, NaN, 8]) {
		assert.throws(() => sourceRange(snapshot, 0, invalid));
		assert.throws(() => source(value, { allowedOffsets: [0, invalid, value.length] }));
	}
	assert.throws(() => source(value, { allowedOffsets: [0, 0, 7] }));
	const restricted = source('abc', { allowedOffsets: [0, 3] });
	assert.throws(() => sourceRange(restricted, 0, 1));
	const request = createEditRequest(restricted, 'restricted');
	rejected(request, proposal(request, [{ id: 'x', kind: 'insert', at: 'b2', content: [{ kind: 'text', text: 'x' }] }]), 'invalid-boundary');
});

test('sorts disjoint original-coordinate operations and preserves untouched CRLF/indentation', () => {
	const snapshot = source('  alpha beta\r\ngamma  '), request = createEditRequest(snapshot, 'mixed');
	const edits = [
		insertion(snapshot, snapshot.text.length, '!', 'end'),
		replacement(snapshot, 2, 7, 'A'),
		{ id: 'delete', kind: 'delete', range: sourceRange(snapshot, 8, 12) },
		insertion(snapshot, 0, '>', 'start'),
	];
	const original = JSON.stringify(edits);
	const result = accepted(request, proposal(request, edits));
	assert.equal(result.text, '>  A \r\ngamma  !');
	assert.equal(JSON.stringify(edits), original);
	assert.equal(snapshot.text, '  alpha beta\r\ngamma  ');
	assert.deepEqual(result.changes.map(edit => edit.rangeOffset), [0, 2, 8, snapshot.text.length]);
});

test('supports adjacent replacements and insertion at the end of a replaced range', () => {
	const snapshot = source('abcd'), request = createEditRequest(snapshot, 'adjacent');
	assert.equal(accepted(request, proposal(request, [replacement(snapshot, 0, 2, 'A', 'a'),
		replacement(snapshot, 2, 4, 'B', 'b')])).text, 'AB');
	assert.equal(accepted(request, proposal(request, [insertion(snapshot, 2, '!'),
		replacement(snapshot, 0, 2, 'A')])).text, 'A!cd');
});

test('rejects overlapping and ambiguous same-boundary plans atomically', () => {
	const snapshot = source('abcdef'), request = createEditRequest(snapshot, 'conflicts');
	for (const edits of [
		[replacement(snapshot, 0, 3, 'A'), replacement(snapshot, 2, 5, 'B', 'other')],
		[insertion(snapshot, 2, 'A'), insertion(snapshot, 2, 'B', 'other')],
		[insertion(snapshot, 0, 'A'), replacement(snapshot, 0, 2, 'B')],
		[replacement(snapshot, 0, 4, 'A'), insertion(snapshot, 2, 'B')],
	]) rejected(request, proposal(request, edits), 'conflicting-edits');
	assert.equal(snapshot.text, 'abcdef');
});

test('rejects stale job, source, revision and changed boundary-policy identities', () => {
	const snapshot = source('abc'), request = createEditRequest(snapshot, 'active');
	const result = proposal(request, [replacement(snapshot, 0, 1, 'A')]);
	rejected(createEditRequest(snapshot, 'new-job'), result, 'stale-job');
	for (const other of [source('abd'), source('abc', { id: 'other' }), source('abc', { revision: 2 }),
		source('abc', { allowedOffsets: [0, 3] })]) {
		rejected(createEditRequest(other, request.jobId), result, 'stale-source');
	}
	rejected({ ...request }, result, 'invalid-shape');
	assert.throws(() => createEditRequest(JSON.parse(JSON.stringify(snapshot)), 'forged-source'));
});

test('protected occurrences require complete, exactly-once copy provenance', () => {
	const snapshot = source('Use foo.ts then foo.ts.', { protectedLiterals: [
		{ id: 'first', kind: 'path', start: 4, end: 10 }, { id: 'second', kind: 'path', start: 16, end: 22 },
	] }), request = createEditRequest(snapshot, 'literals');
	const replaceFirst = content => ({ id: 'x', kind: 'replace', range: sourceRange(snapshot, 4, 10), content });
	for (const edits of [
		[replacement(snapshot, 4, 10, 'bar.ts')],
		[replacement(snapshot, 4, 10, 'foo.ts')], // Same bytes are not an occurrence-specific source copy.
		[{ id: 'remove', kind: 'delete', range: sourceRange(snapshot, 4, 10) }],
		[insertion(snapshot, 7, 'x')],
		[replaceFirst([{ kind: 'copy', range: sourceRange(snapshot, 16, 22) }])],
		[insertion(snapshot, 0, 'again'), { id: 'duplicate', kind: 'insert', at: at(snapshot, snapshot.text.length),
			content: [{ kind: 'copy', range: sourceRange(snapshot, 4, 10) }] }],
	]) rejected(request, proposal(request, edits), 'protected-literal');
	const result = accepted(request, proposal(request, [{ id: 'x', kind: 'replace', range: sourceRange(snapshot, 0, 10),
		content: [{ kind: 'text', text: 'Inspect ' }, { kind: 'copy', range: sourceRange(snapshot, 4, 10) }] }]));
	assert.equal(result.text, 'Inspect foo.ts then foo.ts.');
});

test('KEEP, clarification, unsupported and failure remain distinct outcomes', () => {
	const snapshot = source('Change it.'), request = createEditRequest(snapshot, 'outcomes');
	const keep = accepted(request, { ...envelope(request), kind: 'unchanged' });
	assert.equal(keep.text, snapshot.text); assert.deepEqual(keep.changes, []);
	for (const extra of [
		{ kind: 'needs-context', questions: [{ id: 'target', question: 'Which target?', evidence: [sourceRange(snapshot, 7, 9)] }] },
		{ kind: 'unsupported', reason: 'length', message: 'Source is too long.' },
		{ kind: 'unsupported', reason: 'coverage', message: 'This edit needs reordering.' },
		{ kind: 'failed', message: 'Worker exited.' },
	]) {
		const result = accepted(request, { ...envelope(request), ...extra });
		assert.equal(result.kind, extra.kind);
		assert.equal('text' in result, false); assert.equal('changes' in result, false);
	}
	rejected(request, proposal(request, []), 'invalid-shape');
	rejected(request, proposal(request, [replacement(snapshot, 0, 6, 'Change')]), 'no-change');
	rejected(request, { ...envelope(request), kind: 'needs-context', questions: [] }, 'invalid-shape');
	const empty = createEditRequest(source(''), 'empty');
	assert.deepEqual(accepted(empty, { ...envelope(empty), kind: 'unchanged' }).provenance, []);
});

test('unknown or malformed worker fields cannot grant approval or substitute source', () => {
	const snapshot = source('abc'), request = createEditRequest(snapshot, 'invalid');
	const edit = replacement(snapshot, 0, 1, 'A'), valid = proposal(request, [edit]);
	for (const input of [null, [], { ...valid, schemaVersion: 2 }, { ...valid, approved: true },
		{ ...valid, text: 'alternate output' }, { ...valid, edits: Array(1) },
		{ ...valid, edits: [edit, edit] }, { ...valid, edits: [{ ...edit, content: [] }] },
		{ ...valid, edits: [{ ...edit, content: [{ kind: 'text', text: '' }] }] },
		{ ...valid, edits: [{ ...edit, content: [{ kind: 'text', text: 'A', range: edit.range }] }] },
		{ ...valid, edits: [{ ...edit, kind: 'move' }] }, { ...valid, kind: 'unchanged' },
	]) rejected(request, input, 'invalid-shape');
	for (const range of [{ start: 0, end: 1 }, { start: 'unknown', end: 'b1' }, { start: 'b2', end: 'b1' }]) {
		rejected(request, proposal(request, [{ ...edit, range }]), 'invalid-boundary');
	}
});

test('obligation evidence permits overlap and discontinuity but rejects stale or dangling references', () => {
	const snapshot = source('Do not modify parser.ts until approved.');
	const value = {
		source: sourceRef(snapshot), nodes: [
			{ id: 'action', role: 'action', modality: 'prohibited', evidence: [sourceRange(snapshot, 0, 13)] },
			{ id: 'scope', role: 'scope', evidence: [sourceRange(snapshot, 0, 6), sourceRange(snapshot, 24, 38)] },
		], relations: [{ id: 'scope-edge', kind: 'scope', from: 'action', to: 'scope' }], unresolved: [],
	};
	assert.equal(validateObligationFrame(snapshot, value).ok, true);
	for (const invalid of [
		{ ...value, source: { ...value.source, revision: 5 } },
		{ ...value, nodes: [value.nodes[0], value.nodes[0]] },
		{ ...value, nodes: [{ ...value.nodes[0], evidence: [] }] },
		{ ...value, nodes: [{ ...value.nodes[0], modality: 'maybe' }] },
		{ ...value, relations: [{ ...value.relations[0], to: 'missing' }] },
		{ ...value, nodes: [value.nodes[0], { ...value.nodes[1], modality: 'permitted' }] },
	]) assert.equal(validateObligationFrame(snapshot, invalid).ok, false);
	const request = createEditRequest(snapshot, 'frame');
	rejected(request, { ...envelope(request), kind: 'unchanged', obligations: { ...value, relations: [{ ...value.relations[0], to: 'missing' }] } }, 'invalid-frame');
});

test('applying an edit produces ordinary changes and does not bypass the existing review gate', () => {
	const { RequestReview } = require('../out/core/request-review');
	const draft = new RequestReview('Please inspect the parser carefully.');
	const snapshot = source(draft.text), request = createEditRequest(snapshot, 'review-gate');
	const start = snapshot.text.indexOf('parser');
	const applied = accepted(request, proposal(request, [replacement(snapshot, start, start + 6, 'qxzv zqjx')]));
	draft.edit(applied.text, applied.changes);
	draft.submit();
	assert.equal(draft.state, 'review');
	assert.ok(draft.flags.length > 0);
	assert.equal(draft.advance(), undefined);
	assert.deepEqual(draft.approvals, []);
});
