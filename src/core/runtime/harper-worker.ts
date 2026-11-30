import { createHarperReviewer } from '../harper-review';
import type { HarperHandoff } from '../request-review';
const reviewer = createHarperReviewer();
void reviewer.catch(() => {}); // Report startup failures to the caller over IPC.
process.on('disconnect', () => process.exit());
process.on('message', async (draft: HarperHandoff) => {
	try { process.send?.({result: await (await reviewer).check(draft)}); }
	catch (error) { process.send?.({error: String(error)}); }
});
