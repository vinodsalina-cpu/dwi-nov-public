(() => {
	const vscode = acquireVsCodeApi();
	const byId = id => document.getElementById(id);
	const workspace = document.querySelector('.workbench');
	const editor = byId('request');
	const page = byId('document');
	const replacement = byId('replacement');
	const approvals = byId('approvals');
	const review = byId('review');
	const warning = byId('warning');
	const rewriteText = byId('rewrite-text');
	const harperFindings = byId('harper-findings');
	let displayedProposal;
	let mode = 'draft';
	let snapshot;
	let pending;
	let reviewQueued = false;
	let selectedIndex = 0;

	function showFlagNote(open) {
		byId('flag-note').hidden = !open;
		warning.setAttribute('aria-expanded', String(open));
	}

	function send(type, payload = {}) {
		if (pending) return;
		pending = { type, draft: editor.value };
		updateControls();
		vscode.postMessage({ type, revision: snapshot?.revision, ...payload });
	}

	function checking() {
		return pending?.type === 'harper' || pending?.type === 'rewrite';
	}

	function updateControls() {
		const blocked = Boolean(pending);
		review.disabled = !editor.value.trim() || reviewQueued || (blocked && pending.type !== 'edit');
		byId('edit').disabled = blocked && !checking();
		byId('handoff').disabled = blocked;
		byId('rewrite').disabled = blocked || Boolean(snapshot?.rewrite);
		byId('release').inert = blocked;
		byId('rewrite-review').inert = blocked;
		const notice = pending?.type === 'harper' ? 'Checking with Harper…'
			: pending?.type === 'rewrite' ? 'Rewriting with local Qwen…'
			: snapshot?.notice ?? (mode !== 'ready' ? ''
				: snapshot.rewrite?.confirmed !== undefined ? 'Wording confirmed.'
				: snapshot.rewrite ? 'Review and confirm the proposed wording.'
				: snapshot.harper ? (snapshot.harper.findings.length ? 'Harper suggestions are ready.' : 'Harper found no issues.')
				: '');
		byId('notice').textContent = notice;
		byId('inspector').inert = blocked;
		approvals.inert = blocked;
		page.inert = blocked;
		const flags = snapshot?.flags ?? [];
		byId('previous').disabled = selectedIndex === 0;
		byId('next').disabled = selectedIndex >= flags.length - 1;
		byId('replace').disabled = blocked || replacement.value === flags[selectedIndex]?.text;
	}

	function selectFlag(index, focusInput = false) {
		const word = snapshot.flags[index];
		if (!word) return;
		selectedIndex = index;
		const buttons = page.querySelectorAll('.flag');
		for (const [i, button] of buttons.entries()) {
			button.setAttribute('aria-pressed', String(i === index));
		}
		byId('selected-word').textContent = word.text;
		byId('flag-position').textContent = (index + 1) + ' / ' + snapshot.flags.length;
		byId('position').hidden = snapshot.flags.length < 2;
		replacement.value = word.text;
		updateControls();
		const button = buttons[index];
		const top = button.getBoundingClientRect().top - page.getBoundingClientRect().top;
		if (top < 0 || top + button.offsetHeight > page.clientHeight) {
			page.scrollTop += top - (page.clientHeight - button.offsetHeight) / 2;
		}
		if (focusInput) {
			replacement.focus();
			replacement.select();
		}
	}

	function showFindings() {
		const fragment = document.createDocumentFragment();
		let offset = 0;
		for (const [index, word] of snapshot.flags.entries()) {
			const button = document.createElement('button');
			button.className = 'flag';
			button.type = 'button';
			button.textContent = word.text;
			button.setAttribute('aria-label', word.text + ', flag ' + (index + 1));
			button.addEventListener('click', () => selectFlag(index, true));
			fragment.append(snapshot.text.slice(offset, word.start), button);
			offset = word.end;
		}
		fragment.append(snapshot.text.slice(offset));
		page.replaceChildren(fragment);
	}

	function showApprovals() {
		const list = byId('approved');
		approvals.hidden = !snapshot.approvals.length;
		byId('approval-count').textContent = String(snapshot.approvals.length);
		const fragment = document.createDocumentFragment();
		for (const approval of snapshot.approvals) {
			const item = document.createElement('li');
			const copy = document.createElement('span');
			copy.className = 'approval-copy';
			const word = document.createElement('b');
			word.textContent = approval.word.text;
			const scope = document.createElement('small');
			scope.textContent = approval.scope === 'term' ? 'All matches' : 'Character ' + (approval.word.start + 1);
			copy.append(word, scope);
			const undo = document.createElement('button');
			undo.className = 'quiet';
			undo.type = 'button';
			undo.textContent = 'Undo';
			undo.setAttribute('aria-label', 'Undo approval for ' + word.textContent + ', ' + scope.textContent);
			undo.addEventListener('click', () => send('revoke', { id: approval.id }));
			item.append(copy, undo);
			fragment.append(item);
		}
		list.replaceChildren(fragment);
	}

	function renderResults() {
		const ready = mode === 'ready';
		const harper = ready ? snapshot.harper : undefined;
		const rewrite = ready ? snapshot.rewrite : undefined;
		byId('release').hidden = !harper?.findings.length;
		byId('rewrite-review').hidden = !rewrite;
		harperFindings.replaceChildren();
		if (harper) {
			const { text, findings } = harper;
			for (const [findingIndex, finding] of findings.entries()) {
				const item = document.createElement('li');
				const excerpt = text.slice(finding.start, finding.end);
				item.textContent = excerpt ? `“${excerpt}” · ${finding.message}` : finding.message;
				if (finding.suggestions.length) {
					const alternatives = document.createElement('ul');
					for (const [suggestionIndex, { start, end, replacement }] of finding.suggestions.entries()) {
						const suggestion = document.createElement('li');
						const apply = document.createElement('button');
						apply.className = 'secondary';
						apply.textContent = !replacement ? `Remove “${text.slice(start, end)}”`
							: start === end ? `Insert “${replacement}”` : `Replace with “${replacement}”`;
						apply.addEventListener('click', () => send('apply-harper', {
							finding: findingIndex, suggestion: suggestionIndex,
						}));
						suggestion.append(apply);
						alternatives.append(suggestion);
					}
					item.append(alternatives);
				}
				harperFindings.append(item);
			}
		}
		if (rewrite) {
			const confirmed = rewrite.confirmed !== undefined;
			if (confirmed || rewrite.id !== displayedProposal) rewriteText.value = rewrite.confirmed ?? rewrite.proposed;
			displayedProposal = rewrite.id;
			rewriteText.readOnly = confirmed;
			byId('confirm-rewrite').querySelector('[type="submit"]').hidden = confirmed;
			byId('keep-draft').hidden = confirmed;
		} else if (!snapshot.rewrite) {
			displayedProposal = undefined;
			rewriteText.value = '';
		}
	}

	function render() {
		const draft = mode === 'draft';
		const reviewing = mode === 'review';
		workspace.dataset.mode = mode;
		byId('title').textContent = { draft: 'Input', review: 'Review request', ready: 'Reviewed request' }[mode];
		editor.hidden = !draft;
		editor.disabled = false;
		page.hidden = draft;
		byId('edit').hidden = draft;
		byId('footer').hidden = reviewing;
		review.hidden = !draft;
		byId('handoff').hidden = mode !== 'ready';
		byId('rewrite').hidden = mode !== 'ready' || Boolean(snapshot.rewrite);
		byId('ready-label').hidden = mode !== 'ready';
		byId('review-summary').hidden = !reviewing;
		showFlagNote(false);
		byId('inspector').hidden = !reviewing;
		if (reviewing) {
			const count = snapshot.flags.length;
			byId('flag-count').textContent = count + (count === 1 ? ' flagged word' : ' flagged words');
			showFindings();
			selectFlag(Math.min(selectedIndex, count - 1));
		} else if (!draft) {
			page.textContent = snapshot.text;
			page.scrollTop = 0;
		}
		showApprovals();
		renderResults();
		updateControls();
	}

	window.addEventListener('message', ({ data }) => {
		const action = pending;
		const previousStart = snapshot?.flags[selectedIndex]?.start;
		pending = undefined;
		snapshot = data;
		// Finish sending any later keystrokes before reviewing this revision.
		const typedAhead = mode === 'draft' && action && editor.value !== action.draft;
		if (typedAhead && editor.value !== snapshot.text) {
			send('edit', { text: editor.value });
			return;
		}
		if (editor.value !== snapshot.text) editor.value = snapshot.text;
		if (reviewQueued) {
			reviewQueued = false;
			if (editor.value.trim()) {
				send('review');
				return;
			}
		}
		const editingDuringCheck = mode === 'draft' && (action?.type === 'harper' || action?.type === 'rewrite');
		if (!typedAhead && !editingDuringCheck && action?.type !== 'edit') {
			mode = data.state === 'editor' ? 'draft' : data.state;
			if (action?.type === 'review' || action?.type === 'sync') selectedIndex = 0;
			else if (previousStart !== undefined && mode === 'review') {
				const next = data.flags.findIndex(word => word.start >= previousStart);
				selectedIndex = next < 0 ? data.flags.length - 1 : next;
			}
		}
		render();
		if (['review', 'correct', 'keep', 'revoke', 'harper', 'apply-harper', 'rewrite', 'confirm-rewrite', 'keep-draft'].includes(action?.type)) {
			if (mode === 'review') {
				replacement.focus();
				replacement.select();
			} else if (mode === 'ready') {
				if (data.rewrite && ['rewrite', 'confirm-rewrite', 'keep-draft'].includes(action.type)) rewriteText.focus();
				else if (action.type === 'harper') (harperFindings.querySelector('button') ?? byId('handoff')).focus();
				else byId('handoff').focus();
			}
		}
	});

	editor.addEventListener('input', () => {
		reviewQueued = false;
		if (checking()) pending = undefined;
		if (pending) updateControls();
		else send('edit', { text: editor.value });
	});

	function submitReview() {
		if (review.disabled) return;
		if (pending) {
			reviewQueued = true;
			updateControls();
		} else {
			send('review');
		}
	}

	review.addEventListener('click', submitReview);
	editor.addEventListener('keydown', event => {
		if ((event.metaKey || event.ctrlKey) && event.key === 'Enter' && !event.isComposing) {
			event.preventDefault();
			submitReview();
		}
	});
	review.title = /Mac/.test(navigator.platform) ? 'Review (⌘ Enter)' : 'Review (Ctrl+Enter)';
	byId('edit').addEventListener('click', () => {
		mode = 'draft';
		render();
		editor.focus();
	});
	byId('handoff').addEventListener('click', () => send('harper'));
	byId('rewrite').addEventListener('click', () => send('rewrite'));
	byId('confirm-rewrite').addEventListener('submit', event => {
		event.preventDefault();
		if (snapshot.rewrite) send('confirm-rewrite', { proposalId: snapshot.rewrite.id, wording: rewriteText.value });
	});
	byId('keep-draft').addEventListener('click', () => {
		if (snapshot.rewrite) send('keep-draft', { proposalId: snapshot.rewrite.id });
	});
	const summary = byId('review-summary');
	summary.addEventListener('mouseenter', () => showFlagNote(true));
	summary.addEventListener('mouseleave', () => showFlagNote(false));
	warning.addEventListener('click', () => showFlagNote(true));
	warning.addEventListener('blur', () => showFlagNote(false));
	warning.addEventListener('keydown', event => {
		if (event.key === 'Escape') showFlagNote(false);
	});
	byId('previous').addEventListener('click', () => selectFlag(selectedIndex - 1));
	byId('next').addEventListener('click', () => selectFlag(selectedIndex + 1));
	replacement.addEventListener('input', updateControls);
	byId('correction').addEventListener('submit', event => {
		event.preventDefault();
		if (!byId('replace').disabled) send('correct', { start: snapshot.flags[selectedIndex].start, text: replacement.value });
	});
	byId('keep-once').addEventListener('click', () => send('keep', { start: snapshot.flags[selectedIndex].start, scope: 'occurrence' }));
	byId('keep-term').addEventListener('click', () => send('keep', { start: snapshot.flags[selectedIndex].start, scope: 'term' }));
	send('sync');
})();
