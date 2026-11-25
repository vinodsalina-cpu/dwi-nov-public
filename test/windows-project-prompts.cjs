const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { createHash, randomBytes } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');

const prompts = {
    scratch: ['Summarize the meeting notes in three sentences.', 'Draft a short welcome message for new volunteers.',
        'Write a packing list for a weekend trip.', 'Outline a weekly watering schedule for herbs.'],
    unrelated: ['Draft a polite invitation to a neighborhood picnic.', 'Write a recipe for tomato soup.',
        'Plan a two-day visit to the coast.', 'Summarize a concert announcement in one paragraph.'],
    relevant: ['Add a boundary test for clampPercent.', 'Document how clampPercent handles negative inputs.',
        'Check the upper bound in clampPercent.', 'Add an example showing how clampPercent handles 120.'],
};

function selectPrompts(group, seed) {
    const rank = text => createHash('sha256').update(seed + '\n' + text).digest('hex');
    return [...prompts[group]].sort((a, b) => rank(a).localeCompare(rank(b))).slice(0, 2);
}

function cloneFixture(temp) {
    const origin = path.join(temp, 'origin');
    const clone = path.join(temp, 'cloned-typescript');
    fs.mkdirSync(origin);
    const git = (...args) => execFileSync('git', args, { cwd: origin, encoding: 'utf8' }).trim();
    git('init', '--quiet');
    fs.writeFileSync(path.join(origin, 'package.json'), JSON.stringify({ name: 'percent-example', private: true }));
    fs.writeFileSync(path.join(origin, 'clamp.ts'), 'export function clampPercent(value: number): number {\n' +
        '  return Math.max(0, Math.min(100, value));\n}\n');
    git('add', 'package.json', 'clamp.ts');
    git('-c', 'user.name=DWI CI', '-c', 'user.email=dwi@example.invalid', 'commit', '--quiet', '-m', 'Add percent helper');
    git('clone', '--quiet', '--no-local', origin, clone);
    assert.equal(git('-C', clone, 'rev-parse', 'HEAD'), git('rev-parse', 'HEAD'));
    return clone;
}

async function launch(extension, report, temp) {
    const { downloadAndUnzipVSCode } = require('@vscode/test-electron');
    const version = '1.109.0';
    const executable = await downloadAndUnzipVSCode({ version, platform: 'win32-x64-archive', cachePath: path.join(temp, 'vscode') });
    const clone = cloneFixture(temp);
    const seed = process.env.DWI_PROMPT_SEED || randomBytes(8).toString('hex');
    console.log('Windows prompt sample seed', seed);
    const failed = [];
    for (const mode of ['scratch', 'clone']) {
        const args = ['--new-window', '--disable-gpu', '--disable-updates', '--skip-welcome', '--skip-release-notes',
            '--disable-workspace-trust', '--user-data-dir=' + path.join(temp, 'profile-' + mode),
            '--extensions-dir=' + path.join(temp, 'extensions-' + mode), '--extensionDevelopmentPath=' + extension,
            '--extensionTestsPath=' + __filename];
        if (mode === 'clone') args.push(clone);
        try {
            execFileSync(executable, args, { stdio: 'inherit', timeout: 150000,
                env: { ...process.env, DWI_PROMPT_MODE: mode, DWI_PROMPT_SEED: seed, DWI_PROMPT_REPORT: report } });
            const result = JSON.parse(fs.readFileSync(path.join(report, 'prompts-' + mode + '.json'), 'utf8'));
            assert.equal(result.rows.length, mode === 'scratch' ? 2 : 4);
            assert.ok(result.rows.every(row => row.passed));
        } catch (error) {
            failed.push(mode);
            console.error(mode, error.message);
        }
    }
    assert.deepEqual(failed, [], 'Windows prompt scenarios failed. See the logs and per-case reports.');
}

async function approveFixture(views, root) {
    const projectId = await views.initializeRoot(root.uri, 'Percent example');
    const state = await views.setupState(projectId);
    await views.updateSetup(projectId, state.project.revision, { type: 'add', source: {
        title: 'Percent helper', category: 'repository', enabled: true, reference: 'clamp.ts',
        content: '', provenance: '', lifetime: '',
    } });
    const configured = await views.setupState(projectId);
    const pending = await views.startSetupReview(projectId, configured.project.setup.sources[0].id);
    assert.equal(pending.sources.length, 1);
    assert.equal(pending.sources[0].excerpt, fs.readFileSync(path.join(root.uri.fsPath, 'clamp.ts'), 'utf8'));
    await views.approveSetupReview(pending);
    return projectId;
}

async function assess(api, text) {
    function send(type, fields = {}) {
        const { version, revision } = api.getSnapshot();
        assert.equal(api.dispatch({ type, version, revision, ...fields }).status, 'accepted', type);
    }
    send('edit', { text });
    send('review');
    for (const flag of api.getSnapshot().flags) send('keep', { start: flag.start, scope: 'occurrence' });
    send('use-reviewed-wording');
    const deadline = Date.now() + 35000;
    while (Date.now() < deadline) {
        const state = api.getSnapshot();
        const step = state.clarification;
        if (step && !['checking', 'resume'].includes(step.status)) {
            assert.ok(['ready', 'questions', 'blocked'].includes(step.status), JSON.stringify(step));
            assert.equal(state.text, text);
            return { status: step.status, wording: step.wording, question: step.question?.prompt,
                mapping: step.mapping?.frame, visibleReference: step.question?.reference?.label };
        }
        await delay(40);
    }
    throw new Error('Step 3 timed out: ' + (api.getSnapshot().notice || api.getSnapshot().phase));
}

// VS Code calls this in the actual extension host for each fresh profile.
exports.run = async function run() {
    const vscode = require('vscode');
    const mode = process.env.DWI_PROMPT_MODE;
    const report = { mode, seed: process.env.DWI_PROMPT_SEED, vscode: vscode.version, rows: [] };
    const output = path.join(process.env.DWI_PROMPT_REPORT, 'prompts-' + mode + '.json');
    const save = () => fs.writeFileSync(output, JSON.stringify(report, null, 2));
    save();
    try {
        const extension = vscode.extensions.getExtension('dwi-nov.dwi-nov');
        const api = await extension.activate();
        const views = api.projectContext;
        const folders = vscode.workspace.workspaceFolders || [];
        assert.equal(folders.length, mode === 'scratch' ? 0 : 1);
        const projectId = folders.length ? await approveFixture(views, folders[0]) : undefined;
        assert.equal(await views.getActiveProjectId(), projectId);
        if (folders.length) {
            report.fixtureCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: folders[0].uri.fsPath, encoding: 'utf8' }).trim();
        }
        for (const group of projectId ? ['unrelated', 'relevant'] : ['scratch']) {
            for (const text of selectPrompts(group, report.seed)) {
                const row = { group, text, projectId: projectId ?? null, passed: false };
                report.rows.push(row);
                try {
                    if (projectId) {
                        const prompt = await api.createProjectPrompt(projectId, text);
                        await vscode.commands.executeCommand('dwi.projectContext.open', prompt);
                        row.evidence = await views.clarificationEvidence(projectId, text, new AbortController().signal);
                    } else {
                        await vscode.commands.executeCommand('dwiNov.scratch');
                    }
                    row.assessment = await assess(api, text);
                    if (projectId) {
                        assert.equal(row.evidence.relevance, group === 'relevant' ? 'match' : 'none');
                        if (group === 'relevant') assert.match(row.evidence.references[0].label, /^clamp\.ts:\d+$/);
                        else assert.deepEqual(row.evidence.references, []);
                    }
                    if (group !== 'relevant') assert.equal(row.assessment.visibleReference, undefined);
                    row.passed = true;
                } catch (error) {
                    row.error = String(error.stack || error);
                }
                save();
                console.log('Windows prompt', JSON.stringify(row));
            }
        }
        assert.ok(report.rows.every(row => row.passed), 'At least one prompt case failed.');
    } catch (error) {
        report.error = String(error.stack || error);
        save();
        throw error;
    }
};

if (require.main === module) launch(...process.argv.slice(2)).catch(error => { console.error(error); process.exitCode = 1; });
