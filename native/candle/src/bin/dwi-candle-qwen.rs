#[path = "../qwen/quantized_qwen3_5.rs"]
mod quantized_qwen3_5;
#[path = "../qwen/qwen3_5_linear_attn_scan.rs"]
mod qwen3_5_linear_attn_scan;

use anyhow::{ensure, Context, Result};
use candle_core::{quantized::gguf_file, Device, Tensor};
use llguidance::{
    api::TopLevelGrammar,
    token_bytes_from_tokenizer_json,
    toktrie::{ApproximateTokEnv, TokEnv, TokRxInfo, TokTrie},
    Matcher, ParserFactory,
};
use quantized_qwen3_5::ModelWeights;
use serde::Deserialize;
use serde_json::{json, Value};
use std::fs::{self, File};
use std::io::{self, BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::{mpsc, Arc, Mutex};
use std::thread;
use tokenizers::Tokenizer;

const CONTEXT: usize = 4096;
const MAX_OUTPUT: usize = 1024;
const CONCURRENCY: usize = 2;
const FRAME_LIMIT: u64 = 64 * 1024;

#[derive(Deserialize)]
struct Request {
    id: u32,
    system: String,
    input: String,
    schema: Value,
}

struct Decoder {
    tokenizer: Tokenizer,
    grammar: ParserFactory,
}

impl Decoder {
    fn load(bundle: &Path) -> Result<Self> {
        let bytes = fs::read(bundle.join("qwen-tokenizer.json"))?;
        let tokenizer = Tokenizer::from_bytes(&bytes).map_err(anyhow::Error::msg)?;
        let eos = tokenizer.token_to_id("<|im_end|>").context("missing EOS token")?;
        let tokens = token_bytes_from_tokenizer_json(&serde_json::from_slice(&bytes)?)?;
        let trie = TokTrie::from(&TokRxInfo::new(tokens.len() as u32, eos), &tokens);
        let env: TokEnv = Arc::new(ApproximateTokEnv::new(trie));
        let mut grammar = ParserFactory::new_simple(&env)?;
        grammar.quiet();
        Ok(Self { tokenizer, grammar })
    }

    fn complete(&self, model: &mut ModelWeights, request: Request) -> Result<String> {
        let input = request.input.replace('<', "\\u003c");
        let prompt = format!(
            "<|im_start|>system\n{}<|im_end|>\n<|im_start|>user\n{input}<|im_end|>\n<|im_start|>assistant\n<think>\n\n</think>\n\n",
            request.system
        );
        let encoding = self.tokenizer.encode(prompt, false).map_err(anyhow::Error::msg)?;
        let ids = encoding.get_ids();
        ensure!(!ids.is_empty() && ids.len() < CONTEXT, "input exceeds the Qwen context");
        let parser = self.grammar.create_parser(TopLevelGrammar::from_json_schema(request.schema))?;
        let mut grammar = Matcher::new(Ok(parser));
        let mut logits = model.forward(&Tensor::new(ids, &Device::Cpu)?.unsqueeze(0)?, 0)?;
        let mut result = Vec::new();
        for index in 0..MAX_OUTPUT.min(CONTEXT - ids.len()) {
            let scores = logits.squeeze(0)?.to_vec1::<f32>()?;
            let mask = grammar.compute_mask()?;
            let mut best = None;
            mask.iter_set_entries(|token| {
                if let Some(&score) = scores.get(token) {
                    if score.is_finite() && best.is_none_or(|(_, value)| score > value) {
                        best = Some((token as u32, score));
                    }
                }
            });
            let (token, _) = best.context("Qwen returned no valid JSON token")?;
            grammar.consume_token(token)?;
            result.push(token);
            if grammar.is_accepting()? {
                let text = self.tokenizer.decode(&result, false).map_err(anyhow::Error::msg)?;
                serde_json::from_str::<Value>(&text).context("Qwen returned invalid JSON")?;
                return Ok(text);
            }
            logits = model.forward(&Tensor::new(&[[token]], &Device::Cpu)?, ids.len() + index)?;
        }
        anyhow::bail!("Qwen did not finish the JSON result within the token limit")
    }
}

fn read_frame(reader: &mut impl BufRead) -> Result<Option<Request>> {
    let mut frame = Vec::new();
    if reader.take(FRAME_LIMIT + 1).read_until(b'\n', &mut frame)? == 0 {
        return Ok(None);
    }
    ensure!(frame.len() as u64 <= FRAME_LIMIT && frame.last() == Some(&b'\n'), "invalid Qwen request frame");
    Ok(Some(serde_json::from_slice(&frame)?))
}

fn serve(bundle: PathBuf) -> Result<()> {
    let mut input = io::stdin().lock();
    let Some(first) = read_frame(&mut input)? else { return Ok(()); };
    let decoder = Decoder::load(&bundle)?;
    let mut file = BufReader::new(File::open(bundle.join("qwen.gguf"))?);
    let content = gguf_file::Content::read(&mut file)?;
    let model = ModelWeights::from_gguf(content, &mut file, &Device::Cpu, CONTEXT)?;
    let (submit, jobs) = mpsc::sync_channel(CONCURRENCY);
    let jobs = Mutex::new(jobs);
    thread::scope(|scope| -> Result<()> {
        let submit = submit;
        for _ in 0..CONCURRENCY {
            // Clones share the quantized tensors. Only mutable attention state is per request.
            let mut model = model.clone();
            let decoder = &decoder;
            let jobs = &jobs;
            scope.spawn(move || -> Result<()> {
                loop {
                    let request: Request = match jobs.lock().unwrap().recv() {
                        Ok(request) => request,
                        Err(_) => return Ok(()),
                    };
                    let id = request.id;
                    let reply = match decoder.complete(&mut model, request) {
                        Ok(result) => json!({"id": id, "result": result}),
                        Err(error) => json!({"id": id, "error": error.to_string()}),
                    };
                    model.clear_kv_cache();
                    let mut out = io::stdout().lock();
                    writeln!(out, "{reply}")?;
                    out.flush()?;
                }
            });
        }
        submit.send(first)?;
        while let Some(request) = read_frame(&mut input)? {
            submit.send(request)?;
        }
        drop(submit);
        Ok(())
    })
}

fn main() -> Result<()> {
    let bundle = std::env::args_os().nth(1).context("provide the Qwen asset directory")?;
    serve(PathBuf::from(bundle))
}
