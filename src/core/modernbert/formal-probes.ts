// A mask corresponds to one sentence and one question. The pretrained vocabulary
// projection supplies the two scores; these prompts have not been calibrated.
export const probes = {
	register: 'Is the phrasing informal?',
	structure: 'Does the sentence combine multiple instructions?',
	repetition: 'Does the sentence repeat an earlier instruction?',
};
export type Probe = keyof typeof probes;
export type Strategy = 'shared' | 'separate';
export const kinds = Object.keys(probes) as Probe[];
