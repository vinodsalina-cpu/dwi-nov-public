import fs from 'node:fs/promises';
import {getLlama, LlamaChatSession, QwenChatWrapper} from 'node-llama-cpp';

const [modelPath, inputsPath, outputPath] = process.argv.slice(2);
const systemPrompt = 'Write the final prompt that the user can give to a coding agent. Return only that prompt, never the implementation or commentary. Use the reviewed source and its mapping. User-edited sections supersede their original values. Preserve the goal, conditions, quantities and all other requirements. Remove repetition. Add no new requirements.';
const inputs = JSON.parse(await fs.readFile(inputsPath, 'utf8'));
const llama = await getLlama({gpu: false, build: 'never'});
try {
  const model = await llama.loadModel({modelPath});
  const outputs = [];
  for (const input of inputs) {
    const context = await model.createContext({contextSize: 4096, threads: 2});
    try {
      const session = new LlamaChatSession({contextSequence: context.getSequence(), systemPrompt,
        chatWrapper: new QwenChatWrapper({variation: '3.5', thoughts: 'discourage'})});
      const {id, ...payload} = input;
      const {responseText, stopReason} = await session.promptWithMeta(JSON.stringify(payload), {
        temperature: 0, seed: 42, maxTokens: 384, budgets: {thoughtTokens: 0}
      });
      outputs.push({id, prompt: responseText, stopReason});
    } finally {
      await context.dispose();
    }
  }
  await fs.writeFile(outputPath, JSON.stringify(outputs, null, 2) + '\n');
} finally {
  await llama.dispose();
}
