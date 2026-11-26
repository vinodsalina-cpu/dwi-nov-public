const assert = require('node:assert/strict');
const {taskLabels} = require('../out/core/prompt-mapping');
const {ReviewWorkflow} = require('../out/core/review-workflow');

// Exercise each reachable combination using the sidebar's real controls and host dispatch.
module.exports = function verifyDraftTags(panel) {
	const body = panel.el('request'), query = panel.el('tag-query');
	const levels = ['low', 'medium', 'high'];
	const key = (id, key) => {
		const event = new body.ownerDocument.defaultView.Event('keydown', {bubbles:true, cancelable:true});
		event.key = key;
		panel.el(id).dispatchEvent(event);
		return event.defaultPrevented;
	};
	const open = () => { assert.ok(key('request', '/')); assert.equal(panel.el('tag-picker').hidden, false); };
	const search = value => { query.value = value; panel.fire('tag-query', 'input'); };
	const pick = value => { open(); search(value); key('tag-query', 'Enter'); panel.flush(); };
	const cancel = (value, end) => { open(); search(value); key('tag-query', end); panel.flush(); };
	const check = (task, criticality) => {
		assert.equal(panel.el('tag-task').textContent, task ? '/' + task : '');
		assert.equal(panel.el('tag-criticality').textContent, criticality ? '/' + criticality : '');
		assert.equal(panel.snapshot.tags?.task, task);
		assert.equal(panel.snapshot.tags?.criticality, criticality);
		assert.equal(body.value, '');
		assert.equal(panel.snapshot.text, '');
		assert.equal(panel.el('tag-picker').hidden, true);
	};
	body.selectionStart = body.selectionEnd = 1;
	assert.equal(key('request','/'), false);
	body.selectionStart = 0;
	assert.equal(key('request','/'), false); // a selected range is ordinary editing
	body.selectionEnd = 0;
	check();
	open();
	assert.deepEqual([...panel.el('tag-options').children].map(node => node.textContent), [...taskLabels]);
	search('re'); key('tag-query', 'Escape'); check();
	// A prefix search never goes through the textarea input handler, even while its edit is in flight.
	const stepIds = panel.snapshot.stepIds;
	panel.type('body');
	body.selectionStart = body.selectionEnd = 0;
	const slash = new body.ownerDocument.defaultView.Event('beforeinput', {bubbles:true, cancelable:true});
	Object.assign(slash, {inputType:'insertText', data:'/'});
	body.dispatchEvent(slash);
	assert.ok(slash.defaultPrevented);
	search('fix'); key('tag-query', 'Enter');
	open(); search('high'); key('tag-query', 'Enter');
	open(); search('arch'); key('tag-query', 'Escape');
	assert.deepEqual(panel.outgoing.map(event => [event.type, event.text]), [['edit', 'body']]);
	assert.equal(body.value, 'body');
	panel.flush();
	assert.deepEqual(panel.snapshot.tags, {task:'FIX',criticality:'high'});
	assert.equal(panel.snapshot.text, 'body');
	assert.deepEqual(panel.snapshot.stepIds, stepIds);
	const revision = panel.snapshot.revision;
	open(); search('tes'); key('tag-query', 'Escape');
	assert.deepEqual(panel.outgoing, []);
	assert.equal(panel.snapshot.revision, revision);
	key('request','Backspace'); panel.flush();
	key('request','Backspace'); panel.flush();
	panel.type(''); panel.flush();
	for (const task of taskLabels) {
		pick(task.toLowerCase()); check(task);
		for (const criticality of levels) {
			pick(criticality); check(task, criticality);
			cancel('ex', 'Escape'); check(task, criticality);
			cancel('never-a-task', 'Enter'); check(task, criticality);
			open(); search('me'); panel.fire('tag-query','blur'); check(task,criticality);
			const replacement = task === 'FIX' ? 'TEST' : 'FIX';
			pick(replacement); check(replacement, criticality);
			let between = false;
			panel.el('tag-task').focus = () => { between = true; };
			key('request', 'ArrowLeft'); assert.ok(between);
			key('tag-task', 'Backspace'); panel.flush(); check(undefined, criticality);
			cancel('high', 'Enter'); check(undefined, criticality); // no new criticality until task is restored
			pick(task); check(task, criticality);
		}
		key('request','Backspace'); panel.flush(); check(task);
		key('request','Backspace'); panel.flush(); check();
	}
	open(); search('re'); key('tag-query','ArrowDown'); key('tag-query','Enter'); panel.flush();
	check('REUSE');
	open(); search('medium'); panel.el('tag-options').firstElementChild.click(); panel.flush(); check('REUSE','medium');
	body.scrollTop = 54;
	panel.fire('request', 'scroll');
	assert.equal(panel.el('draft-tags').style.getPropertyValue('--tag-scroll'), '54px');
	open();
	assert.equal(body.scrollTop, 0);
	assert.equal(panel.el('draft-tags').style.getPropertyValue('--tag-scroll'), '0px');
	key('tag-query','Escape');
	const workflow = new ReviewWorkflow();
	const send = (tags) => workflow.dispatch({type:'set-draft-tags', version:workflow.snapshot.version, revision:workflow.snapshot.revision, tags, previous:workflow.snapshot.tags ?? {}, stepId:workflow.snapshot.stepIds[0]});
	assert.equal(send({criticality:'low'}).status, 'blocked');
	assert.equal(send({task:'unknown'}).status, 'invalid');
	assert.equal(send({task:'TEST', criticality:'high'}).status, 'accepted');
	assert.equal(send({criticality:'high'}).status, 'accepted');
	assert.equal(send({criticality:'high',task:'TEST'}).status, 'accepted');
	const current = workflow.snapshot;
	const delayed = {type:'set-draft-tags', stepId:current.stepIds[0], previous:current.tags,
		version:current.version - 1, revision:current.revision, tags:{task:'FIX',criticality:'high'}};
	assert.equal(workflow.dispatch(delayed).status, 'accepted');
	assert.equal(workflow.dispatch(delayed).status, 'stale');
	assert.equal(workflow.dispatch({...delayed,stepId:'another draft',previous:workflow.snapshot.tags}).status, 'stale');
	assert.equal(send({task:'TEST',criticality:'high'}).status, 'accepted');
	const saved = workflow.exportCheckpoint();
	assert.equal(Object.keys(saved)[0], 'tags');
	assert.deepEqual(Object.keys(saved.tags), ['task','criticality']);
	assert.deepEqual(saved.tags, {task:'TEST',criticality:'high'});
	assert.equal(workflow.restoreCheckpoint(null), true);
	assert.equal(Object.hasOwn(workflow.exportCheckpoint(), 'tags'), false);
	assert.equal(Object.hasOwn(workflow.snapshot, 'tags'), false);
	assert.equal(workflow.restoreCheckpoint(saved), true);
	assert.deepEqual(workflow.snapshot.tags, saved.tags);
	assert.equal(workflow.restoreCheckpoint({...saved,tags:{task:'typo'}}), false);
	assert.equal(workflow.restoreCheckpoint({...saved,tags:undefined}), true);
	assert.equal(workflow.snapshot.tags, undefined);
	key('request','Backspace'); panel.flush();
	key('request','Backspace'); panel.flush(); check();
};
