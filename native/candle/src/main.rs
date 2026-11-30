mod model;
use anyhow::{ensure, Context, Result};
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use candle_core::{Device, Tensor};
use fs2::FileExt;
use hmac::{Hmac, Mac};
use model::Model;
use serde::Deserialize;
use serde_json::{json, Value};
use sha2::Sha256;
use std::{
    env,
    fs::{self, OpenOptions},
    io::{BufRead, BufReader, Read, Write},
    net::{TcpListener, TcpStream},
    path::{Path, PathBuf},
    time::{Duration, Instant},
};

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "lowercase")]
enum Request {
    Tokenize {
        text: String,
        special: bool,
    },
    Decode {
        ids: Vec<u32>,
        skip: bool,
    },
    Plan {
        ids: Vec<u32>,
        pool: String,
        coords: String,
        bytes: Vec<Vec<u32>>,
        parse: bool,
    },
    Spans {
        means: String,
        roles: Vec<u32>,
    },
    Insert {
        ids: Vec<u32>,
        positions: Vec<u32>,
        context: String,
    },
    Rank { ids: Vec<u32>, positions: Vec<u32>, labels: [u32; 2] },
    Lease,
}
fn floats(s: String, rows: usize, cols: usize) -> Result<Tensor> {
    let raw = B64.decode(s)?;
    ensure!(raw.len() == rows * cols * 4, "invalid tensor");
    let v = raw
        .chunks_exact(4)
        .map(|b| f32::from_le_bytes(b.try_into().unwrap()))
        .collect();
    Ok(Tensor::from_vec(v, (rows, cols), &Device::Cpu)?)
}
enum Response {
    Json(Value),
    Tensors(Vec<(&'static str, Tensor)>),
}
impl Response {
    fn write(self, stream: &mut TcpStream) -> Result<()> {
        use std::io::BufWriter;
        let mut writer = BufWriter::with_capacity(64 * 1024, stream);
        match self {
            Self::Json(value) => serde_json::to_writer(&mut writer, &value)?,
            Self::Tensors(fields) => {
                writer.write_all(b"{")?;
                for (index, (key, tensor)) in fields.into_iter().enumerate() {
                    if index != 0 {
                        writer.write_all(b",")?;
                    }
                    serde_json::to_writer(&mut writer, key)?;
                    writer.write_all(b":\"")?;
                    let mut encoder = base64::write::EncoderWriter::new(&mut writer, &B64);
                    // Stream contiguous row tiles. No full-size byte or base64 copy.
                    for first in (0..tensor.dim(0)?).step_by(16) {
                        let rows = tensor.narrow(0, first, (tensor.dim(0)? - first).min(16))?;
                        let values = rows.flatten_all()?.to_vec1::<f32>()?;
                        let bytes: Vec<_> = values.iter().flat_map(|x| x.to_le_bytes()).collect();
                        encoder.write_all(&bytes)?;
                    }
                    encoder.finish()?;
                    drop(encoder);
                    writer.write_all(b"\"")?;
                }
                writer.write_all(b"}")?;
            }
        }
        writer.write_all(b"\n")?;
        writer.flush()?;
        Ok(())
    }
}
fn line(reader: &mut BufReader<TcpStream>, limit: u64) -> Result<Vec<u8>> {
    let mut v = Vec::new();
    reader.take(limit + 1).read_until(b'\n', &mut v)?;
    ensure!(
        v.len() as u64 <= limit && v.pop() == Some(b'\n'),
        "invalid frame"
    );
    Ok(v)
}
fn mac(secret: &[u8], role: &str, nonce: &[u8]) -> Hmac<Sha256> {
    let mut h = Hmac::new_from_slice(secret).unwrap();
    h.update(role.as_bytes());
    h.update(nonce);
    h
}
fn random() -> Result<[u8; 32]> {
    let mut bytes = [0; 32];
    getrandom::getrandom(&mut bytes).map_err(|_| anyhow::anyhow!("entropy unavailable"))?;
    Ok(bytes)
}
fn alive(stream: &TcpStream) -> bool {
    matches!(stream.peek(&mut [0]),Err(e) if e.kind()==std::io::ErrorKind::WouldBlock)
}
struct Assets {
    model: Model,
    tokenizer: tokenizers::Tokenizer,
}

struct Worker<'a> {
    bundle: &'a Path,
    assets: Option<Assets>,
}

impl Worker<'_> {
    fn assets(&mut self) -> Result<&Assets> {
        if self.assets.is_none() {
            let tokenizer = tokenizers::Tokenizer::from_file(self.bundle.join("tokenizer.json"))
                .map_err(anyhow::Error::msg)?;
            let model = Model::load(self.bundle).context("load v13")?;
            self.assets = Some(Assets { model, tokenizer });
        }
        Ok(self.assets.as_ref().expect("assets initialized"))
    }
}

fn handle(
    stream: TcpStream,
    secret: &[u8],
    worker: &mut Worker,
    leases: &mut Vec<TcpStream>,
) -> Result<()> {
    // Accepted sockets can inherit nonblocking mode on macOS and Windows.
    // The handshake uses blocking reads with a timeout on every platform.
    stream.set_nonblocking(false)?;
    stream.set_nodelay(true)?;
    stream.set_read_timeout(Some(Duration::from_secs(3)))?;
    stream.set_write_timeout(Some(Duration::from_secs(10)))?;
    let mut r = BufReader::new(stream);
    let client = B64.decode(line(&mut r, 64)?)?;
    ensure!(client.len() == 32, "invalid challenge");
    let challenge = random()?;
    let mut both = client;
    both.extend(challenge);
    writeln!(
        r.get_mut(),
        "{} {}",
        B64.encode(challenge),
        B64.encode(mac(secret, "server", &both).finalize().into_bytes())
    )?;
    mac(secret, "client", &both).verify_slice(&B64.decode(line(&mut r, 64)?)?)?;
    let request: Request = serde_json::from_slice(&line(&mut r, 24 << 20)?)?;
    r.get_ref().set_nonblocking(true)?;
    let check = || {
        ensure!(alive(r.get_ref()), "cancelled");
        Ok(())
    };
    check()?;
    let response = match request {
        Request::Tokenize { text, special } => {
            let encoded = worker.assets()?.tokenizer
                .encode_char_offsets(text, special)
                .map_err(anyhow::Error::msg)?;
            Response::Json(json!({"ids": encoded.get_ids(), "offsets":encoded.get_offsets()}))
        }
        Request::Decode { ids, skip } => {
            Response::Json(json!({"text":worker.assets()?.tokenizer.decode(&ids,skip).map_err(anyhow::Error::msg)?}))
        }
        Request::Lease => {
            leases.retain(alive);
            ensure!(leases.len() < 128, "too many windows");
            leases.push(r.get_ref().try_clone()?);
            Response::Json(json!({"pid":std::process::id()}))
        }
        Request::Plan {
            ids,
            pool,
            coords,
            bytes,
            parse,
        } => {
            let n = bytes.len();
            ensure!(
                (1..=2048).contains(&n) && (1..=512).contains(&ids.len()),
                "invalid source shape"
            );
            Response::Tensors(worker.assets()?.model.plan(
                &ids,
                floats(pool, n, ids.len())?,
                floats(coords, n, 12)?,
                &bytes,
                parse,
                &check,
            )?)
        }
        Request::Spans { means, roles } => {
            ensure!(roles.len() <= 64, "too many spans");
            if roles.is_empty() {
                Response::Json(json!({"relation":"","modality":"","question":""}))
            } else {
                Response::Tensors(worker.assets()?.model.spans(floats(means, roles.len(), 768)?, &roles, &check)?)
            }
        }
        Request::Rank { ids, positions, labels } => {
            ensure!(!positions.is_empty() && positions.len() <= ids.len() && ids.len() <= 512 &&
                positions.iter().all(|&p| (p as usize) < ids.len()), "invalid ranking shape");
            Response::Json(json!({"scores":worker.assets()?.model.rank(&ids,&positions,&labels,&check)?}))
        }
        Request::Insert {
            ids,
            positions,
            context,
        } => {
            ensure!(
                !positions.is_empty() && positions.len() <= ids.len() && ids.len() <= 512,
                "invalid insertion shape"
            );
            Response::Json(
                json!({"tokens":worker.assets()?.model.insert(&ids,&positions,floats(context,positions.len(),768)?,&check)?}),
            )
        }
    };
    r.get_ref().set_nonblocking(false)?;
    response.write(r.get_mut())?;
    // A cloned lease must use nonblocking peek during the idle sweep.
    r.get_ref().set_nonblocking(true)?;
    Ok(())
}
fn main() -> Result<()> {
    let args: Vec<_> = env::args_os().skip(1).map(PathBuf::from).collect();
    ensure!(
        args.len() == 2,
        "expected bundle and private state directory"
    );
    let state = &args[1];
    let lock = OpenOptions::new()
        .create(true)
        .truncate(false)
        .write(true)
        .open(state.join("owner.lock"))?;
    if let Err(err) = lock.try_lock_exclusive() {
        if err.raw_os_error() == fs2::lock_contended_error().raw_os_error() {
            return Ok(());
        }
        return Err(err.into());
    }
    let listener = TcpListener::bind(("127.0.0.1", 0))?;
    let secret = random()?;
    // A window may lose focus between spawning the worker and opening a lease.
    let mut worker = Worker { bundle: &args[0], assets: None };
    let tmp = state.join("endpoint.new");
    let endpoint = state.join("endpoint.json");
    fs::write(
        &tmp,
        serde_json::to_vec(
            &json!({"port":listener.local_addr()?.port(),"secret":B64.encode(secret),"pid":std::process::id()}),
        )?,
    )?;
    if endpoint.exists() {
        fs::remove_file(&endpoint)?;
    }
    fs::rename(tmp, &endpoint)?;
    listener.set_nonblocking(true)?;
    let mut leases = Vec::new();
    let mut last = Instant::now();
    loop {
        match listener.accept() {
            Ok((stream, _)) => {
                if handle(stream, &secret, &mut worker, &mut leases).is_ok() {
                    last = Instant::now();
                }
            }
            Err(err) if err.kind() == std::io::ErrorKind::WouldBlock => {
                let had_clients = !leases.is_empty();
                leases.retain(alive);
                if had_clients && leases.is_empty() {
                    break;
                }
                if !leases.is_empty() {
                    last = Instant::now();
                }
                if last.elapsed() > Duration::from_secs(3) {
                    break;
                }
                std::thread::sleep(Duration::from_millis(5));
            }
            Err(err) => return Err(err.into()),
        }
    }
    fs::remove_file(endpoint)?;
    Ok(())
}
