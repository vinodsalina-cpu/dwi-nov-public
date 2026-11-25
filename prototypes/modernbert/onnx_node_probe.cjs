// Parity harness only. The Python reference decoder supplies local fixture tensors.
const path = require('node:path');
const readline = require('node:readline');
const ort = require('onnxruntime-node');

const arrayTypes = { float32: Float32Array, int64: BigInt64Array };
const options = { executionProviders: ['cpu'], intraOpNumThreads: 2, interOpNumThreads: 1 };

async function main() {
  const graphs = process.argv[2];
  const sessions = new Map();
  try {
    for (const name of ['encoder', 'plan', 'spans']) {
      sessions.set(name, await ort.InferenceSession.create(path.join(graphs, name + '.onnx'), options));
    }
    process.stdout.write('{"ready":true}\n');
    const lines = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
    for await (const line of lines) {
      const { graph, names, feeds } = JSON.parse(line);
      const tensors = Object.fromEntries(Object.entries(feeds).map(([name, { type, dims, bytes }]) => {
        const data = Uint8Array.from(Buffer.from(bytes, 'base64'));
        return [name, new ort.Tensor(type, new arrayTypes[type](data.buffer), dims)];
      }));
      const outputs = await sessions.get(graph).run(tensors, names);
      const response = Object.fromEntries(Object.entries(outputs).map(([name, tensor]) => [
        name,
        { dims: tensor.dims, type: tensor.type, bytes: Buffer.from(
          tensor.data.buffer, tensor.data.byteOffset, tensor.data.byteLength).toString('base64') },
      ]));
      process.stdout.write(JSON.stringify(response) + '\n');
    }
  } finally {
    for (const session of sessions.values()) await session.release();
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
