import type {Probe} from './modernbert/formal-probes';

const framing = /^(?:(?:hey|hi|hello)[ ,]+)?i (?:need|want|would like) +/iu;
const languages: Record<string, string> = {python:'Python', javascript:'JavaScript', typescript:'TypeScript'};
const artifact = /^(?:(?:a|an|the|full|complete|short|brief|simple|detailed|python|javascript|typescript) +)*(?:script|function|program|implementation|report|summary|document|example|checklist|diagram|test|code)\b/iu;
const directRequest = /^(?:use|create|make|give|provide|include|handle|ensure|return|keep|run|check|test|write|update|fetch)\b/iu;
const imperativeComma = /,\s+(?=(?:also\s+)?(?:make|give|provide|include|handle|ensure|return|keep|use|run|check|test|write)\s+(?!(?:or|and|to)\b)[\w])/giu;
const upperInitial = (text: string) => text.replace(/^[a-z]/u, c => c.toUpperCase());

function splitInstructions(source: string) {
	if (!framing.test(source) && !directRequest.test(source)) return [source];
	// Preserve enumerations, quoted instructions, and the scope of conditions.
	if (/\b(?:such as|for example|for instance|commands|verbs|unless|only (?:if|when))\b/iu.test(source)) return [source];
	const clauses = source.replace(imperativeComma, (comma, offset: number) => {
		const clause = source.slice(0, offset).split(',').at(-1)!.trim();
		const conditional = /\b(?:if|when|while|until|before|after|provided|except)\b/iu;
		return conditional.test(clause.replace(/\b(?:if|when|where) possible\b/giu, '')) ? comma : '\n';
	}).split('\n');
	return clauses.flatMap(clause => {
		const boundary = /\s+(?=(?:do not|don't|dont)\s+\w+)/iu.exec(clause);
		if (!boundary) return [clause];
		const head = clause.slice(0, boundary.index);
		const object = head.replace(/^(?:give|provide|write|return|include) +/iu, '');
		return object !== head && artifact.exec(object)?.[0] === object ?
			[head, clause.slice(boundary.index + boundary[0].length)] : [clause];
	});
}

function standardProse(text: string) {
	return text.replace(/\b(python|javascript|typescript)(?= (?:script|program|function|module)\b)/gu, name => languages[name])
		.replace(/\bapi\b/gu, 'API')
		.replace(/\bpostgres db\b/giu, 'PostgreSQL database')
		.replace(/\b(?:dont|don't)\b/giu, 'do not')
		.replace(/\buse async(?= (?:if|when|where)\b)/giu, 'use asynchronous processing')
		.replace(/\bfrom API\b/gu, 'from an API')
		.replace(/\b(in|to) PostgreSQL database\b/gu, '$1 a PostgreSQL database')
		.replace(/\bif (connection|request|operation|test|build) fail\b/giu, 'if the $1 fails')
		.replace(/\bhandle error(?= (?:if|when)\b)/giu, 'handle the error')
		.replace(/\bis (?:big|large|small) ((?:around|about|approximately) \d[\d,.]*[kKmM]? [a-z]+)\b/gu,
			(match, estimate: string) => match.slice(0, match.length - estimate.length).replace('big ', 'large ') + '(' + estimate + ')');
}

function directObject(text: string) {
	return text.replace(/^(?=(?:Python|JavaScript|TypeScript) (?:script|program|function|module)\b)/u, 'a ')
		.replace(/^(?=(?:full|complete) (?:code|implementation|report|document)\b)/iu, 'the ');
}

// When the native edit plan is empty, apply only the operations corresponding
// to the observations. The same bundled encoder fills the formal verb slot.
export async function copyeditSentence(source: string, findings: ReadonlySet<Probe>,
	chooseVerb: (followingText: string) => Promise<string>) {
	if ((!findings.has('register') && !findings.has('structure')) ||
		/[`"“”‘’{}<>\[\]\\]|https?:\/\/|(?:^|\s)(?:--|[#*>]|\d+[.)]\s)|(?:^|\s)'[^']+'/u.test(source)) return source;
	const parts = findings.has('structure') ? splitInstructions(source) : [source];
	const edited: string[] = [];
	for (let part of parts) {
		if (findings.has('register')) {
			const intro = part.match(framing) ?? part.match(/^give +/iu);
			part = standardProse(part);
			if (intro) {
				const rest = part.slice(intro[0].length);
				// Keep states and obligations assigned to the speaker. For example,
				// "I need a report approved" is not a request to provide a report.
				const noun = artifact.exec(rest);
				const tail = noun && rest.slice(noun[0].length).trimStart();
				if (tail !== null && /^(?:$|[.!?,]|(?:to|for|of|with|on|in|about)\b)/iu.test(tail) &&
					!/^to (?:be|get)\b/iu.test(tail)) {
					const object = directObject(rest);
					part = (await chooseVerb(object)) + ' ' + object;
				}
			}
		}
		if (parts.length > 1 || findings.has('register')) {
			part = upperInitial(part);
			if (/^[\p{L}].*[\p{L}\p{N})]$/u.test(part)) part += '.';
		}
		edited.push(part);
	}
	return edited.join(' ');
}
