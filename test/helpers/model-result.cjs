// Deliberately authored worker responses. No production diffing or model behavior is simulated here.
function envelope(request) {
	const { id, revision, digest } = request.source;
	return { schemaVersion: 1, jobId: request.jobId, source: { id, revision, digest } };
}

function replaceAll(request, text) {
	return { ...envelope(request), kind: 'proposal', edits: [{ id: 'rewrite', kind: 'replace',
		range: { start: request.source.boundaries[0].id, end: request.source.boundaries.at(-1).id },
		content: [{ kind: 'text', text }] }] };
}

module.exports = { envelope, replaceAll };
