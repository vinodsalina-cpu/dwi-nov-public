# Candle Qwen 3.5

`quantized_qwen3_5.rs` and `qwen3_5_linear_attn_scan.rs` come from [Candle PR 3838](https://github.com/huggingface/candle/pull/3838) at `8aac04c428744b1d203e7d58ef6eb7f2c6297f58`. DWI uses them under the included MIT license.

DWI adapts the loader to Candle 0.9.1, preserves quantized tied embeddings, bounds rotary position tables to the rewrite context, and reads the GGUF decay tensor in its stored form. The scan uses Candle 0.9.1's in-place scatter API.

The Qwen 3.5 0.8B weights and tokenizer are distributed under the included Apache 2.0 license. The tokenizer is from [Qwen's model repository](https://huggingface.co/Qwen/Qwen3.5-0.8B/tree/2fc06364715b967f1860aea9cf38778875588b17).
