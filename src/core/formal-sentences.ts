const segmenter = new Intl.Segmenter('en', {granularity: 'sentence'});
type Sentence = { text: string; start: number; end: number };
export function sentences(text: string): Sentence[] {
	const units: Sentence[] = [];
	// Split at lines for lists and then at sentence boundaries within each line.
	for (const line of text.matchAll(/[^\r\n]+/gu)) {
		for (const {segment, index} of segmenter.segment(line[0])) {
			let offset = line.index + index;
			for (const part of segment.split(/((?<=[.!?])(?<!\b(?:[eE]\.[gG]|[iI]\.[eE]|[Ee]tc|[Vv]s|[Mm]rs?|[Mm]s|[Dd]r|[Nn]o|[A-Z]\.[A-Z])\.)\s+(?=\p{Ll}))/u)) {
				const trimmed = part.trim();
				if (trimmed) {
					const start = offset + part.indexOf(trimmed);
					units.push({text: trimmed, start, end: start + trimmed.length});
				}
				offset += part.length;
			}
		}
	}
	return units;
}

export function replaceSentences(source: string, units: Sentence[], replacements: readonly string[]) {
	let output = '', end = 0;
	for (const [index, unit] of units.entries()) {
		const replacement = replacements[index];
		if (replacement) output += (output ? source.slice(end, unit.start) : source.slice(0, units[0].start)) + replacement;
		end = unit.end;
	}
	return output + source.slice(end);
}
