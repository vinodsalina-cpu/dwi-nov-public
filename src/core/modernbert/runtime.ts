import { CandleClient, pack, unpack } from './candle-client';
import { readFileSync } from 'node:fs';
import { probes, type Probe } from './formal-probes';
import { join } from 'node:path';
import type { EditRequest, EditSkillResult } from '../edit-contract';
import {
	compileEdits,
	decodeKeep,
	decodeOutcome,
	decodeSpans,
	envelope,
	insertionMeans,
	maxIndex,
	obligationFrame,
	spanMeans
} from './decode';
import {
	maskedContext,
	prepareSource,
	type Prepared,
	type Recipe,
	type Tokenizer,
	unitRange,
	Unsupported
} from './source';

type Decoder = {
	recipe: Recipe & {
		feature_version: number;
		binary_gate: boolean;
		structured_spans: boolean;
		rewrite_refinement: boolean;
	};
	width: number;
	bio_transitions: number[][][];
	edit_transitions: number[][];
};

type Outputs = Record<string, Float32Array>;
type Backend = {
	plan(item: Prepared, parseOnly: boolean, signal: AbortSignal): Promise<Outputs>;
	spans(means: Float32Array, roles: number[], signal: AbortSignal): Promise<Outputs>;
	insert(ids: number[], positions: number[], context: Float32Array, signal: AbortSignal): Promise<number[]>;
	dispose(): Promise<unknown>;
};

function candleBackend(client: CandleClient): Backend {
	const fields = (output: Record<string, string>): Outputs =>
		Object.fromEntries(Object.entries(output).map(([key, value]) => [key, unpack(value)]));
	return {
		async plan(item, parse, signal) {
			return fields(
				await client.call(
					{
						op: 'plan',
						ids: item.ids,
						pool: pack(item.pooling),
						coords: pack(item.coordinates),
						bytes: item.units.map((unit) => Array.from(Buffer.from(unit), (v) => v + 1)),
						parse
					},
					signal
				)
			);
		},
		async spans(means, roles, signal) {
			return fields(await client.call({ op: 'spans', means: pack(means), roles }, signal));
		},
		async insert(ids, positions, context, signal) {
			return (await client.call({ op: 'insert', ids, positions, context: pack(context) }, signal)).tokens;
		},
		async dispose() {
			client.dispose();
		}
	};
}

export async function openModernBert(bundle: string, candle = new CandleClient(bundle)) {
	const config = JSON.parse(readFileSync(join(bundle, 'decoder.json'), 'utf8')) as Decoder;
	const { recipe, width } = config;
	if (recipe.feature_version !== 2 || !recipe.binary_gate || !recipe.structured_spans || !recipe.rewrite_refinement) {
		throw new Error('Unexpected ModernBERT v13 recipe.');
	}
	const tokenizerData = JSON.parse(
		readFileSync(join(bundle, 'special-tokens.json'), 'utf8')
	) as {
		added_tokens: Array<{ id: number; special: boolean; content: string }>;
	};
	const specialIds = new Set(tokenizerData.added_tokens.filter((token) => token.special).map((token) => token.id));
	const maskId = tokenizerData.added_tokens.find((token) => token.special && token.content === '[MASK]')?.id;
	if (maskId === undefined) throw new Error('The tokenizer is missing the expected mask token.');
	const backend = candleBackend(candle);
	const tokenizerFor = (signal: AbortSignal): Tokenizer => ({
		async encode(text, _pair, options) {
			const { ids, offsets } = await candle.call(
				{ op: 'tokenize', text, special: options.addSpecialTokens },
				signal
			);
			return { getIds: () => ids, getOffsets: () => offsets };
		},
		async decode(ids, skip) {
			return (await candle.call({ op: 'decode', ids, skip }, signal)).text;
		}
	});
	async function infer(
		request: EditRequest,
		parseOnly: boolean,
		signal = new AbortController().signal
	): Promise<EditSkillResult> {
		try {
			signal.throwIfAborted();
			const tokenizer = tokenizerFor(signal);
			const item = await prepareSource(request, tokenizer, recipe);
			const count = item.units.length;
			const plan = await backend.plan(item, parseOnly, signal);
			const spans = decodeSpans(plan.roles, count, config.bio_transitions, recipe.max_spans);
			const heads = await backend.spans(
				spanMeans(plan.units, spans, width),
				spans.map((s) => s.role),
				signal
			);
			const frame = obligationFrame(item, spans, {
				relation: heads.relation,
				modality: heads.modality,
				question: heads.question
			});
			const base = { ...envelope(request), obligations: frame };
			if (parseOnly) return { ...base, kind: 'unchanged' };
			const outcome = decodeOutcome(plan.outcome);
			if (outcome === 'needs-context' || frame.unresolved.length) {
				if (!frame.unresolved.length)
					throw new Unsupported('coverage', 'Clarification was predicted without a source-backed question.');
				return { ...base, kind: 'needs-context', questions: frame.unresolved };
			}
			if (outcome === 'unchanged') return { ...base, kind: 'unchanged' };
			const keep = decodeKeep(plan.edit, count, config.edit_transitions);
			const lengthClasses = recipe.max_insert_tokens + 1;
			const lengthScores = plan.length;
			const lengths = Array.from({ length: count + 1 }, (_, gap) =>
				maxIndex(lengthScores, gap * lengthClasses, lengthClasses)
			);
			for (const literal of request.source.protectedLiterals) {
				const [start, end] = unitRange(item, literal.range);
				if (keep.slice(start, end).some(Boolean) || lengths.slice(start + 1, end).some(Boolean)) {
					throw new Unsupported('coverage', 'The predicted plan would alter a protected source occurrence.');
				}
			}
			const fragments = lengths.map(() => '');
			if (lengths.some(Boolean)) {
				const masked = await maskedContext(item, keep, lengths, tokenizer, recipe, maskId!);
				const context = insertionMeans(plan.rewrite_units, keep, masked.owners, width);
				const tokens = await backend.insert(masked.ids, masked.positions, context, signal);
				if (tokens.length !== masked.positions.length || tokens.some((token) => specialIds.has(token))) {
					throw new Unsupported('coverage', 'The insertion head predicted an invalid fragment.');
				}
				const gaps = new Map<number, number[]>();
				for (const [i, gap] of masked.owners.entries()) {
					const sequence = gaps.get(gap) ?? [];
					sequence.push(tokens[i]);
					gaps.set(gap, sequence);
				}
				for (const [gap, sequence] of gaps) {
					const fragment = await tokenizer.decode(sequence, false);
					const roundTrip = (await tokenizer.encode(fragment, null, { addSpecialTokens: false })).getIds();
					if (!fragment || sequence.length !== roundTrip.length || sequence.some((id, i) => id !== roundTrip[i])) {
						throw new Unsupported('coverage', 'An insertion does not round-trip through the tokenizer exactly.');
					}
					fragments[gap] = fragment;
				}
			}
			const edits = compileEdits(item, keep, fragments);
			return edits.length ? { ...base, kind: 'proposal', edits } : { ...base, kind: 'unchanged' };
		} catch (error) {
			if (error instanceof Unsupported) {
				return { ...envelope(request), kind: 'unsupported', reason: error.reason, message: error.message };
			}
			throw error;
		}
	}
	async function rank(ids: number[], positions: number[], labels: number[], signal: AbortSignal): Promise<number[][]> {
		return (await candle.call({op: 'rank', ids, positions, labels}, signal)).scores;
	}
	const plainIds = async (signal: AbortSignal, text: string) => (await tokenizerFor(signal).encode(text, null, {addSpecialTokens:false})).getIds();
	// A formal verb slot follows "Please" so each alternative has one
	// word-initial vocabulary token, even when its capitalized form has several.
	async function formalVerb(followingText: string, signal = new AbortController().signal) {
		const labels = ['provide', 'supply'];
		const options = await Promise.all(labels.map(label => plainIds(signal, ' ' + label)));
		if (options.some(ids => ids.length !== 1)) throw new Error('Expected single-token formal alternatives.');
		const cls = tokenizerData.added_tokens.find(t => t.content === '[CLS]')!.id;
		const sep = tokenizerData.added_tokens.find(t => t.content === '[SEP]')!.id;
		const prefix = [cls, ...await plainIds(signal, 'Please')];
		const suffix = await plainIds(signal, ' ' + followingText);
		const ids = [...prefix, maskId!, ...suffix.slice(0, recipe.max_tokens - prefix.length - 2), sep];
		const scores = await rank(ids, [prefix.length], options.map(([id]) => id), signal);
		return labels[maxIndex(scores[0])];
	}
	async function probe(sentences: string[], kinds: Probe[], signal = new AbortController().signal) {
		// Tokenize source separately from the masks so a literal "[MASK]" cannot become a question.
		const ids = await plainIds(signal, sentences.map((sentence, i) => (i + 1) + '. ' + sentence).join('\n'));
		const positions: number[] = [];
		const checkLength = () => {
			if (ids.length + 2 > recipe.max_tokens) throw new Unsupported('length', 'Formal analysis exceeds the model context.');
		};
		checkLength();
		for (let i = 0; i < sentences.length; i++) {
			for (const kind of kinds) {
				ids.push(...await plainIds(signal, '\nSentence ' + (i + 1) + '. ' + probes[kind] + ' Answer:'));
				positions.push(ids.length);
				ids.push(maskId!);
				checkLength();
			}
		}
		const cls = tokenizerData.added_tokens.find(t => t.content === '[CLS]')?.id;
		const sep = tokenizerData.added_tokens.find(t => t.content === '[SEP]')?.id;
		if (cls === undefined || sep === undefined) throw new Error('Missing boundary tokens.');
		const [yes, no] = await Promise.all([plainIds(signal, ' yes'), plainIds(signal, ' no')]);
		if (yes.length !== 1 || no.length !== 1) throw new Error('Expected single-token probe labels.');
		if (!positions.length) return [];
		const scores = await rank([cls, ...ids, sep], positions.map(p => p + 1), [yes[0], no[0]], signal);
		return scores.map(([positive, negative]) => positive > negative);
	}
	return { infer, probe, formalVerb, dispose: backend.dispose };
}
