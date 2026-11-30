use anyhow::{ensure, Context, Result};
use candle_core::quantized::{gguf_file::Content, GgmlDType, QMatMul, QTensor};
use candle_core::{DType, Device, Module, Tensor, D};
use candle_nn::ops::{sigmoid, softmax_last_dim};
use half::f16;
use std::{collections::HashMap, fs::File, path::Path, sync::Arc};

const W: usize = 768;
const V: usize = 50368;
pub struct Model {
    embedding: Arc<QTensor>,
    linear: HashMap<String, QMatMul>,
    fp: HashMap<String, Tensor>,
}
pub type Check<'a> = &'a dyn Fn() -> Result<()>;
fn norm(x: &Tensor, weight: &Tensor) -> candle_core::Result<Tensor> {
    let centered = x.broadcast_sub(&x.mean_keepdim(D::Minus1)?)?;
    centered
        .broadcast_div(&(centered.sqr()?.mean_keepdim(D::Minus1)? + 1e-5)?.sqrt()?)?
        .broadcast_mul(weight)
}
impl Model {
    pub fn load(dir: &Path) -> Result<Self> {
        let dev = &Device::Cpu;
        let mut file = File::open(dir.join("dwi-backbone-q8.gguf"))?;
        let content = Content::read(&mut file)?;
        let name = "model.embeddings.tok_embeddings.weight";
        let embedding = Arc::new(content.tensor(&mut file, name, dev)?);
        ensure!(
            embedding.dtype() == GgmlDType::Q8_0 && embedding.shape().dims() == [V, W],
            "unexpected embeddings"
        );
        let mut linear = HashMap::new();
        let mut fp = candle_core::safetensors::load(dir.join("heads.safetensors"), dev)?;
        for key in content.tensor_infos.keys().filter(|k| k.as_str() != name) {
            let q = content.tensor(&mut file, key, dev)?;
            if q.dtype() == GgmlDType::Q8_0 {
                linear.insert(key.clone(), QMatMul::QTensor(Arc::new(q)));
            } else {
                fp.insert(key.clone(), q.dequantize(dev)?);
            }
        }
        Ok(Self {
            embedding,
            linear,
            fp,
        })
    }
    fn w(&self, k: &str) -> Result<&Tensor> {
        self.fp
            .get(k)
            .with_context(|| format!("missing tensor {k}"))
    }
    fn linear(&self, k: &str, x: &Tensor) -> Result<Tensor> {
        let key = format!("{k}.weight");
        let y = if let Some(q) = self.linear.get(&key) {
            q.forward(x)?
        } else {
            x.matmul(&self.w(&key)?.t()?)?
        };
        Ok(match self.fp.get(&format!("{k}.bias")) {
            Some(b) => y.broadcast_add(b)?,
            None => y,
        })
    }
    fn embeddings(&self, ids: &[u32]) -> Result<Tensor> {
        let bytes = self.embedding.data()?;
        let stride = W / 32 * 34;
        let mut floats = Vec::with_capacity(ids.len() * W);
        for &id in ids {
            ensure!((id as usize) < V, "invalid token");
            let start = id as usize * stride;
            for block in bytes[start..start + stride].chunks_exact(34) {
                let d = f16::from_le_bytes([block[0], block[1]]).to_f32();
                floats.extend(block[2..].iter().map(|&v| (v as i8 as f32) * d));
            }
        }
        Ok(Tensor::from_vec(floats, (ids.len(), W), &Device::Cpu)?)
    }
    pub fn encode(&self, ids: &[u32], check: Check) -> Result<Tensor> {
        let n = ids.len();
        ensure!((1..=512).contains(&n), "invalid sequence length");
        let mut x = norm(
            &self.embeddings(ids)?,
            self.w("model.embeddings.norm.weight")?,
        )?;
        let rope = |theta: f32| -> Result<(Tensor, Tensor)> {
            let data = (0..n)
                .flat_map(|i| (0..32).map(move |j| i as f32 * theta.powf(-(j as f32) / 32.)))
                .collect();
            let phi = Tensor::from_vec(data, (n, 32), &Device::Cpu)?;
            Ok((phi.cos()?, phi.sin()?))
        };
        let global = rope(160000.)?;
        let local = rope(10000.)?;
        let mask = Tensor::from_vec(
            (0..n * n)
                .map(|i| {
                    if (i / n).abs_diff(i % n) > 64 {
                        f32::NEG_INFINITY
                    } else {
                        0.
                    }
                })
                .collect(),
            (n, n),
            &Device::Cpu,
        )?;
        for i in 0..22 {
            check()?;
            let p = format!("model.layers.{i}");
            let input = if i == 0 {
                x.clone()
            } else {
                norm(&x, self.w(&format!("{p}.attn_norm.weight"))?)?
            };
            let qkv = self
                .linear(&format!("{p}.attn.Wqkv"), &input)?
                .reshape((n, 3, 12, 64))?;
            let (cos, sin) = if i % 3 == 0 { &global } else { &local };
            let get = |j| {
                qkv.narrow(1, j, 1)?
                    .squeeze(1)?
                    .transpose(0, 1)?
                    .contiguous()?
                    .unsqueeze(0)
            };
            let rotate = |j| candle_nn::rotary_emb::rope(&get(j)?, cos, sin)?.squeeze(0);
            let (q, k, v) = (rotate(0)?, rotate(1)?, get(2)?.squeeze(0)?);
            // Bound the quadratic scratch space to one head on long inputs.
            let batch = if n > 96 { 1 } else { 12 };
            let mut out = Vec::new();
            for first in (0..12).step_by(batch) {
                let scores = (q
                    .narrow(0, first, batch)?
                    .matmul(&k.narrow(0, first, batch)?.t()?)?
                    * 0.125)?;
                let scores = if i % 3 == 0 {
                    scores
                } else {
                    scores.broadcast_add(&mask)?
                };
                out.push(softmax_last_dim(&scores)?.matmul(&v.narrow(0, first, batch)?)?);
            }
            let att = Tensor::cat(&out, 0)?
                .transpose(0, 1)?
                .contiguous()?
                .reshape((n, W))?;
            x = (&x + self.linear(&format!("{p}.attn.Wo"), &att)?)?;
            let h = norm(&x, self.w(&format!("{p}.mlp_norm.weight"))?)?;
            let wi = self.linear(&format!("{p}.mlp.Wi"), &h)?.chunk(2, 1)?;
            x = (&x + self.linear(&format!("{p}.mlp.Wo"), &(&wi[0].gelu_erf()? * &wi[1])?)?)?;
        }
        Ok(norm(&x, self.w("model.final_norm.weight")?)?)
    }
    fn insertion_head(
        &self,
        ids: &[u32],
        positions: &[u32],
        context: Tensor,
        check: Check,
    ) -> Result<Tensor> {
        let pos = Tensor::from_slice(positions, positions.len(), &Device::Cpu)?;
        let hidden = self.encode(ids, check)?.index_select(&pos, 0)?;
        let selected = (hidden + self.linear("generation_source", &context)?)?;
        Ok(norm(
            &self.linear("head.dense", &selected)?.gelu_erf()?,
            self.w("head.norm.weight")?,
        )?)
    }
    pub fn rank(&self, ids: &[u32], positions: &[u32], labels: &[u32; 2], check: Check) -> Result<Vec<Vec<f32>>> {
        let context = Tensor::zeros((positions.len(), W), candle_core::DType::F32, &Device::Cpu)?;
        let head = self.insertion_head(ids, positions, context, check)?;
        let weights = self.embeddings(labels)?;
        let indices = Tensor::new(labels.as_slice(), &Device::Cpu)?;
        let bias = self.w("decoder.bias")?.index_select(&indices, 0)?;
        Ok(head.matmul(&weights.t()?)?.broadcast_add(&bias)?.to_vec2()?)
    }
    pub fn insert(
        &self,
        ids: &[u32],
        positions: &[u32],
        context: Tensor,
        check: Check,
    ) -> Result<Vec<u32>> {
        let head = self.insertion_head(ids, positions, context, check)?;
        let decoder = QMatMul::QTensor(self.embedding.clone());
        let mut tokens = Vec::new();
        for i in (0..positions.len()).step_by(4) {
            check()?;
            let logits = decoder
                .forward(&head.narrow(0, i, 4.min(positions.len() - i))?)?
                .broadcast_add(self.w("decoder.bias")?)?;
            tokens.extend(logits.argmax(1)?.to_vec1::<u32>()?);
        }
        Ok(tokens)
    }
    fn gru(&self, input: &Tensor, reverse: bool, check: Check) -> Result<Tensor> {
        let s = if reverse { "_reverse" } else { "" };
        let w = |k: &str| self.w(&format!("rewrite_sequence.{k}_l0{s}"));
        let ix = input
            .matmul(&w("weight_ih")?.t()?)?
            .broadcast_add(w("bias_ih")?)?;
        let mut h = Tensor::zeros((1, 64), DType::F32, &Device::Cpu)?;
        let n = input.dim(0)?;
        let mut rows = Vec::with_capacity(n);
        for i in 0..n {
            if i % 32 == 0 {
                check()?;
            }
            let a = ix
                .narrow(0, if reverse { n - i - 1 } else { i }, 1)?
                .chunk(3, 1)?;
            let b = h
                .matmul(&w("weight_hh")?.t()?)?
                .broadcast_add(w("bias_hh")?)?
                .chunk(3, 1)?;
            let r = sigmoid(&(&a[0] + &b[0])?)?;
            let z = sigmoid(&(&a[1] + &b[1])?)?;
            let candidate = (&a[2] + (r * &b[2])?)?.tanh()?;
            h = (&candidate + ((&h - &candidate)? * z)?)?;
            rows.push(h.clone());
        }
        if reverse {
            rows.reverse();
        }
        Ok(Tensor::cat(&rows, 0)?)
    }
    fn gate(&self, name: &str, x: &Tensor) -> Result<Tensor> {
        let ln = |i, x: &Tensor| -> Result<Tensor> {
            Ok(norm(x, self.w(&format!("{name}.{i}.weight"))?)?
                .broadcast_add(self.w(&format!("{name}.{i}.bias"))?)?)
        };
        self.linear(
            &format!("{name}.4"),
            &ln(2, &self.linear(&format!("{name}.1"), &ln(0, x)?)?)?.gelu_erf()?,
        )
    }
    pub fn plan(
        &self,
        ids: &[u32],
        pooling: Tensor,
        coords: Tensor,
        bytes: &[Vec<u32>],
        parse: bool,
        check: Check,
    ) -> Result<Vec<(&'static str, Tensor)>> {
        let hidden = self.encode(ids, check)?;
        let units = self
            .linear(
                "unit_projection.0",
                &Tensor::cat(&[pooling.matmul(&hidden)?, coords], 1)?,
            )?
            .gelu_erf()?;
        let table = self.w("rewrite_bytes.weight")?.to_vec2::<f32>()?;
        let mut chars = Vec::with_capacity(bytes.len() * 32);
        for row in bytes {
            let mut mean = [0f32; 32];
            for &b in row {
                ensure!((1..=256).contains(&b), "invalid byte");
                for (x, v) in mean.iter_mut().zip(&table[b as usize]) {
                    *x += v;
                }
            }
            chars.extend(mean.map(|v| v / row.len().max(1) as f32));
        }
        let input = Tensor::cat(
            &[
                self.linear("rewrite_input", &units)?,
                Tensor::from_vec(chars, (bytes.len(), 32), &Device::Cpu)?,
            ],
            1,
        )?;
        let local = Tensor::cat(
            &[
                self.gru(&input, false, check)?,
                self.gru(&input, true, check)?,
            ],
            1,
        )?;
        let rewrite = (&units + self.linear("rewrite_residual", &local)?)?;
        let roles = self.linear("roles", &units)?;
        let mut evidence_tiles = Vec::new();
        for first in (0..bytes.len()).step_by(64) {
            check()?;
            let count = 64.min(bytes.len() - first);
            let pair = Tensor::cat(
                &[
                    units.narrow(0, first, count)?,
                    rewrite.narrow(0, first, count)?,
                ],
                1,
            )?;
            evidence_tiles.push(self.gate("gate_evidence", &pair)?);
        }
        let evidence = (roles.narrow(1, 24, 3)? + Tensor::cat(&evidence_tiles, 0)?)?;
        let roles = Tensor::cat(&[roles.narrow(1, 0, 24)?, evidence.clone()], 1)?;
        let mut outputs = vec![("roles", roles), ("units", units.clone())];
        if !parse {
            let score = (evidence.narrow(1, 1, 2)?.log_sum_exp(1)?
                - evidence.narrow(1, 0, 1)?.squeeze(1)?)?;
            let summary = Tensor::stack(
                &[
                    score.max(0)?,
                    score.mean(0)?,
                    (score.log_sum_exp(0)? - (bytes.len() as f64).ln())?,
                ],
                0,
            )?;
            let features = Tensor::cat(
                &[
                    units.mean(0)?,
                    units.max(0)?,
                    rewrite.mean(0)?,
                    rewrite.max(0)?,
                    summary,
                ],
                0,
            )?
            .unsqueeze(0)?;
            let base = self
                .linear("outcome", &hidden.narrow(0, 0, 1)?)?
                .flatten_all()?;
            let gate = (self.gate("gate_outcome", &features)?.flatten_all()?
                + Tensor::stack(&[base.narrow(0, 0, 2)?.max(0)?, base.get(2)?], 0)?)?;
            let resolved = gate.get(0)?;
            let outcome =
                Tensor::stack(&[resolved.clone(), (&resolved - 10000.)?, gate.get(1)?], 0)?;
            let mut gaps = Vec::new();
            let n = bytes.len();
            for first in (0..=n).step_by(64) {
                let end = (first + 64).min(n + 1);
                let a = if first == 0 {
                    Tensor::cat(
                        &[hidden.narrow(0, 0, 1)?, rewrite.narrow(0, 0, end - 1)?],
                        0,
                    )?
                } else {
                    rewrite.narrow(0, first - 1, end - first)?
                };
                let b = if end == n + 1 {
                    Tensor::cat(
                        &[
                            rewrite.narrow(0, first, n - first)?,
                            hidden.narrow(0, ids.len() - 1, 1)?,
                        ],
                        0,
                    )?
                } else {
                    rewrite.narrow(0, first, end - first)?
                };
                gaps.push(self.linear("insert_length", &Tensor::cat(&[a, b], 1)?)?);
            }
            outputs.extend([
                ("outcome", outcome),
                ("edit", self.linear("edit", &rewrite)?),
                ("length", Tensor::cat(&gaps, 0)?),
                ("rewrite_units", rewrite),
            ]);
        }
        Ok(outputs)
    }
    pub fn spans(
        &self,
        means: Tensor,
        roles: &[u32],
        check: Check,
    ) -> Result<Vec<(&'static str, Tensor)>> {
        let n = roles.len();
        let features = (means
            + self
                .w("span_role.weight")?
                .index_select(&Tensor::from_slice(roles, n, &Device::Cpu)?, 0)?)?;
        let mut relations = Vec::new();
        for i in 0..n {
            check()?;
            let a = features.narrow(0, i, 1)?.expand((n, W))?;
            let pairs = Tensor::cat(
                &[
                    a.clone(),
                    features.clone(),
                    (&a * &features)?,
                    (&a - &features)?,
                ],
                1,
            )?;
            relations.push(self.linear(
                "relation.2",
                &self.linear("relation.0", &pairs)?.gelu_erf()?,
            )?);
        }
        Ok(vec![
            ("relation", Tensor::cat(&relations, 0)?),
            ("modality", self.linear("modality", &features)?),
            ("question", self.linear("question", &features)?),
        ])
    }
}
