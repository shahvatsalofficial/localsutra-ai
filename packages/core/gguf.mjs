// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
//
// Model-file inspection for LocalSutra: bounded GGUF header parser, Ollama manifest resolver, KV cache maths and the
// "exact fit" report. Only the header region of a model file is read, through one bounded file handle. Nothing here
// loads tensor data and nothing runs a model. See limitations in every report: formulas are not compared to llama.cpp.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {assert, number, seal, cleanText, parseBounded, readBounded, hash} from './util.mjs';

// The one error inspectModel throws for a bad model file. Parsers below return error objects instead.
export class ModelFormatError extends Error {
  constructor(code, message) { super(message); this.name = 'ModelFormatError'; this.code = code; }
}

export const LIMITS = Object.freeze({
  maxHeaderBytes: 128 * 1024 * 1024, maxKv: 8192, maxTensors: 65536, maxKeyBytes: 256, maxStringBytes: 1024 * 1024,
  maxArrayLength: 4 * 1024 * 1024, maxNumericArrayKept: 4096, maxDims: 8, maxTensorNameBytes: 256, maxArrayDepth: 2,
  maxManifestBytes: 1024 * 1024, maxSafetensorsHeader: 16 * 1024 * 1024
});
const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER);
const CHUNK = 1024 * 1024;
export const RESERVE_GB = 0.5; // identical to hardware.mjs fitModel

// ggml tensor types: [name, elements per block, bytes per block]. Types not listed make a tensor `unknown`.
export const GGML_TYPES = Object.freeze({
  0: ['F32', 1, 4], 1: ['F16', 1, 2], 2: ['Q4_0', 32, 18], 3: ['Q4_1', 32, 20], 6: ['Q5_0', 32, 22], 7: ['Q5_1', 32, 24],
  8: ['Q8_0', 32, 34], 9: ['Q8_1', 32, 36], 10: ['Q2_K', 256, 84], 11: ['Q3_K', 256, 110], 12: ['Q4_K', 256, 144],
  13: ['Q5_K', 256, 176], 14: ['Q6_K', 256, 210], 15: ['Q8_K', 256, 292], 16: ['IQ2_XXS', 256, 66], 17: ['IQ2_XS', 256, 74],
  18: ['IQ3_XXS', 256, 98], 19: ['IQ1_S', 256, 50], 20: ['IQ4_NL', 32, 18], 21: ['IQ3_S', 256, 110], 22: ['IQ2_S', 256, 82],
  23: ['IQ4_XS', 256, 136], 24: ['I8', 1, 1], 25: ['I16', 1, 2], 26: ['I32', 1, 4], 27: ['I64', 1, 8], 28: ['F64', 1, 8],
  29: ['IQ1_M', 256, 56], 30: ['BF16', 1, 2]
});

// LLAMA_FTYPE values from llama.cpp (general.file_type).
const FILE_TYPES = Object.freeze({
  0: 'F32', 1: 'F16', 2: 'Q4_0', 3: 'Q4_1', 7: 'Q8_0', 8: 'Q5_0', 9: 'Q5_1', 10: 'Q2_K', 11: 'Q3_K_S', 12: 'Q3_K_M', 13: 'Q3_K_L',
  14: 'Q4_K_S', 15: 'Q4_K_M', 16: 'Q5_K_S', 17: 'Q5_K_M', 18: 'Q6_K', 19: 'IQ2_XXS', 20: 'IQ2_XS', 21: 'Q2_K_S', 22: 'IQ3_XS',
  23: 'IQ3_XXS', 24: 'IQ1_S', 25: 'IQ4_NL', 26: 'IQ3_S', 27: 'IQ3_M', 28: 'IQ2_S', 29: 'IQ2_M', 30: 'IQ4_XS', 31: 'IQ1_M', 32: 'BF16'
});

const KV_BYTES = Object.freeze({f16: 2, q8_0: 1.0625, q4_0: 0.5625});
const FIXED_SIZE = {0: 1, 1: 1, 2: 2, 3: 2, 4: 4, 5: 4, 6: 4, 7: 1, 10: 8, 11: 8, 12: 8};
// Architectures whose KV cache is not plain full attention (SSM/recurrent, MLA, sliding window). We refuse to guess.
const UNSUPPORTED_ARCH = new Set(['mamba', 'mamba2', 'rwkv6', 'rwkv6qwen2', 'rwkv7', 'arwkv7', 'jamba', 'falcon-h1', 'granitehybrid', 'nemotron_h', 'lfm2', 'plamo2', 'deepseek2', 'deepseek3', 'minicpm3', 'gemma2', 'gemma3', 'gemma3n', 'cohere2', 'gpt-oss', 'llama4', 'exaone4', 'glm4moe', 'bailingmoe2']);
const UNSUPPORTED_MODEL_TYPE = new Set(['mamba', 'mamba2', 'rwkv', 'jamba', 'falcon_h1', 'deepseek_v2', 'deepseek_v3', 'gemma2', 'gemma3', 'gemma3_text', 'cohere2', 'gpt_oss', 'llama4']);

class Fail extends Error { constructor(code, message) { super(message); this.code = code; } }

// ---------------------------------------------------------------- bounded reader over one file handle
class Reader {
  constructor(source, fileSize, maxBytes) {
    this.source = source; this.fileSize = fileSize; this.limit = Math.min(fileSize, maxBytes); this.maxBytes = maxBytes;
    this.buf = Buffer.alloc(0); this.start = 0; this.pos = 0;
  }
  has(n) { return this.pos >= this.start && this.pos + n <= this.start + this.buf.length; }
  bound(n) {
    if (this.pos + n > this.fileSize) throw new Fail('truncated', 'File ends inside the header');
    if (this.pos + n > this.limit) throw new Fail('header_too_large', `Header exceeds the ${this.maxBytes} byte cap`);
  }
  async fill(n) {
    this.bound(n);
    const want = Math.min(Math.max(CHUNK, n), this.limit - this.pos);
    const buf = Buffer.alloc(want);
    let got = 0;
    while (got < want) {
      const {bytesRead} = await this.source.read(buf, got, want - got, this.pos + got);
      if (!bytesRead) break;
      got += bytesRead;
    }
    if (got < n) throw new Fail('truncated', 'File ends inside the header');
    this.buf = buf.subarray(0, got); this.start = this.pos;
  }
  async take(n) {
    if (!this.has(n)) await this.fill(n);
    const off = this.pos - this.start;
    this.pos += n;
    return this.buf.subarray(off, off + n);
  }
  skip(n) { this.bound(n); this.pos += n; }
  async u8() { return (await this.take(1))[0]; }
  async u32() { return (await this.take(4)).readUInt32LE(0); }
  async u64() { return (await this.take(8)).readBigUInt64LE(0); }
}

const safeInt = (big, what) => { if (big > MAX_SAFE) throw new Fail('integer_overflow', `${what} exceeds the safe integer range`); return Number(big); };
const CONTROL = /[\u0000-\u001f\u007f]/;

async function readString(r, max, what) {
  const len = safeInt(await r.u64(), `${what} length`);
  if (len > max) throw new Fail('string_too_long', `${what} longer than ${max} bytes`);
  return (await r.take(len)).toString('utf8');
}

async function readScalar(r, type) {
  switch (type) {
    case 0: return r.u8();
    case 1: { const v = await r.u8(); return v > 127 ? v - 256 : v; }
    case 2: return (await r.take(2)).readUInt16LE(0);
    case 3: return (await r.take(2)).readInt16LE(0);
    case 4: return r.u32();
    case 5: return (await r.take(4)).readInt32LE(0);
    case 6: return (await r.take(4)).readFloatLE(0);
    case 7: return (await r.u8()) !== 0;
    case 10: { const v = await r.u64(); return v > MAX_SAFE ? null : Number(v); }
    case 11: { const v = (await r.take(8)).readBigInt64LE(0); return v > MAX_SAFE || v < -MAX_SAFE ? null : Number(v); }
    case 12: return (await r.take(8)).readDoubleLE(0);
    default: throw new Fail('unknown_kv_type', `Unknown metadata value type ${type}`);
  }
}

// Reads one metadata value. Arrays are walked (never allocated beyond maxNumericArrayKept).
async function readValue(r, type, keep, depth) {
  if (type === 8) {
    if (keep) return readString(r, LIMITS.maxStringBytes, 'value string');
    const len = safeInt(await r.u64(), 'string length');
    if (len > LIMITS.maxStringBytes) throw new Fail('string_too_long', 'Value string too long');
    r.skip(len);
    return null;
  }
  if (type === 9) {
    if (depth >= LIMITS.maxArrayDepth) throw new Fail('array_too_deep', 'Metadata arrays nest too deeply');
    const elem = await r.u32();
    const len = safeInt(await r.u64(), 'array length');
    if (len > LIMITS.maxArrayLength) throw new Fail('array_too_long', `Array longer than ${LIMITS.maxArrayLength}`);
    if (elem !== 8 && elem !== 9 && FIXED_SIZE[elem] === undefined) throw new Fail('unknown_kv_type', `Unknown array element type ${elem}`);
    if (elem in FIXED_SIZE) {
      const numeric = elem !== 7 && elem !== 12 && elem !== 6;
      if (keep && numeric && len <= LIMITS.maxNumericArrayKept) {
        const values = [];
        for (let i = 0; i < len; i++) values.push(await readScalar(r, elem));
        return {array: true, length: len, values};
      }
      r.skip(len * FIXED_SIZE[elem]);
      return {array: true, length: len, values: null};
    }
    for (let i = 0; i < len; i++) await readValue(r, elem, false, depth + 1);
    return {array: true, length: len, values: null};
  }
  return readScalar(r, type);
}

function tensorSize(type, dims) {
  let nel = 1n;
  for (const d of dims) { nel *= BigInt(d); if (nel > MAX_SAFE) throw new Fail('integer_overflow', 'Tensor element count overflows'); }
  const spec = GGML_TYPES[type];
  if (!spec) return {nel: Number(nel), bytes: null, typeName: `type_${type}`, reason: 'unknown ggml type'};
  const [typeName, block, bytesPerBlock] = spec;
  if (BigInt(dims[0]) % BigInt(block) !== 0n) return {nel: Number(nel), bytes: null, typeName, reason: 'row length is not a multiple of the block size'};
  const bytes = nel / BigInt(block) * BigInt(bytesPerBlock);
  if (bytes > MAX_SAFE) throw new Fail('integer_overflow', 'Tensor byte size overflows');
  return {nel: Number(nel), bytes: Number(bytes), typeName, reason: null};
}

// Total parser: returns {ok:true,...} or {ok:false,error:{code,message}}. `source` = {size, read(buf,off,len,pos)}.
export async function parseGgufHeader(source, opts = {}) {
  const caps = {...LIMITS, ...opts.limits};
  try {
    const size = source.size;
    if (!Number.isSafeInteger(size) || size < 24) throw new Fail('truncated', 'File is too small to be GGUF');
    const r = new Reader(source, size, caps.maxHeaderBytes);
    const magic = await r.take(4);
    if (magic.toString('latin1') !== 'GGUF') throw new Fail('bad_magic', 'Not a GGUF file (magic mismatch)');
    const version = await r.u32();
    if (version !== 2 && version !== 3) {
      const swapped = ((version & 0xff) << 24 | (version & 0xff00) << 8 | (version >>> 8) & 0xff00 | version >>> 24) >>> 0;
      throw new Fail(swapped === 2 || swapped === 3 ? 'big_endian_unsupported' : 'unsupported_version', swapped === 2 || swapped === 3 ? 'Big-endian GGUF is not supported' : `GGUF version ${version} is not supported (2 and 3 only)`);
    }
    const tensorCount = safeInt(await r.u64(), 'tensor count');
    const kvCount = safeInt(await r.u64(), 'metadata count');
    if (tensorCount > caps.maxTensors) throw new Fail('too_many_tensors', `Tensor count ${tensorCount} exceeds ${caps.maxTensors}`);
    if (kvCount > caps.maxKv) throw new Fail('too_many_metadata', `Metadata count ${kvCount} exceeds ${caps.maxKv}`);
    const kv = new Map();
    const arrays = new Map();
    for (let i = 0; i < kvCount; i++) {
      const key = await readString(r, caps.maxKeyBytes, 'metadata key');
      if (!key || CONTROL.test(key)) throw new Fail('bad_key', 'Metadata key is empty or has control characters');
      if (kv.has(key) || arrays.has(key)) throw new Fail('duplicate_key', 'Duplicate metadata key');
      const type = await r.u32();
      const value = await readValue(r, type, true, 0);
      if (value && typeof value === 'object') arrays.set(key, value); else kv.set(key, value);
    }
    let alignment = 32;
    if (kv.has('general.alignment')) {
      alignment = kv.get('general.alignment');
      if (!Number.isInteger(alignment) || alignment < 1 || alignment > 1 << 20 || (alignment & (alignment - 1)) !== 0) throw new Fail('bad_alignment', 'general.alignment must be a power of two up to 1 MiB');
    }
    const tensors = [];
    let total = 0n;
    for (let i = 0; i < tensorCount; i++) {
      const name = await readString(r, caps.maxTensorNameBytes, 'tensor name');
      if (!name || CONTROL.test(name)) throw new Fail('bad_tensor_name', 'Tensor name is empty or has control characters');
      const nd = await r.u32();
      if (nd < 1 || nd > caps.maxDims) throw new Fail('bad_dimensions', `Tensor has ${nd} dimensions`);
      const dims = [];
      for (let d = 0; d < nd; d++) {
        const v = safeInt(await r.u64(), 'tensor dimension');
        if (v < 1) throw new Fail('bad_dimensions', 'Tensor dimension must be at least 1');
        dims.push(v);
      }
      const type = await r.u32();
      const offset = safeInt(await r.u64(), 'tensor offset');
      const sz = tensorSize(type, dims);
      if (sz.bytes != null) total += BigInt(sz.bytes);
      if (total > MAX_SAFE) throw new Fail('integer_overflow', 'Total weight bytes overflow');
      if (sz.bytes != null && !Number.isSafeInteger(offset + sz.bytes)) throw new Fail('integer_overflow', 'Tensor extent overflows');
      tensors.push({name, type, typeName: sz.typeName, dims, elements: sz.nel, bytes: sz.bytes, offset, reason: sz.reason});
    }
    const headerBytes = r.pos;
    const dataStart = Math.ceil(headerBytes / alignment) * alignment;
    const dataBytes = Math.max(0, size - dataStart);
    const outOfBounds = tensors.filter(t => t.bytes != null && t.offset + t.bytes > dataBytes).length;
    return {ok: true, version, tensorCount, kvCount, kv, arrays, tensors, alignment, headerBytes, dataStart, fileSize: size, outOfBounds, weightBytes: Number(total)};
  } catch (e) {
    if (e instanceof Fail) return {ok: false, error: {code: e.code, message: e.message}};
    return {ok: false, error: {code: 'read_failure', message: 'Header could not be read'}};
  }
}

// ---------------------------------------------------------------- file access
async function openSource(file, opts) {
  if (opts.open) return opts.open(file);
  const handle = await fs.open(file, 'r');
  try {
    const st = await handle.stat();
    if (!st.isFile()) throw new ModelFormatError('not_a_file', 'Model path is not a regular file');
    return {size: st.size, read: (b, o, l, p) => handle.read(b, o, l, p), close: () => handle.close()};
  } catch (e) { await handle.close(); throw e; }
}

async function headerSha256(source, bytes) {
  const h = createHash('sha256');
  const buf = Buffer.alloc(Math.min(CHUNK, Math.max(bytes, 1)));
  for (let pos = 0; pos < bytes;) {
    const want = Math.min(buf.length, bytes - pos);
    const {bytesRead} = await source.read(buf, 0, want, pos);
    if (!bytesRead) break;
    h.update(buf.subarray(0, bytesRead));
    pos += bytesRead;
  }
  return h.digest('hex');
}

// ---------------------------------------------------------------- Ollama
const OLLAMA_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const OLLAMA_TAG = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

export function parseOllamaRef(ref) {
  assert(typeof ref === 'string' && ref.length <= 200, 'Ollama reference must be a short string');
  const body = ref.startsWith('ollama:') ? ref.slice(7) : ref;
  const parts = body.split(':');
  assert(parts.length <= 2, 'Ollama reference must be name or name:tag');
  const name = parts[0], tag = parts[1] ?? 'latest';
  assert(OLLAMA_NAME.test(name) && !name.includes('..'), 'Invalid Ollama model name');
  assert(OLLAMA_TAG.test(tag) && !tag.includes('..'), 'Invalid Ollama tag');
  return {name, tag};
}

export async function resolveOllamaBlob(ref, opts = {}) {
  const {name, tag} = parseOllamaRef(ref);
  const env = opts.env ?? process.env;
  const dir = path.resolve(opts.ollamaDir ?? env.OLLAMA_MODELS ?? path.join((opts.homedir ?? os.homedir)(), '.ollama', 'models'));
  const manifestFile = path.join(dir, 'manifests', 'registry.ollama.ai', 'library', name, tag);
  let manifest;
  try {
    const text = await (opts.readFile ?? readBounded)(manifestFile, LIMITS.maxManifestBytes);
    manifest = parseBounded(text);
  } catch (e) {
    if (e?.code === 'ENOENT') throw new ModelFormatError('ollama_not_found', `Ollama manifest for ${name}:${tag} was not found`);
    throw new ModelFormatError('ollama_manifest_invalid', 'Ollama manifest could not be read as bounded JSON');
  }
  const layer = Array.isArray(manifest?.layers) ? manifest.layers.find(l => l && l.mediaType === 'application/vnd.ollama.image.model') : null;
  if (!layer) throw new ModelFormatError('ollama_no_model_layer', 'Ollama manifest has no model layer');
  const m = typeof layer.digest === 'string' ? /^sha256:([0-9a-f]{64})$/.exec(layer.digest) : null;
  if (!m) throw new ModelFormatError('ollama_bad_digest', 'Model layer digest is not sha256:<64 hex>');
  return {name, tag, digest: layer.digest, blob: path.join(dir, 'blobs', `sha256-${m[1]}`), layerSize: Number.isSafeInteger(layer.size) ? layer.size : null};
}

// ---------------------------------------------------------------- model info
const num = (v, min = 0, max = 1e9) => (typeof v === 'number' && Number.isFinite(v) && Number.isInteger(v) && v >= min && v <= max ? v : null);
const quantNameOf = (t) => t;

function kvInt(parsed, key, min, max) {
  return parsed.kv.has(key) ? num(parsed.kv.get(key), min, max) : null;
}
// A metadata integer that may also be a per-layer array.
function kvIntOrArray(parsed, key, layers) {
  if (parsed.arrays.has(key)) {
    const a = parsed.arrays.get(key);
    if (!a.values || a.values.length !== layers || !a.values.every(v => num(v, 0, 1e6) !== null)) return {invalid: true};
    return {array: a.values};
  }
  const v = kvInt(parsed, key, 0, 1e6);
  return v == null ? null : {scalar: v};
}

const EXPERT_TENSOR = /\.ffn_[a-z_]*exps\./;

function summariseTensors(tensors) {
  const types = {}, unknown = [];
  let expertBytes = 0, nonExpertBytes = 0, expertTensors = 0, params = 0, embeddingBytes = null, outputBytes = null;
  for (const t of tensors) {
    params += t.elements;
    const k = t.typeName;
    types[k] ??= {tensors: 0, bytes: 0};
    types[k].tensors += 1;
    if (t.bytes == null) { unknown.push(t); continue; }
    types[k].bytes += t.bytes;
    if (EXPERT_TENSOR.test(t.name)) { expertBytes += t.bytes; expertTensors += 1; } else nonExpertBytes += t.bytes;
    if (t.name === 'token_embd.weight') embeddingBytes = t.bytes;
    if (t.name === 'output.weight') outputBytes = t.bytes;
  }
  return {types, unknown, expertBytes, nonExpertBytes, expertTensors, params, embeddingBytes, outputBytes};
}

function kvModelFor(arch, layers, headCount, headCountKv, keyLength, valueLength, emb, ctx, hasSsm, hasMla, slidingWindow) {
  if (UNSUPPORTED_ARCH.has(arch) || hasSsm || hasMla || (slidingWindow != null && slidingWindow > 0 && (ctx == null || slidingWindow < ctx))) {
    return {kvModel: 'unsupported_architecture', reason: 'Recurrent/SSM, MLA or sliding-window attention: KV cache size is not modelled, so it is reported unknown rather than wrong'};
  }
  if (layers == null || headCountKv == null) return {kvModel: 'insufficient_metadata', reason: 'Layer count or KV head count missing from the file'};
  let kDim = keyLength, vDim = valueLength;
  if (kDim == null || vDim == null) {
    if (headCount?.scalar > 0 && emb != null && emb % headCount.scalar === 0) { kDim ??= emb / headCount.scalar; vDim ??= emb / headCount.scalar; }
    else return {kvModel: 'insufficient_metadata', reason: 'Head dimension cannot be derived from the file'};
  }
  return {kvModel: 'standard_attention', reason: null, keyDim: kDim, valueDim: vDim};
}

export function buildGgufInfo(parsed, {source, sha256}) {
  const arch = parsed.kv.get('general.architecture');
  if (typeof arch !== 'string' || !/^[a-z0-9_.-]{1,64}$/.test(arch)) throw new ModelFormatError('bad_architecture', 'general.architecture is missing or malformed');
  const k = s => `${arch}.${s}`;
  const layers = kvInt(parsed, k('block_count'), 1, 100000);
  const embeddingLength = kvInt(parsed, k('embedding_length'), 1, 1e7);
  const contextLength = kvInt(parsed, k('context_length'), 1, 1e9);
  const headCount = layers ? kvIntOrArray(parsed, k('attention.head_count'), layers) : null;
  let headCountKv = layers ? kvIntOrArray(parsed, k('attention.head_count_kv'), layers) : null;
  let kvSource = 'file';
  if (!headCountKv && headCount && !headCount.invalid) { headCountKv = headCount; kvSource = 'defaulted_to_head_count'; }
  const keyLength = kvInt(parsed, k('attention.key_length'), 1, 1e6);
  const valueLength = kvInt(parsed, k('attention.value_length'), 1, 1e6);
  const experts = kvInt(parsed, k('expert_count'), 0, 100000);
  const expertsUsed = kvInt(parsed, k('expert_used_count'), 0, 100000);
  const ffn = layers ? kvIntOrArray(parsed, k('feed_forward_length'), layers) : null;
  const sliding = kvInt(parsed, k('attention.sliding_window'), 0, 1e9);
  const hasSsm = [...parsed.kv.keys(), ...parsed.arrays.keys()].some(x => x.startsWith(`${arch}.ssm.`) || x.startsWith(`${arch}.wkv.`));
  const hasMla = parsed.kv.has(k('attention.kv_lora_rank'));
  const km = kvModelFor(arch, layers, headCount, headCountKv?.invalid ? null : headCountKv, keyLength, valueLength, embeddingLength, contextLength, hasSsm, hasMla, sliding);
  const ts = summariseTensors(parsed.tensors);
  const partial = ts.unknown.length > 0;
  const weightBytes = parsed.weightBytes;
  const isMoe = experts != null && experts > 1;
  let activeWeightBytes = null, activeNote;
  if (partial) activeNote = 'unknown tensor types: active bytes not computed';
  else if (!isMoe) { activeWeightBytes = weightBytes; activeNote = 'dense: every weight is read per token'; }
  else if (ts.expertTensors === 0 || expertsUsed == null || expertsUsed < 1 || expertsUsed > experts) activeNote = 'expert metadata or ffn_*_exps tensors missing: active bytes not computed';
  else { activeWeightBytes = Math.ceil(ts.nonExpertBytes + ts.expertBytes * expertsUsed / experts); activeNote = 'MoE: non-expert tensors + (used/experts) x expert tensors'; }
  const ftype = parsed.kv.get('general.file_type');
  let quantisation = null, quantisationSource = 'unknown';
  if (Number.isInteger(ftype) && FILE_TYPES[ftype]) { quantisation = FILE_TYPES[ftype]; quantisationSource = 'general.file_type'; }
  else {
    const dom = Object.entries(ts.types).filter(([, v]) => v.bytes > 0).sort((a, b) => b[1].bytes - a[1].bytes)[0];
    if (dom) { quantisation = quantNameOf(dom[0]); quantisationSource = 'dominant tensor type by bytes (inferred)'; }
  }
  const tokens = parsed.arrays.get('tokenizer.ggml.tokens');
  const strKv = key => (typeof parsed.kv.get(key) === 'string' ? parsed.kv.get(key) : null);
  const tmpl = strKv('tokenizer.chat_template');
  const tokenizerModel = strKv('tokenizer.ggml.model');
  const tokenizer = tokenizerModel || tokens ? {model: tokenizerModel ? cleanText(tokenizerModel, 64) : null, tokens: tokens ? tokens.length : null, bos: kvInt(parsed, 'tokenizer.ggml.bos_token_id', 0, 1e9), eos: kvInt(parsed, 'tokenizer.ggml.eos_token_id', 0, 1e9)} : null;
  const headDim = km.kvModel === 'standard_attention' && km.keyDim === km.valueDim ? km.keyDim : (km.keyDim ?? null);
  const info = {
    schema: 'localsutra.model.v1', format: 'gguf', architecture: arch, name: strKv('general.name') ? cleanText(strKv('general.name'), 120) : null,
    ggufVersion: parsed.version, layers, embeddingLength,
    headCount: headCount && !headCount.invalid ? (headCount.scalar ?? headCount.array) : null,
    headCountKv: headCountKv && !headCountKv.invalid ? (headCountKv.scalar ?? headCountKv.array) : null,
    headCountKvSource: headCountKv && !headCountKv.invalid ? kvSource : 'unknown',
    headDim, keyLength: km.keyDim ?? null, valueLength: km.valueDim ?? null,
    feedForwardLength: ffn && !ffn.invalid ? (ffn.scalar ?? Math.max(...ffn.array)) : null,
    vocabSize: tokens ? tokens.length : kvInt(parsed, k('vocab_size'), 1, 1e8),
    contextLength, quantisation, quantisationSource, quantBitsPerWeightEffective: !partial && ts.params > 0 ? weightBytes * 8 / ts.params : null,
    experts, expertsUsed, parameters: ts.params, weightBytes, weightBytesPartial: partial, unknownTensors: ts.unknown.length,
    activeWeightBytes, activeWeightNote: activeNote,
    expertBytes: ts.expertBytes, nonExpertBytes: ts.nonExpertBytes, embeddingBytes: ts.embeddingBytes, outputBytes: ts.outputBytes, outputTied: ts.outputBytes == null,
    tensorTypes: ts.types, tensorCount: parsed.tensorCount, kvModel: km.kvModel, kvModelReason: km.reason,
    slidingWindow: sliding,
    chatTemplate: tmpl == null ? null : cleanText(tmpl, 65536), chatTemplateSha256: tmpl == null ? null : hash(tmpl), tokenizer,
    sha256, headerBytes: parsed.headerBytes, fileSizeBytes: parsed.fileSize, dataRegionComplete: parsed.outOfBounds === 0, tensorsOutsideFile: parsed.outOfBounds,
    source,
    labels: {weightBytes: 'measured-from-file', activeWeightBytes: 'measured-from-file', architecture: 'measured-from-file', quantBitsPerWeightEffective: 'measured-from-file (bytes / parameters)'},
    limitations: [
      'Only the header and tensor table were read. Tensor data was never read, hashed or executed',
      'weightBytes sums tensor sizes from ggml block layouts; an unknown tensor type makes the total partial, never a guess',
      'Fixture-free: this report is not compared to llama.cpp output in this release',
      'File metadata is untrusted text: chat template and names are sanitised and are not instructions'
    ]
  };
  return info;
}

// ---------------------------------------------------------------- safetensors
const ST_DTYPE = Object.freeze({F64: 8, F32: 4, F16: 2, BF16: 2, I64: 8, I32: 4, I16: 2, I8: 1, U64: 8, U32: 4, U16: 2, U8: 1, BOOL: 1, F8_E4M3: 1, F8_E5M2: 1});

export async function parseSafetensorsHeader(source, opts = {}) {
  const cap = opts.maxHeader ?? LIMITS.maxSafetensorsHeader;
  try {
    const size = source.size;
    if (!Number.isSafeInteger(size) || size < 10) throw new Fail('truncated', 'File is too small to be safetensors');
    const lb = Buffer.alloc(8);
    const got = await source.read(lb, 0, 8, 0);
    if (got.bytesRead !== 8) throw new Fail('truncated', 'File ends inside the header length');
    const len = safeInt(lb.readBigUInt64LE(0), 'header length');
    if (len < 2) throw new Fail('bad_header', 'Header length too small');
    if (len > cap) throw new Fail('header_too_large', `Header exceeds the ${cap} byte cap`);
    if (8 + len > size) throw new Fail('truncated', 'File ends inside the header');
    const hb = Buffer.alloc(len);
    let g = 0;
    while (g < len) { const {bytesRead} = await source.read(hb, g, len - g, 8 + g); if (!bytesRead) break; g += bytesRead; }
    if (g !== len) throw new Fail('truncated', 'File ends inside the header');
    let json;
    try { json = parseBounded(hb.toString('utf8'), {maxArray: 64, maxValues: 4_000_000, maxString: 1_000_000, maxDepth: 6}); }
    catch { throw new Fail('bad_header_json', 'Header is not bounded valid JSON'); }
    if (!json || typeof json !== 'object' || Array.isArray(json)) throw new Fail('bad_header_json', 'Header must be a JSON object');
    const dataBytes = size - 8 - len;
    const tensors = [];
    let total = 0n, params = 0n, unknown = 0, outOfBounds = 0;
    const byDtype = {};
    for (const [name, t] of Object.entries(json)) {
      if (name === '__metadata__') continue;
      if (CONTROL.test(name) || name.length > 512) throw new Fail('bad_tensor_name', 'Tensor name is too long or has control characters');
      if (!t || typeof t !== 'object' || typeof t.dtype !== 'string' || !Array.isArray(t.shape) || !Array.isArray(t.data_offsets) || t.data_offsets.length !== 2) throw new Fail('bad_tensor', 'Tensor entry is malformed');
      if (t.shape.length > 16 || !t.shape.every(d => Number.isSafeInteger(d) && d >= 0)) throw new Fail('bad_dimensions', 'Tensor shape is invalid');
      const [b, e] = t.data_offsets;
      if (!Number.isSafeInteger(b) || !Number.isSafeInteger(e) || b < 0 || e < b) throw new Fail('bad_offsets', 'Tensor offsets are invalid');
      let nel = 1n;
      for (const d of t.shape) { nel *= BigInt(d); if (nel > MAX_SAFE) throw new Fail('integer_overflow', 'Tensor element count overflows'); }
      const dsize = ST_DTYPE[t.dtype];
      if (dsize === undefined) unknown += 1;
      else if (nel * BigInt(dsize) !== BigInt(e - b)) throw new Fail('size_mismatch', 'Tensor byte range does not match dtype and shape');
      if (e > dataBytes) outOfBounds += 1;
      total += BigInt(e - b); params += nel;
      if (total > MAX_SAFE) throw new Fail('integer_overflow', 'Total bytes overflow');
      byDtype[t.dtype] ??= {tensors: 0, bytes: 0};
      byDtype[t.dtype].tensors += 1; byDtype[t.dtype].bytes += e - b;
      tensors.push({name, dtype: t.dtype, shape: t.shape, bytes: e - b, elements: Number(nel)});
    }
    return {ok: true, headerLength: len, headerBytes: 8 + len, fileSize: size, tensors, byDtype, totalBytes: Number(total), parameters: Number(params), unknownDtypes: unknown, outOfBounds, metadata: json.__metadata__ && typeof json.__metadata__ === 'object' ? json.__metadata__ : null};
  } catch (e) {
    if (e instanceof Fail) return {ok: false, error: {code: e.code, message: e.message}};
    return {ok: false, error: {code: 'read_failure', message: 'Header could not be read'}};
  }
}

function configInfo(cfg) {
  const get = (k, min, max) => (cfg && Object.hasOwn(cfg, k) ? num(cfg[k], min, max) : null);
  const heads = get('num_attention_heads', 1, 100000), hidden = get('hidden_size', 1, 1e7);
  const kvHeads = get('num_key_value_heads', 1, 100000) ?? heads;
  const modelType = cfg && typeof cfg.model_type === 'string' && /^[a-z0-9_.-]{1,64}$/.test(cfg.model_type) ? cfg.model_type : null;
  return {
    modelType, layers: get('num_hidden_layers', 1, 100000), hidden, heads, kvHeads, headDim: get('head_dim', 1, 1e6) ?? (heads && hidden && hidden % heads === 0 ? hidden / heads : null),
    contextLength: get('max_position_embeddings', 1, 1e9), experts: get('num_local_experts', 0, 1e5) ?? get('num_experts', 0, 1e5) ?? get('n_routed_experts', 0, 1e5), expertsUsed: get('num_experts_per_tok', 0, 1e5),
    ffn: get('intermediate_size', 1, 1e8), vocab: get('vocab_size', 1, 1e8), sliding: cfg && cfg.use_sliding_window === true ? 1 : (get('sliding_window', 1, 1e9)), mla: cfg ? Object.hasOwn(cfg, 'kv_lora_rank') : false
  };
}

export function buildSafetensorsInfo(parsed, {source, sha256, config}) {
  const c = configInfo(config);
  const unsupported = c.modelType && UNSUPPORTED_MODEL_TYPE.has(c.modelType) || c.mla || (c.sliding != null && c.sliding > 0 && (c.contextLength == null || c.sliding < c.contextLength));
  const standard = !unsupported && c.layers != null && c.kvHeads != null && c.headDim != null;
  const isMoe = c.experts != null && c.experts > 1;
  const expertBytes = parsed.tensors.filter(t => /\.experts\./.test(t.name)).reduce((a, t) => a + t.bytes, 0);
  const partial = parsed.unknownDtypes > 0;
  let active = null, note;
  if (partial) note = 'unknown dtypes: active bytes not computed';
  else if (!isMoe && expertBytes === 0) { active = parsed.totalBytes; note = 'dense: every weight is read per token'; }
  else if (isMoe && c.expertsUsed >= 1 && c.expertsUsed <= c.experts && expertBytes > 0) { active = Math.ceil(parsed.totalBytes - expertBytes + expertBytes * c.expertsUsed / c.experts); note = 'MoE: non-expert tensors + (used/experts) x expert tensors'; }
  else note = 'expert layout could not be determined (config.json with expert counts needed)';
  const dom = Object.entries(parsed.byDtype).sort((a, b) => b[1].bytes - a[1].bytes)[0];
  return {
    schema: 'localsutra.model.v1', format: 'safetensors', architecture: c.modelType, name: null, layers: c.layers, embeddingLength: c.hidden,
    headCount: c.heads, headCountKv: c.heads ? c.kvHeads : null, headCountKvSource: config ? (config.num_key_value_heads != null ? 'config.json' : 'defaulted_to_head_count') : 'unknown',
    headDim: c.headDim, keyLength: c.headDim, valueLength: c.headDim, feedForwardLength: c.ffn, vocabSize: c.vocab, contextLength: c.contextLength,
    quantisation: dom ? dom[0] : null, quantisationSource: 'dominant dtype by bytes (inferred)',
    quantBitsPerWeightEffective: !partial && parsed.parameters > 0 ? parsed.totalBytes * 8 / parsed.parameters : null,
    experts: c.experts, expertsUsed: c.expertsUsed, parameters: parsed.parameters, weightBytes: parsed.totalBytes, weightBytesPartial: partial, unknownTensors: parsed.unknownDtypes,
    activeWeightBytes: active, activeWeightNote: note, expertBytes, nonExpertBytes: parsed.totalBytes - expertBytes, embeddingBytes: null, outputBytes: null, outputTied: false,
    tensorTypes: parsed.byDtype, tensorCount: parsed.tensors.length,
    kvModel: unsupported ? 'unsupported_architecture' : standard ? 'standard_attention' : 'insufficient_metadata',
    kvModelReason: unsupported ? 'Recurrent/SSM, MLA or sliding-window attention: KV cache size is not modelled' : standard ? null : 'config.json (passed explicitly with --config) is needed for layers and heads',
    slidingWindow: c.sliding, chatTemplate: null, chatTemplateSha256: null, tokenizer: null, sha256, headerBytes: parsed.headerBytes, fileSizeBytes: parsed.fileSize,
    dataRegionComplete: parsed.outOfBounds === 0, tensorsOutsideFile: parsed.outOfBounds, source,
    labels: {weightBytes: 'measured-from-file', activeWeightBytes: 'measured-from-file', architecture: config ? 'user-supplied config.json' : 'unknown', quantBitsPerWeightEffective: 'measured-from-file (bytes / parameters)'},
    limitations: [
      'Only the safetensors header was read. Tensor data was never read or executed',
      'safetensors has no tokenizer, context length or layer metadata: those come only from an explicitly passed config.json, otherwise unknown',
      'Sharded checkpoints: this file alone is one shard, so weightBytes covers this file only',
      'Not compared to llama.cpp output in this release'
    ]
  };
}

// ---------------------------------------------------------------- inspectModel
function displayName(file) { return cleanText(path.basename(file), 120); }

// target: path to .gguf / .safetensors, or "ollama:<name[:tag]>".
// opts: {ollamaDir, env, homedir, readFile(file,max)->text, open(file)->{size,read,close}, config (object), configPath (file), limits}
export async function inspectModel(target, opts = {}) {
  assert(typeof target === 'string' && target.length > 0 && target.length < 1024 && !target.includes('\0'), 'Model target must be a short path or ollama:<name>');
  let file = target, src;
  if (target.startsWith('ollama:')) {
    const r = await resolveOllamaBlob(target, opts);
    file = r.blob;
    src = {kind: 'ollama', ref: `ollama:${r.name}:${r.tag}`, digest: r.digest, layerSizeBytes: r.layerSize};
  } else src = {kind: 'file', fileName: displayName(target)};
  const source = await openSource(file, opts);
  try {
    const head = Buffer.alloc(8);
    const g = await source.read(head, 0, 8, 0);
    const isGguf = g.bytesRead >= 4 && head.toString('latin1', 0, 4) === 'GGUF';
    const lower = file.toLowerCase();
    if (!isGguf && lower.endsWith('.safetensors')) {
      const parsed = await parseSafetensorsHeader(source, {maxHeader: opts.limits?.maxSafetensorsHeader});
      if (!parsed.ok) throw new ModelFormatError(parsed.error.code, parsed.error.message);
      let config = opts.config ?? null;
      if (!config && opts.configPath) config = parseBounded(await readBounded(opts.configPath, 2_000_000));
      if (config != null && (typeof config !== 'object' || Array.isArray(config))) throw new ModelFormatError('bad_config', 'config must be a JSON object');
      const sha256 = await headerSha256(source, parsed.headerBytes);
      return seal(buildSafetensorsInfo(parsed, {source: src, sha256, config}));
    }
    if (!isGguf && !lower.endsWith('.gguf') && src.kind === 'file') throw new ModelFormatError('unknown_format', 'Expected a .gguf or .safetensors file');
    const parsed = await parseGgufHeader(source, {limits: opts.limits});
    if (!parsed.ok) throw new ModelFormatError(parsed.error.code, parsed.error.message);
    const sha256 = await headerSha256(source, parsed.headerBytes);
    const info = buildGgufInfo(parsed, {source: src, sha256});
    if (src.kind === 'ollama' && src.layerSizeBytes != null && src.layerSizeBytes !== parsed.fileSize) info.limitations.push('Manifest layer size differs from the blob file size');
    return seal(info);
  } finally { await source.close?.(); }
}

// ---------------------------------------------------------------- KV cache
// bytes/token = sum over layers of kvHeads_l * (keyDim + valueDim) * bytesPerElement. For equal K/V dims this is
// 2 * layers * kvHeads * headDim * bytes. Returns null when the architecture is not modelled or metadata is missing.
export function kvCacheBytes(info, contextTokens, kvQuant = 'f16') {
  assert(info && typeof info === 'object', 'Model info required');
  assert(Object.hasOwn(KV_BYTES, kvQuant), 'kvQuant must be f16, q8_0 or q4_0');
  number(contextTokens, 'contextTokens', 0, 1e9);
  const perToken = kvBytesPerToken(info, kvQuant);
  return perToken == null ? null : Math.ceil(perToken * Math.floor(contextTokens));
}

export function kvBytesPerToken(info, kvQuant = 'f16') {
  if (info.kvModel !== 'standard_attention' || !Number.isInteger(info.layers)) return null;
  const kv = info.headCountKv;
  let headsSum;
  if (Array.isArray(kv)) { if (kv.length !== info.layers) return null; headsSum = kv.reduce((a, b) => a + b, 0); }
  else if (Number.isInteger(kv)) headsSum = kv * info.layers;
  else return null;
  const kDim = info.keyLength ?? info.headDim, vDim = info.valueLength ?? info.headDim;
  if (!Number.isInteger(kDim) || !Number.isInteger(vDim)) return null;
  return headsSum * (kDim + vDim) * KV_BYTES[kvQuant];
}

// ---------------------------------------------------------------- compute buffer (estimated)
export const COMPUTE_FORMULA = 'activations = ubatch x (2 x embedding + ffn) x 4 B; attention scores (no flash attention) = heads x ubatch x context x 4 B; logits = vocab x 4 B; likely = activations + scores + logits; low = 0.5 x (activations + scores) + logits; high = 1.5 x (activations + scores) + logits x ubatch';

export function computeBufferBytes(info, contextTokens, {flashAttention = false, ubatch = 512} = {}) {
  const emb = info.embeddingLength;
  if (!Number.isInteger(emb)) return null;
  const heads = Array.isArray(info.headCount) ? Math.max(...info.headCount) : info.headCount;
  if (!flashAttention && !Number.isInteger(heads)) return null;
  const ub = Math.min(ubatch, Math.max(1, contextTokens));
  const ffn = Number.isInteger(info.feedForwardLength) ? info.feedForwardLength : 4 * emb;
  const act = ub * (2 * emb + ffn) * 4;
  const scores = flashAttention ? 0 : heads * ub * contextTokens * 4;
  const vocab = Number.isInteger(info.vocabSize) ? info.vocabSize : 0;
  const base = act + scores;
  return {likely: Math.ceil(base + vocab * 4), low: Math.ceil(0.5 * base + vocab * 4), high: Math.ceil(1.5 * base + vocab * 4 * ub), vocabKnown: vocab > 0, ffnAssumed: !Number.isInteger(info.feedForwardLength)};
}

// ---------------------------------------------------------------- exact fit
const GB = b => (b == null ? null : b / 1e9);
const CONTEXT_TABLE = [4096, 8192, 16384, 32768, 131072];

function categorise(usableGB, likelyGB, worstGB) {
  if (likelyGB == null || worstGB == null) return 'unknown';
  return usableGB >= worstGB ? 'fits_comfortably' : usableGB >= likelyGB ? 'tight' : 'does_not_fit';
}

function totalsAt(info, ctx, kvQuant, flash, ubatch) {
  const kv = kvCacheBytes(info, ctx, kvQuant);
  const cb = computeBufferBytes(info, ctx, {flashAttention: flash, ubatch});
  if (info.weightBytesPartial || kv == null || cb == null) return {kv, cb, likely: null, worst: null, best: null};
  const w = info.weightBytes;
  return {kv, cb, best: w + kv + cb.low, likely: w + kv + cb.likely, worst: w + kv + cb.high};
}

export function exactFit(info, hardware, opts = {}) {
  assert(info && info.schema === 'localsutra.model.v1', 'Model info (localsutra.model.v1) required');
  const contextTokens = number(opts.contextTokens ?? 4096, 'contextTokens', 1, 16777216);
  const kvQuant = opts.kvQuant ?? 'f16';
  assert(Object.hasOwn(KV_BYTES, kvQuant), 'kvQuant must be f16, q8_0 or q4_0');
  const flash = Boolean(opts.flashAttention);
  const ubatch = number(opts.ubatch ?? 512, 'ubatch', 1, 65536);
  const ram = number(hardware?.profile?.ramBytes, 'ramBytes', 1, 16e12);
  const free = number(hardware.profile.freeRamBytes, 'freeRamBytes', 0, ram);
  const usable = Math.max(0, free / 1e9 - RESERVE_GB);
  const gpu = hardware.profile.gpu ?? {status: 'unknown'};
  const freeVramGB = gpu.status === 'detected' && Number.isFinite(gpu.freeVramBytes) && gpu.freeVramBytes > 0 ? gpu.freeVramBytes / 1e9 : null;
  const trained = Number.isInteger(info.contextLength) ? info.contextLength : null;

  const evaluate = ctx => {
    const t = totalsAt(info, ctx, kvQuant, flash, ubatch);
    const likely = GB(t.likely), worst = GB(t.worst);
    const vram = freeVramGB == null || likely == null ? {status: 'not_evaluated', reason: freeVramGB == null ? `GPU status is ${gpu.status ?? 'unknown'} or free VRAM not reported` : 'memory total unknown'}
      : {status: 'evaluated', category: freeVramGB >= worst ? 'fits_vram' : 'exceeds_single_gpu_vram'};
    return {t, likely, worst, category: categorise(usable, likely, worst), vram, fitsLikelyRam: likely != null && usable >= likely, fitsLikelyVram: vram.status === 'evaluated' && freeVramGB >= likely};
  };

  const main = evaluate(contextTokens);
  const cap = trained ?? 131072;
  const search = pred => {
    if (!pred(1)) return 0;
    let lo = 1, hi = cap;
    if (pred(hi)) return hi;
    while (hi - lo > 1) { const mid = Math.floor((lo + hi) / 2); if (pred(mid)) lo = mid; else hi = mid; }
    return lo;
  };
  const known = main.likely != null;
  const maxRam = known ? search(c => evaluate(c).fitsLikelyRam) : null;
  const maxVram = known && freeVramGB != null ? search(c => evaluate(c).fitsLikelyVram) : null;

  const table = CONTEXT_TABLE.map(ctx => {
    const e = evaluate(ctx);
    const over = trained != null && ctx > trained;
    return {
      contextTokens: ctx, status: over ? 'exceeds_trained_context' : 'within_trained_context', fitCategory: over ? 'exceeds_trained_context' : e.category,
      memoryOnlyCategory: e.category, kvCacheGB: GB(e.t.kv), computeBufferGB: e.t.cb ? GB(e.t.cb.likely) : null, requiredGB: {low: GB(e.t.best), likely: e.likely, high: e.worst}, vram: e.vram
    };
  });

  const kvPerToken = kvBytesPerToken(info, kvQuant);
  const kvFormula = kvPerToken == null ? null : `2-part cache: sum over ${info.layers} layers of kvHeads x (keyDim + valueDim) x ${KV_BYTES[kvQuant]} B/element x contextTokens`;
  const assumptions = [
    'Weights are the exact sum of tensor sizes from the file header (measured-from-file); runtime may keep extra copies (for example mmap page cache, CPU/GPU split)',
    `KV cache = ${kvFormula ?? 'unknown for this model'} with element sizes f16=2, q8_0=1.0625, q4_0=0.5625 bytes`,
    `Compute buffer is estimated: ${COMPUTE_FORMULA}. ubatch=${ubatch}. The range is a stated assumption, not a measured band`,
    `Fit uses free RAM minus a ${RESERVE_GB} GB reserve. fits_comfortably: usable >= high; tight: usable >= likely; does_not_fit otherwise. Same thresholds as the fit command`,
    'Embedding and output tensors are part of weights (shown separately for information, not added twice)',
    'maxContextThatFits = largest context where usable memory >= likely total, capped at the trained context length (or 131072 when the file does not state it)'
  ];
  if (kvQuant !== 'f16' && !flash) assumptions.push('llama.cpp needs flash attention for a quantised V cache; without --flash-attention a q8_0/q4_0 KV setting may not be accepted by the runtime');
  if (main.t.cb?.ffnAssumed) assumptions.push('feed_forward_length missing in file: 4 x embedding assumed for activations');
  if (main.t.cb && !main.t.cb.vocabKnown) assumptions.push('vocabulary size missing in file: logits buffer taken as 0');
  const limitations = [
    'Not compared to llama.cpp output in this release: no tolerance against a real llama.cpp run is claimed',
    'KV cache and compute buffer are estimates from formulas; only the weight bytes are read from the file',
    'Sliding-window, SSM/recurrent and MLA architectures are reported unknown (kvModel unsupported_architecture) instead of guessed',
    'Single-device estimate: partial offload, multi-GPU, mmap behaviour, runtime fixed overhead and swap are not modelled',
    'A fit estimate is not a load, speed or quality guarantee. Speed is unknown'
  ];
  if (info.weightBytesPartial) limitations.push(`${info.unknownTensors} tensor(s) have an unknown type, so weights are partial and the fit stays unknown`);
  if (info.dataRegionComplete === false) limitations.push('The file is shorter than its tensor table says: it may be an incomplete download');

  const embOut = (info.embeddingBytes ?? 0) + (info.outputBytes ?? 0);
  return seal({
    schema: 'localsutra.exactfit.v1',
    inputs: {profileSource: opts.profileSource ?? 'supplied profile', profileSha256: opts.profileSha256 ?? null, contextTokens, kvQuant, flashAttention: flash, ubatch, modelSha256: info.sha256 ?? null},
    model: {format: info.format, architecture: info.architecture ?? null, quantisation: info.quantisation ?? null, layers: info.layers ?? null, experts: info.experts ?? null, expertsUsed: info.expertsUsed ?? null, contextLength: trained, kvModel: info.kvModel, source: info.source ?? null},
    memory: {
      weights: {bytes: info.weightBytes, gb: GB(info.weightBytes), label: 'measured-from-file', partial: Boolean(info.weightBytesPartial)},
      activeWeights: {bytes: info.activeWeightBytes ?? null, gb: GB(info.activeWeightBytes ?? null), label: 'measured-from-file', note: info.activeWeightNote ?? null},
      kvCache: {bytes: main.t.kv, gb: GB(main.t.kv), label: 'estimated', formula: kvFormula, bytesPerToken: kvPerToken},
      computeBuffer: main.t.cb ? {likelyGB: GB(main.t.cb.likely), rangeGB: {low: GB(main.t.cb.low), high: GB(main.t.cb.high)}, label: 'estimated', formula: COMPUTE_FORMULA} : {likelyGB: null, rangeGB: null, label: 'unknown', formula: COMPUTE_FORMULA},
      embeddingOutputOverhead: {bytes: embOut, gb: GB(embOut), label: 'measured-from-file', includedInWeights: true, outputTied: Boolean(info.outputTied)},
      totalGB: {low: GB(main.t.best), likely: main.likely, high: main.worst, label: 'weights measured + KV estimated + compute estimated'}
    },
    hardware: {freeRamGB: free / 1e9, usableRamGB: usable, reserveGB: RESERVE_GB, gpuStatus: gpu.status ?? 'unknown', freeVramGB},
    fit: {
      fitCategory: main.category, vram: main.vram, kind: 'formula_estimate_not_measured',
      maxContextThatFits: {tokens: maxRam, limit: trained != null ? 'trained_context_length' : 'default_cap_131072', cappedAtLimit: maxRam != null && maxRam === cap, label: 'estimated', vramTokens: maxVram, reason: known ? null : 'weights, KV or compute inputs unknown'},
      table
    },
    tolerance: 'not compared to llama.cpp output in this release',
    assumptions, limitations
  });
}
