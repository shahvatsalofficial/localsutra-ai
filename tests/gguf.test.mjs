// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {seal, verifySeal, canonical} from '../packages/core/util.mjs';
import {
  inspectModel, kvCacheBytes, exactFit, ModelFormatError, parseGgufHeader, parseSafetensorsHeader, parseOllamaRef, resolveOllamaBlob,
  computeBufferBytes, kvBytesPerToken, GGML_TYPES
} from '../packages/core/gguf.mjs';
import {main} from '../packages/cli/index.mjs';
import {renderMarkdown, renderHtml} from '../packages/reporting/index.mjs';

// ---- synthetic GGUF writer (format samples written from the GGUF specification, not recorded from a real model) ----
const u32 = n => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };
const u64 = n => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
const str = s => { const d = Buffer.from(s, 'utf8'); return Buffer.concat([u64(d.length), d]); };
const SCALAR = {u8: [0, v => Buffer.from([v])], i8: [1, v => Buffer.from([v & 255])], u16: [2, v => { const b = Buffer.alloc(2); b.writeUInt16LE(v); return b; }], u32: [4, u32], i32: [5, v => { const b = Buffer.alloc(4); b.writeInt32LE(v); return b; }], f32: [6, v => { const b = Buffer.alloc(4); b.writeFloatLE(v); return b; }], bool: [7, v => Buffer.from([v ? 1 : 0])], u64: [10, u64], f64: [12, v => { const b = Buffer.alloc(8); b.writeDoubleLE(v); return b; }], i64: [11, v => { const b = Buffer.alloc(8); b.writeBigInt64LE(BigInt(v)); return b; }], i16: [3, v => { const b = Buffer.alloc(2); b.writeInt16LE(v); return b; }]};
function encodeValue(t, v) {
  if (t === 'str') return [8, str(v)];
  if (t.startsWith('arr:')) {
    const et = t.slice(4);
    if (et === 'str') return [9, Buffer.concat([u32(8), u64(v.length), ...v.map(str)])];
    if (et === 'arr') return [9, Buffer.concat([u32(9), u64(v.length), ...v.map(x => encodeValue('arr:u32', x)[1])])];
    return [9, Buffer.concat([u32(SCALAR[et][0]), u64(v.length), ...v.map(SCALAR[et][1])])];
  }
  return [SCALAR[t][0], SCALAR[t][1](v)];
}
// kv: [[key, 'u32', 5], ...]; tensors: [{name, dims, type, offset?}]
function gguf({version = 3, kv = [], tensors = [], tensorCount, kvCount, align, data = false, rawType = {}} = {}) {
  const parts = [Buffer.from('GGUF'), u32(version), u64(tensorCount ?? tensors.length), u64(kvCount ?? kv.length)];
  for (const [k, t, v] of kv) {
    const [code, body] = encodeValue(t, v);
    parts.push(str(k), u32(rawType[k] ?? code), body);
  }
  let off = 0;
  const sizes = [];
  for (const t of tensors) {
    const o = t.offset ?? off;
    parts.push(str(t.name), u32(t.dims.length), ...t.dims.map(u64), u32(t.type), u64(o));
    const spec = GGML_TYPES[t.type];
    const sz = spec ? t.dims.reduce((a, d) => a * Number(d), 1) / spec[1] * spec[2] : 0;
    sizes.push(sz); off = Math.ceil((o + sz) / 32) * 32;
  }
  let buf = Buffer.concat(parts);
  if (data) {
    const a = align ?? 32, start = Math.ceil(buf.length / a) * a;
    buf = Buffer.concat([buf, Buffer.alloc(start - buf.length), Buffer.alloc(off)]);
  }
  return buf;
}
const base = (arch, over = []) => [['general.architecture', 'str', arch], ...over];
const T = {F32: 0, F16: 1, Q4_0: 2, Q8_0: 8, Q4_K: 12};

function tmp() { return fs.mkdtempSync(path.join(os.tmpdir(), 'ls-')); }
function write(dir, name, buf) { const f = path.join(dir, name); fs.writeFileSync(f, buf); return f; }
const hw = (freeGB, vramGB) => seal({schema: 'localsutra.hardware.v1', profile: {os: 'linux', architecture: 'x64', ramBytes: 64e9, freeRamBytes: freeGB * 1e9, gpu: vramGB == null ? {status: 'unknown'} : {status: 'detected', vramBytes: 24e9, freeVramBytes: vramGB * 1e9}}});

// ---- layouts with hand-computed expectations ----
const DENSE_A = { // llama-like, GQA
  kv: base('llama', [['general.name', 'str', 'dense-a'], ['general.file_type', 'u32', 15], ['llama.block_count', 'u32', 32], ['llama.embedding_length', 'u32', 4096], ['llama.attention.head_count', 'u32', 32], ['llama.attention.head_count_kv', 'u32', 8], ['llama.context_length', 'u32', 8192], ['llama.feed_forward_length', 'u32', 14336],
    ['tokenizer.ggml.model', 'str', 'gpt2'], ['tokenizer.ggml.tokens', 'arr:str', ['a', 'b', 'c']], ['tokenizer.ggml.bos_token_id', 'u32', 1], ['tokenizer.ggml.eos_token_id', 'u32', 2], ['tokenizer.chat_template', 'str', '{{ x }}\u0007\nz']]),
  tensors: [{name: 'token_embd.weight', dims: [4096, 1000], type: T.Q8_0}, {name: 'blk.0.attn_q.weight', dims: [4096, 4096], type: T.Q4_K}, {name: 'output.weight', dims: [4096, 1000], type: T.F16}]
};
const A_WEIGHTS = 4096 * 1000 / 32 * 34 + 4096 * 4096 / 256 * 144 + 4096 * 1000 * 2; // 21,981,184
const DENSE_B = { // per-layer kv heads array, explicit key/value length
  kv: base('qwen2', [['qwen2.block_count', 'u32', 4], ['qwen2.embedding_length', 'u32', 512], ['qwen2.attention.head_count', 'u32', 8], ['qwen2.attention.head_count_kv', 'arr:u32', [2, 2, 0, 4]], ['qwen2.attention.key_length', 'u32', 64], ['qwen2.attention.value_length', 'u32', 64], ['qwen2.context_length', 'u32', 4096]]),
  tensors: [{name: 'blk.0.ffn_up.weight', dims: [512, 128], type: T.Q4_0}]
};
const DENSE_C = { // MHA: no head_count_kv, no key_length
  kv: base('tiny', [['tiny.block_count', 'u32', 2], ['tiny.embedding_length', 'u32', 64], ['tiny.attention.head_count', 'u32', 4], ['tiny.context_length', 'u32', 2048]]),
  tensors: [{name: 'blk.0.w', dims: [64, 64], type: T.F32}]
};
const MOE = {
  kv: base('mixtral', [['general.file_type', 'u32', 7], ['mixtral.block_count', 'u32', 2], ['mixtral.embedding_length', 'u32', 256], ['mixtral.attention.head_count', 'u32', 4], ['mixtral.attention.head_count_kv', 'u32', 2], ['mixtral.expert_count', 'u32', 8], ['mixtral.expert_used_count', 'u32', 2], ['mixtral.context_length', 'u32', 32768]]),
  tensors: [{name: 'blk.0.attn_q.weight', dims: [256, 256], type: T.F16}, {name: 'blk.0.ffn_gate_exps.weight', dims: [256, 512, 8], type: T.Q8_0}, {name: 'blk.0.ffn_down_exps.weight', dims: [512, 256, 8], type: T.Q4_0}, {name: 'blk.0.ffn_gate_inp.weight', dims: [256, 8], type: T.F32}]
};

test('dense A: exact weight bytes, GQA KV maths, tokenizer, chat template, quant name', async t => {
  const dir = tmp(); t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const f = write(dir, 'a.gguf', gguf(DENSE_A));
  const info = await inspectModel(f);
  assert.equal(info.schema, 'localsutra.model.v1'); assert.ok(verifySeal(info)); assert.doesNotThrow(() => canonical(info));
  assert.equal(info.weightBytes, A_WEIGHTS); assert.equal(A_WEIGHTS, 21981184);
  assert.equal(info.activeWeightBytes, A_WEIGHTS); assert.equal(info.weightBytesPartial, false);
  assert.equal(info.quantisation, 'Q4_K_M'); assert.equal(info.layers, 32); assert.equal(info.headCountKv, 8); assert.equal(info.headDim, 128);
  assert.equal(info.parameters, 4096 * 1000 * 2 + 4096 * 4096);
  assert.ok(Math.abs(info.quantBitsPerWeightEffective - A_WEIGHTS * 8 / info.parameters) < 1e-9);
  assert.deepEqual(info.tokenizer, {model: 'gpt2', tokens: 3, bos: 1, eos: 2});
  assert.ok(!/[\u0007]/.test(info.chatTemplate)); assert.match(info.chatTemplateSha256, /^[0-9a-f]{64}$/);
  assert.equal(info.embeddingBytes, 4096 * 1000 / 32 * 34); assert.equal(info.outputBytes, 4096 * 1000 * 2);
  // 2 * 32 layers * 8 kv heads * 128 dim * 2 bytes = 131072 B/token
  assert.equal(kvBytesPerToken(info, 'f16'), 131072);
  assert.equal(kvCacheBytes(info, 4096, 'f16'), 536870912);
  assert.equal(kvCacheBytes(info, 4096, 'q8_0'), 536870912 / 2 * 1.0625);
  assert.equal(kvCacheBytes(info, 4096, 'q4_0'), 536870912 / 2 * 0.5625);
  assert.equal(info.dataRegionComplete, false); // header-only synthetic file
  assert.equal(info.source.fileName, 'a.gguf'); assert.match(info.sha256, /^[0-9a-f]{64}$/);
});

test('dense B: per-layer KV head array and explicit key/value lengths', async t => {
  const dir = tmp(); t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const info = await inspectModel(write(dir, 'b.gguf', gguf(DENSE_B)));
  assert.deepEqual(info.headCountKv, [2, 2, 0, 4]);
  assert.equal(info.weightBytes, 512 * 128 / 32 * 18); // 36,864
  // sum(kv)=8 ; 8 * (64+64) * 2 = 2048 B/token ; q8_0: 8*128*1.0625 = 1088
  assert.equal(kvBytesPerToken(info, 'f16'), 2048);
  assert.equal(kvCacheBytes(info, 1000, 'f16'), 2048000);
  assert.equal(kvCacheBytes(info, 1000, 'q8_0'), 1088000);
  assert.equal(kvCacheBytes({...info, headCountKv: [1, 2]}, 10), null); // wrong array length
  assert.equal(kvCacheBytes({...info, headCountKv: 'x'}, 10), null);
  assert.equal(kvCacheBytes({...info, keyLength: null, valueLength: null, headDim: null}, 10), null);
});

test('dense C: MHA default (kv heads = heads) and derived head dim', async t => {
  const dir = tmp(); t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const info = await inspectModel(write(dir, 'c.gguf', gguf(DENSE_C)));
  assert.equal(info.headCountKvSource, 'defaulted_to_head_count'); assert.equal(info.headCountKv, 4); assert.equal(info.headDim, 16);
  assert.equal(info.quantisationSource, 'dominant tensor type by bytes (inferred)'); assert.equal(info.quantisation, 'F32');
  // 4 heads * 2 layers * (16+16) * 2 = 512 B/token
  assert.equal(kvBytesPerToken(info, 'f16'), 512);
  assert.equal(info.weightBytes, 64 * 64 * 4);
});

test('MoE: expert tensors detected, active bytes = shared + used/experts * experts', async t => {
  const dir = tmp(); t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const info = await inspectModel(write(dir, 'm.gguf', gguf({...MOE, data: true})));
  assert.equal(info.weightBytes, 1843200);
  assert.equal(info.expertBytes, 1703936); assert.equal(info.nonExpertBytes, 139264);
  assert.equal(info.activeWeightBytes, 565248);
  assert.equal(info.experts, 8); assert.equal(info.expertsUsed, 2); assert.equal(info.dataRegionComplete, true);
  assert.equal(info.quantisation, 'Q8_0'); assert.equal(info.outputTied, true);
});

test('MoE without exps tensors or used count: active bytes unknown, never guessed', async t => {
  const dir = tmp(); t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const noTensors = await inspectModel(write(dir, 'm1.gguf', gguf({kv: MOE.kv, tensors: [{name: 'blk.0.ffn_gate.0.weight', dims: [32, 32], type: T.F16}]})));
  assert.equal(noTensors.activeWeightBytes, null);
  const noUsed = await inspectModel(write(dir, 'm2.gguf', gguf({kv: MOE.kv.filter(k => k[0] !== 'mixtral.expert_used_count'), tensors: MOE.tensors})));
  assert.equal(noUsed.activeWeightBytes, null);
});

test('unknown tensor type: tensor unknown, total partial, fit unknown', async t => {
  const dir = tmp(); t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const info = await inspectModel(write(dir, 'u.gguf', gguf({kv: DENSE_C.kv, tensors: [{name: 'a', dims: [64, 64], type: T.F32}, {name: 'b', dims: [64, 64], type: 99}, {name: 'c', dims: [30, 2], type: T.Q8_0}]})));
  assert.equal(info.weightBytesPartial, true); assert.equal(info.unknownTensors, 2); assert.equal(info.weightBytes, 64 * 64 * 4);
  assert.equal(info.activeWeightBytes, null); assert.equal(info.quantBitsPerWeightEffective, null);
  const r = exactFit(info, hw(32));
  assert.equal(r.fit.fitCategory, 'unknown'); assert.equal(r.memory.weights.partial, true);
  assert.ok(r.limitations.some(l => /unknown type/.test(l)));
});

test('unsupported architectures: kvModel flagged, KV null, fit unknown', async t => {
  const dir = tmp(); t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  for (const [name, kv] of [
    ['gemma3', base('gemma3', [['gemma3.block_count', 'u32', 2], ['gemma3.embedding_length', 'u32', 64], ['gemma3.attention.head_count', 'u32', 4], ['gemma3.attention.head_count_kv', 'u32', 2]])],
    ['mamba-like keys', base('weird', [['weird.block_count', 'u32', 2], ['weird.ssm.state_size', 'u32', 16], ['weird.attention.head_count', 'u32', 4]])],
    ['mla', base('x', [['x.block_count', 'u32', 2], ['x.attention.kv_lora_rank', 'u32', 16]])],
    ['sliding', base('mistral', [['mistral.block_count', 'u32', 2], ['mistral.embedding_length', 'u32', 64], ['mistral.attention.head_count', 'u32', 4], ['mistral.attention.sliding_window', 'u32', 128], ['mistral.context_length', 'u32', 1024]])]
  ]) {
    const info = await inspectModel(write(dir, `${name.replace(/\W/g, '')}.gguf`, gguf({kv, tensors: [{name: 'w', dims: [32, 2], type: T.F16}]})));
    assert.equal(info.kvModel, 'unsupported_architecture', name);
    assert.equal(kvCacheBytes(info, 4096), null);
    const r = exactFit(info, hw(32));
    assert.equal(r.fit.fitCategory, 'unknown'); assert.equal(r.memory.kvCache.bytes, null); assert.equal(r.fit.maxContextThatFits.tokens, null);
  }
  const noMeta = await inspectModel(write(dir, 'nm.gguf', gguf({kv: base('llama'), tensors: [{name: 'w', dims: [32, 2], type: T.F16}]})));
  assert.equal(noMeta.kvModel, 'insufficient_metadata');
  const badHead = await inspectModel(write(dir, 'bh.gguf', gguf({kv: base('llama', [['llama.block_count', 'u32', 2], ['llama.embedding_length', 'u32', 65], ['llama.attention.head_count', 'u32', 4], ['llama.attention.head_count_kv', 'u32', 2]]), tensors: [{name: 'w', dims: [32, 2], type: T.F16}]})));
  assert.equal(badHead.kvModel, 'insufficient_metadata');
  const sw = await inspectModel(write(dir, 'sw.gguf', gguf({kv: base('qwen2', [['qwen2.block_count', 'u32', 2], ['qwen2.embedding_length', 'u32', 64], ['qwen2.attention.head_count', 'u32', 4], ['qwen2.attention.sliding_window', 'u32', 99999], ['qwen2.context_length', 'u32', 1000]]), tensors: [{name: 'w', dims: [32, 2], type: T.F16}]})));
  assert.equal(sw.kvModel, 'standard_attention'); // window larger than trained context is not a restriction
});

test('GGUF version 2 accepted; version 1, 4 and big-endian refused', async t => {
  const dir = tmp(); t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const v2 = await inspectModel(write(dir, 'v2.gguf', gguf({version: 2, kv: DENSE_C.kv, tensors: DENSE_C.tensors})));
  assert.equal(v2.ggufVersion, 2);
  for (const [v, code] of [[1, 'unsupported_version'], [4, 'unsupported_version'], [0x03000000, 'big_endian_unsupported'], [0x02000000, 'big_endian_unsupported']]) {
    await assert.rejects(inspectModel(write(dir, `v${v}.gguf`, gguf({version: v, kv: DENSE_C.kv, tensors: DENSE_C.tensors}))), e => e instanceof ModelFormatError && e.code === code);
  }
});

test('hostile files: errors are ModelFormatError with a code, never other exceptions', async t => {
  const dir = tmp(); t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const good = gguf(DENSE_C);
  const cases = {
    bad_magic: Buffer.concat([Buffer.from('GGUX'), good.subarray(4)]),
    truncated_header: good.subarray(0, good.length - 5),
    truncated_tiny: Buffer.from('GGUF'),
    too_many_tensors_2_40: gguf({kv: DENSE_C.kv, tensors: [], tensorCount: 2 ** 40}),
    too_many_kv: gguf({kv: [], kvCount: 1e9}),
    tensor_count_overflow: (() => { const b = Buffer.from(good); b.writeBigUInt64LE(2n ** 63n, 8); return b; })(),
    bad_architecture: gguf({kv: [['general.architecture', 'str', 'Bad Arch!']]}),
    no_architecture: gguf({kv: [['x', 'u32', 1]]}),
    unknown_kv_type: gguf({kv: [['a', 'u32', 1]], rawType: {a: 77}}),
    offset_overflow: gguf({kv: DENSE_C.kv, tensors: [{name: 'w', dims: [32, 2], type: T.F16, offset: 2 ** 53}]}),
    dim_overflow: gguf({kv: DENSE_C.kv, tensors: [{name: 'w', dims: [2 ** 40, 2 ** 40], type: T.F32}]}),
    byte_overflow: gguf({kv: DENSE_C.kv, tensors: [{name: 'w', dims: [2 ** 52], type: T.F64}]}),
    extent_overflow: gguf({kv: DENSE_C.kv, tensors: [{name: 'w', dims: [64], type: T.F32, offset: 2 ** 53 - 8}]}),
    huge_dim_u64: gguf({kv: DENSE_C.kv, tensors: [{name: 'w', dims: [2n ** 63n], type: T.F32}]}),
    zero_dim: gguf({kv: DENSE_C.kv, tensors: [{name: 'w', dims: [0], type: T.F32}]}),
    zero_nd: gguf({kv: DENSE_C.kv, tensors: [{name: 'w', dims: [], type: T.F32}]}),
    nine_dims: gguf({kv: DENSE_C.kv, tensors: [{name: 'w', dims: [1, 1, 1, 1, 1, 1, 1, 1, 1], type: T.F32}]}),
    control_key: gguf({kv: [['a\u0001b', 'u32', 1]]}),
    empty_key: gguf({kv: [['', 'u32', 1]]}),
    long_key: gguf({kv: [['k'.repeat(300), 'u32', 1]]}),
    duplicate_key: gguf({kv: [['a', 'u32', 1], ['a', 'u32', 2]]}),
    control_tensor_name: gguf({kv: DENSE_C.kv, tensors: [{name: 'a\u0000b', dims: [32], type: T.F32}]}),
    long_tensor_name: gguf({kv: DENSE_C.kv, tensors: [{name: 'n'.repeat(300), dims: [32], type: T.F32}]}),
    bad_alignment: gguf({kv: [...DENSE_C.kv, ['general.alignment', 'u32', 24]], tensors: DENSE_C.tensors}),
    huge_string_len: (() => Buffer.concat([Buffer.from('GGUF'), u32(3), u64(0), u64(1), u64(2 ** 40)]))(),
    huge_value_string: Buffer.concat([Buffer.from('GGUF'), u32(3), u64(0), u64(1), str('k'), u32(8), u64(2 ** 30)]),
    huge_array_len: Buffer.concat([Buffer.from('GGUF'), u32(3), u64(0), u64(1), str('k'), u32(9), u32(4), u64(2 ** 40)]),
    array_bad_elem: Buffer.concat([Buffer.from('GGUF'), u32(3), u64(0), u64(1), str('k'), u32(9), u32(55), u64(1)]),
    array_of_arrays_of_arrays: Buffer.concat([Buffer.from('GGUF'), u32(3), u64(0), u64(1), str('k'), u32(9), u32(9), u64(1), u32(9), u64(1), u32(9), u64(1), u32(0), u64(0)]),
    array_runs_past_end: Buffer.concat([Buffer.from('GGUF'), u32(3), u64(0), u64(1), str('k'), u32(9), u32(0), u64(1000)]),
    string_array_runs_past_end: Buffer.concat([Buffer.from('GGUF'), u32(3), u64(0), u64(1), str('k'), u32(9), u32(8), u64(1000), str('x')]),
    random_garbage: Buffer.from(Array.from({length: 200}, (_, i) => (i * 131 + 7) & 255))
  };
  for (const [name, buf] of Object.entries(cases)) {
    const f = write(dir, `${name}.gguf`, buf);
    await assert.rejects(inspectModel(f), e => e instanceof ModelFormatError && typeof e.code === 'string' && e.code.length > 0, name);
  }
  // specific codes
  const code = async (name) => { try { await inspectModel(path.join(dir, `${name}.gguf`)); return 'ok'; } catch (e) { return e.code; } };
  assert.equal(await code('bad_magic'), 'bad_magic');
  assert.equal(await code('truncated_header'), 'truncated');
  assert.equal(await code('too_many_tensors_2_40'), 'too_many_tensors');
  assert.equal(await code('too_many_kv'), 'too_many_metadata');
  assert.equal(await code('tensor_count_overflow'), 'integer_overflow');
  assert.equal(await code('unknown_kv_type'), 'unknown_kv_type');
  assert.equal(await code('offset_overflow'), 'integer_overflow');
  assert.equal(await code('dim_overflow'), 'integer_overflow');
  assert.equal(await code('byte_overflow'), 'integer_overflow');
  assert.equal(await code('huge_string_len'), 'string_too_long');
  assert.equal(await code('huge_value_string'), 'string_too_long');
  assert.equal(await code('huge_array_len'), 'array_too_long');
  assert.equal(await code('array_of_arrays_of_arrays'), 'array_too_deep');
  assert.equal(await code('control_key'), 'bad_key');
  assert.equal(await code('duplicate_key'), 'duplicate_key');
});

test('header cap: a header larger than the cap is refused without reading the rest of the file', async () => {
  const buf = gguf({kv: [['general.architecture', 'str', 'x'], ['a', 'str', 'y'.repeat(5000)]]});
  const reads = [];
  const source = {size: buf.length + 10 ** 12, read: async (b, o, l, p) => { reads.push([p, l]); const n = Math.max(0, Math.min(l, buf.length - p)); buf.copy(b, o, p, p + n); return {bytesRead: n}; }, close: async () => {}};
  const r = await parseGgufHeader(source, {limits: {maxHeaderBytes: 1024}});
  assert.equal(r.ok, false); assert.equal(r.error.code, 'header_too_large');
  assert.ok(reads.every(([p, l]) => p + l <= 1024), 'never reads past the header cap');
  const ok = await parseGgufHeader({size: buf.length, read: async (b, o, l, p) => { const n = Math.max(0, Math.min(l, buf.length - p)); buf.copy(b, o, p, p + n); return {bytesRead: n}; }});
  assert.equal(ok.ok, true);
  // a reader that throws is turned into an error object
  const bad = await parseGgufHeader({size: 1000, read: async () => { throw new Error('boom'); }});
  assert.deepEqual(bad, {ok: false, error: {code: 'read_failure', message: 'Header could not be read'}});
  const tiny = await parseGgufHeader({size: 3, read: async () => ({bytesRead: 0})});
  assert.equal(tiny.error.code, 'truncated');
});

test('large files: only the header is read through an injected handle', async () => {
  const buf = gguf(DENSE_A);
  let bytes = 0;
  const open = async () => ({size: 50 * 1024 ** 3, read: async (b, o, l, p) => { const n = Math.max(0, Math.min(l, buf.length - p)); buf.copy(b, o, p, p + n); bytes += n; return {bytesRead: n}; }, close: async () => {}});
  const info = await inspectModel('/virtual/huge.gguf', {open});
  assert.equal(info.fileSizeBytes, 50 * 1024 ** 3);
  assert.ok(bytes < 3 * 1024 * 1024, `read ${bytes} bytes`);
});

test('strings with control characters are sanitised in output; hostile names rejected', async t => {
  const dir = tmp(); t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const info = await inspectModel(write(dir, 'c.gguf', gguf({kv: [...DENSE_C.kv, ['general.name', 'str', 'evil\u0000\u001b[31m\u202eName'], ['tokenizer.ggml.model', 'str', 'a\nb']], tensors: DENSE_C.tensors})));
  assert.ok(!/[\u0000-\u001f\u202e]/.test(info.name)); assert.ok(!/[\u0000-\u001f]/.test(info.tokenizer.model));
  assert.equal(info.tokenizer.tokens, null);
});

test('scalar value types are all read; large arrays are walked, not kept', async t => {
  const dir = tmp(); t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const kv = [...DENSE_C.kv, ['s.u8', 'u8', 200], ['s.i8', 'i8', -3], ['s.u16', 'u16', 9], ['s.i16', 'i16', -9], ['s.i32', 'i32', -9], ['s.f32', 'f32', 1.5], ['s.f64', 'f64', 2.5], ['s.bool', 'bool', true], ['s.u64', 'u64', 7], ['s.i64', 'i64', -7], ['a.f32', 'arr:f32', [1, 2]], ['a.str', 'arr:str', ['x', 'y']], ['a.nest', 'arr:arr', [[1], [2, 3]]], ['a.big', 'arr:u32', Array.from({length: 5000}, (_, i) => i)], ['a.bool', 'arr:bool', [true]], ['s.u64big', 'u64', 2n ** 62n], ['s.i64big', 'i64', -(2n ** 62n)]];
  const f = write(dir, 's.gguf', gguf({kv, tensors: DENSE_C.tensors}));
  const fh = fs.openSync(f, 'r'); const st = fs.fstatSync(fh);
  const parsed = await parseGgufHeader({size: st.size, read: async (b, o, l, p) => ({bytesRead: fs.readSync(fh, b, o, l, p)})});
  fs.closeSync(fh);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.kv.get('s.i8'), -3); assert.equal(parsed.kv.get('s.i16'), -9); assert.equal(parsed.kv.get('s.bool'), true);
  assert.equal(parsed.kv.get('s.u64'), 7); assert.equal(parsed.kv.get('s.i64'), -7); assert.equal(parsed.kv.get('s.u64big'), null); assert.equal(parsed.kv.get('s.i64big'), null);
  assert.equal(parsed.arrays.get('a.big').values, null); assert.equal(parsed.arrays.get('a.big').length, 5000);
  assert.equal(parsed.arrays.get('a.str').length, 2);
  await inspectModel(f);
});

test('invalid per-layer arrays and out-of-range metadata fall back to unknown', async t => {
  const dir = tmp(); t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const info = await inspectModel(write(dir, 'x.gguf', gguf({kv: base('llama', [['llama.block_count', 'u32', 2], ['llama.embedding_length', 'u32', 64], ['llama.attention.head_count', 'arr:u32', [4, 4, 4]], ['llama.attention.head_count_kv', 'arr:f32', [1, 1]], ['llama.context_length', 'str', 'oops'], ['llama.feed_forward_length', 'arr:u32', [10, 20]]]), tensors: [{name: 'w', dims: [32], type: T.F32}]})));
  assert.equal(info.headCount, null); assert.equal(info.headCountKv, null); assert.equal(info.contextLength, null); assert.equal(info.feedForwardLength, 20);
  assert.equal(info.headCountKvSource, 'unknown');
});

test('exactFit: dense A numbers, thresholds, and table', async t => {
  const dir = tmp(); t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const info = await inspectModel(write(dir, 'a.gguf', gguf(DENSE_A)));
  const r = exactFit(info, hw(8, 12), {contextTokens: 4096});
  assert.equal(r.schema, 'localsutra.exactfit.v1'); assert.ok(verifySeal(r)); assert.doesNotThrow(() => JSON.parse(JSON.stringify(r)));
  assert.equal(r.memory.weights.bytes, 21981184); assert.equal(r.memory.weights.label, 'measured-from-file');
  assert.equal(r.memory.kvCache.bytes, 536870912); assert.equal(r.memory.kvCache.label, 'estimated');
  // hand-computed compute buffer (no flash attention, ubatch 512): act = 512*(2*4096+14336)*4 ; scores = 32*512*4096*4 ; logits = 3*4 (3 tokens)
  const act = 512 * (2 * 4096 + 14336) * 4, scores = 32 * 512 * 4096 * 4, logits = 3 * 4;
  assert.equal(computeBufferBytes(info, 4096).likely, act + scores + logits);
  assert.equal(computeBufferBytes(info, 4096).low, Math.ceil(0.5 * (act + scores) + logits));
  assert.equal(computeBufferBytes(info, 4096).high, Math.ceil(1.5 * (act + scores) + logits * 512));
  assert.equal(computeBufferBytes(info, 4096, {flashAttention: true}).likely, act + logits);
  const likely = (21981184 + 536870912 + act + scores + logits) / 1e9;
  assert.ok(Math.abs(r.memory.totalGB.likely - likely) < 1e-12);
  assert.equal(r.fit.fitCategory, 'fits_comfortably'); // 7.5 GB usable vs ~2 GB
  assert.equal(r.fit.vram.category, 'fits_vram');
  assert.equal(r.tolerance, 'not compared to llama.cpp output in this release');
  assert.deepEqual(r.fit.table.map(x => x.contextTokens), [4096, 8192, 16384, 32768, 131072]);
  assert.deepEqual(r.fit.table.map(x => x.status), ['within_trained_context', 'within_trained_context', 'exceeds_trained_context', 'exceeds_trained_context', 'exceeds_trained_context']);
  assert.equal(r.fit.table[2].fitCategory, 'exceeds_trained_context');
  assert.ok(r.memory.embeddingOutputOverhead.includedInWeights);
  // thresholds: tight when usable between likely and high; does_not_fit below likely
  const tot = r.memory.totalGB;
  const tight = exactFit(info, hw((tot.likely + tot.high) / 2 + 0.5, null), {contextTokens: 4096});
  assert.equal(tight.fit.fitCategory, 'tight'); assert.equal(tight.fit.vram.status, 'not_evaluated');
  assert.equal(exactFit(info, hw(tot.likely + 0.5 - 0.001), {contextTokens: 4096}).fit.fitCategory, 'does_not_fit');
  assert.equal(exactFit(info, hw(tot.high + 0.5), {contextTokens: 4096}).fit.fitCategory, 'fits_comfortably');
  assert.equal(exactFit(info, hw(0.2, 0.01), {contextTokens: 4096}).fit.vram.category, 'exceeds_single_gpu_vram');
});

test('exactFit: maxContextThatFits is the exact boundary and capped by trained context', async t => {
  const dir = tmp(); t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const info = await inspectModel(write(dir, 'a.gguf', gguf(DENSE_A)));
  const free = 1.5; // GB free RAM: usable 1.0 GB
  const r = exactFit(info, hw(free, 1.2), {contextTokens: 1024});
  const max = r.fit.maxContextThatFits.tokens;
  assert.ok(max > 0 && max < 8192);
  const at = n => exactFit(info, hw(free, 1.2), {contextTokens: n}).memory.totalGB.likely;
  assert.ok(at(max) <= free - 0.5 + 1e-12); assert.ok(at(max + 1) > free - 0.5);
  assert.equal(r.fit.maxContextThatFits.cappedAtLimit, false);
  assert.ok(r.fit.maxContextThatFits.vramTokens > 0 && r.fit.maxContextThatFits.vramTokens <= 8192);
  const big = exactFit(info, hw(60, null), {contextTokens: 1024});
  assert.equal(big.fit.maxContextThatFits.tokens, 8192); assert.equal(big.fit.maxContextThatFits.cappedAtLimit, true); assert.equal(big.fit.maxContextThatFits.vramTokens, null);
  assert.equal(exactFit(info, hw(0.5), {contextTokens: 1024}).fit.maxContextThatFits.tokens, 0);
  // flash attention and KV quantisation shrink the requirement
  const plain = exactFit(info, hw(8), {contextTokens: 8192}).memory.totalGB.likely;
  const fa = exactFit(info, hw(8), {contextTokens: 8192, flashAttention: true, kvQuant: 'q8_0'});
  assert.ok(fa.memory.totalGB.likely < plain);
  assert.ok(fa.assumptions.every(a => !/needs flash attention/.test(a)));
  assert.ok(exactFit(info, hw(8), {kvQuant: 'q4_0'}).assumptions.some(a => /needs flash attention/.test(a)));
});

test('exactFit: MoE, missing metadata notes, validation errors', async t => {
  const dir = tmp(); t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const info = await inspectModel(write(dir, 'm.gguf', gguf(MOE)));
  const r = exactFit(info, hw(16), {contextTokens: 2048, kvQuant: 'q8_0', flashAttention: true});
  assert.equal(r.memory.activeWeights.bytes, 565248); assert.equal(r.model.experts, 8);
  assert.ok(r.assumptions.some(a => /feed_forward_length missing/.test(a))); assert.ok(r.assumptions.some(a => /vocabulary size missing/.test(a)));
  // MoE kv: 2 layers * 2 kv heads * (64+64) * 2 B = 1024 B/token
  assert.equal(kvBytesPerToken(info, 'f16'), 1024);
  assert.throws(() => exactFit({}, hw(8)), /Model info/);
  assert.throws(() => exactFit(info, hw(8), {kvQuant: 'q5'}), /kvQuant/);
  assert.throws(() => exactFit(info, hw(8), {contextTokens: 0}), /contextTokens/);
  assert.throws(() => exactFit(info, {profile: {}}), /ramBytes/);
  assert.throws(() => kvCacheBytes(info, 10, 'bad'), /kvQuant/);
  assert.throws(() => kvCacheBytes(null, 10), /Model info/);
  assert.throws(() => kvCacheBytes(info, -1), /contextTokens/);
  // no flash attention and unknown head count: compute buffer unknown
  assert.equal(computeBufferBytes({embeddingLength: 64, headCount: null}, 10), null);
  assert.equal(computeBufferBytes({embeddingLength: null}, 10), null);
  assert.ok(computeBufferBytes({embeddingLength: 64, headCount: [4, 8], feedForwardLength: 100, vocabSize: 10}, 10).vocabKnown);
  const noGpuField = exactFit(info, seal({schema: 'localsutra.hardware.v1', profile: {ramBytes: 8e9, freeRamBytes: 4e9}}));
  assert.equal(noGpuField.hardware.gpuStatus, 'unknown');
});

test('safetensors: header read, sizes, config only when passed explicitly', async t => {
  const dir = tmp(); t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const st = (header, dataBytes = 0) => { const h = Buffer.from(JSON.stringify(header)); const l = Buffer.alloc(8); l.writeBigUInt64LE(BigInt(h.length)); return Buffer.concat([l, h, Buffer.alloc(dataBytes)]); };
  const hdr = {__metadata__: {format: 'pt'}, 'model.layers.0.self_attn.q_proj.weight': {dtype: 'BF16', shape: [64, 64], data_offsets: [0, 8192]}, 'model.layers.0.mlp.experts.0.w': {dtype: 'BF16', shape: [64, 64], data_offsets: [8192, 16384]}, 'model.layers.0.mlp.experts.1.w': {dtype: 'BF16', shape: [64, 64], data_offsets: [16384, 24576]}, norm: {dtype: 'F32', shape: [64], data_offsets: [24576, 24832]}};
  const f = write(dir, 'm.safetensors', st(hdr, 24832));
  const noCfg = await inspectModel(f);
  assert.equal(noCfg.format, 'safetensors'); assert.equal(noCfg.weightBytes, 24832); assert.equal(noCfg.layers, null);
  assert.equal(noCfg.kvModel, 'insufficient_metadata'); assert.equal(kvCacheBytes(noCfg, 100), null);
  assert.equal(noCfg.activeWeightBytes, null); assert.equal(noCfg.dataRegionComplete, true); assert.equal(noCfg.quantisation, 'BF16');
  assert.equal(noCfg.parameters, 64 * 64 * 3 + 64);
  const cfg = {model_type: 'llama', num_hidden_layers: 2, hidden_size: 64, num_attention_heads: 4, num_key_value_heads: 2, max_position_embeddings: 4096, num_local_experts: 2, num_experts_per_tok: 1, vocab_size: 100, intermediate_size: 128};
  const withCfg = await inspectModel(f, {config: cfg});
  assert.equal(withCfg.kvModel, 'standard_attention'); assert.equal(withCfg.headDim, 16);
  // 2 layers * 2 kv heads * 32 * 2 B = 256 B/token
  assert.equal(kvBytesPerToken(withCfg, 'f16'), 256);
  assert.equal(withCfg.activeWeightBytes, Math.ceil(24832 - 16384 + 16384 * 1 / 2));
  const cp = write(dir, 'config.json', JSON.stringify({...cfg, num_local_experts: undefined, num_experts_per_tok: undefined, num_key_value_heads: undefined}));
  const viaPath = await inspectModel(f, {configPath: cp});
  assert.equal(viaPath.headCountKv, 4); assert.equal(viaPath.headCountKvSource, 'defaulted_to_head_count');
  assert.equal(viaPath.activeWeightBytes, null);
  const dense = write(dir, 'd.safetensors', st({a: {dtype: 'F16', shape: [8], data_offsets: [0, 16]}}, 16));
  const di = await inspectModel(dense, {config: {model_type: 'gemma3', num_hidden_layers: 1}});
  assert.equal(di.activeWeightBytes, 16); assert.equal(di.kvModel, 'unsupported_architecture');
  const sl = await inspectModel(dense, {config: {num_hidden_layers: 2, hidden_size: 64, num_attention_heads: 4, sliding_window: 10, max_position_embeddings: 100}});
  assert.equal(sl.kvModel, 'unsupported_architecture');
  const mla = await inspectModel(dense, {config: {kv_lora_rank: 8}});
  assert.equal(mla.kvModel, 'unsupported_architecture');
  const short = await inspectModel(write(dir, 'short.safetensors', st({a: {dtype: 'F16', shape: [8], data_offsets: [0, 16]}}, 4)));
  assert.equal(short.dataRegionComplete, false);
  const unk = await inspectModel(write(dir, 'unk.safetensors', st({a: {dtype: 'MXFP4', shape: [8], data_offsets: [0, 4]}}, 4)));
  assert.equal(unk.weightBytesPartial, true); assert.equal(unk.activeWeightBytes, null); assert.equal(unk.quantBitsPerWeightEffective, null);
  const r = exactFit(withCfg, hw(8), {contextTokens: 128}); assert.ok(verifySeal(r));
  await assert.rejects(inspectModel(f, {config: []}), e => e.code === 'bad_config');
  await assert.rejects(inspectModel(f, {configPath: path.join(dir, 'nope.json')}), e => e.code === 'ENOENT');
});

test('safetensors hostile headers', async t => {
  const dir = tmp(); t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const raw = (lenValue, body, extra = 0) => { const l = Buffer.alloc(8); l.writeBigUInt64LE(BigInt(lenValue)); return Buffer.concat([l, Buffer.from(body), Buffer.alloc(extra)]); };
  const json = o => JSON.stringify(o);
  const cases = {
    huge_len: [raw(2n ** 40n, '{}'), 'header_too_large'], over_cap: [raw(17 * 1024 * 1024, '{}'), 'header_too_large'], overflow_len: [raw(2n ** 63n, '{}'), 'integer_overflow'],
    tiny_len: [raw(1, '{}'), 'bad_header'], truncated: [raw(500, '{"a":1}'), 'truncated'], not_json: [raw(8, '{nope!!!'), 'bad_header_json'], array_json: [raw(2, '[]'), 'bad_header_json'],
    bad_entry: [raw(json({a: 1}).length, json({a: 1})), 'bad_tensor'], bad_shape: [raw(json({a: {dtype: 'F32', shape: [-1], data_offsets: [0, 4]}}).length, json({a: {dtype: 'F32', shape: [-1], data_offsets: [0, 4]}})), 'bad_dimensions'],
    bad_offsets: [raw(json({a: {dtype: 'F32', shape: [1], data_offsets: [8, 4]}}).length, json({a: {dtype: 'F32', shape: [1], data_offsets: [8, 4]}})), 'bad_offsets'],
    float_offsets: [raw(json({a: {dtype: 'F32', shape: [1], data_offsets: [0.5, 4]}}).length, json({a: {dtype: 'F32', shape: [1], data_offsets: [0.5, 4]}})), 'bad_offsets'],
    mismatch: [raw(json({a: {dtype: 'F32', shape: [3], data_offsets: [0, 4]}}).length, json({a: {dtype: 'F32', shape: [3], data_offsets: [0, 4]}})), 'size_mismatch'],
    shape_overflow: [raw(json({a: {dtype: 'F32', shape: [2 ** 40, 2 ** 40], data_offsets: [0, 4]}}).length, json({a: {dtype: 'F32', shape: [2 ** 40, 2 ** 40], data_offsets: [0, 4]}})), 'integer_overflow'],
    ctrl_name: [raw(json({'a\u0001': {dtype: 'F32', shape: [1], data_offsets: [0, 4]}}).length, json({'a\u0001': {dtype: 'F32', shape: [1], data_offsets: [0, 4]}})), 'bad_tensor_name'],
    proto: [raw('{"__proto__":{"x":1}}'.length, '{"__proto__":{"x":1}}'), 'bad_header_json'],
    tiny_file: [Buffer.alloc(4), 'truncated'],
    many_dims: [raw(json({a: {dtype: 'F32', shape: new Array(17).fill(1), data_offsets: [0, 4]}}).length, json({a: {dtype: 'F32', shape: new Array(17).fill(1), data_offsets: [0, 4]}})), 'bad_dimensions']
  };
  for (const [name, [buf, code]] of Object.entries(cases)) {
    const f = write(dir, `${name}.safetensors`, buf);
    await assert.rejects(inspectModel(f), e => e instanceof ModelFormatError && e.code === code, `${name} -> ${code}`);
  }
  const read = await parseSafetensorsHeader({size: 100, read: async () => { throw new Error('x'); }});
  assert.equal(read.error.code, 'read_failure');
  const short = await parseSafetensorsHeader({size: 100, read: async () => ({bytesRead: 3})});
  assert.equal(short.error.code, 'truncated');
});

test('safetensors tolerates tensor data length beyond header-only files and total overflow is refused', async () => {
  const h = Buffer.from(JSON.stringify({a: {dtype: 'U8', shape: [2 ** 52], data_offsets: [0, 2 ** 52]}, c: {dtype: 'U8', shape: [2 ** 52], data_offsets: [0, 2 ** 52]}, d: {dtype: 'U8', shape: [2 ** 52], data_offsets: [0, 2 ** 52]}}));
  const l = Buffer.alloc(8); l.writeBigUInt64LE(BigInt(h.length));
  const buf = Buffer.concat([l, h]);
  const r = await parseSafetensorsHeader({size: buf.length, read: async (b, o, n, p) => { const k = Math.max(0, Math.min(n, buf.length - p)); buf.copy(b, o, p, p + k); return {bytesRead: k}; }});
  assert.equal(r.ok, false); assert.equal(r.error.code, 'integer_overflow');
});

test('Ollama: manifest resolution, digest validation, traversal refused', async t => {
  const dir = tmp(); t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const model = gguf(DENSE_C);
  const hex = 'a'.repeat(64);
  const mdir = path.join(dir, 'manifests', 'registry.ollama.ai', 'library', 'tiny');
  fs.mkdirSync(mdir, {recursive: true}); fs.mkdirSync(path.join(dir, 'blobs'));
  fs.writeFileSync(path.join(dir, 'blobs', `sha256-${hex}`), model);
  const manifest = layers => JSON.stringify({schemaVersion: 2, layers});
  fs.writeFileSync(path.join(mdir, 'latest'), manifest([{mediaType: 'application/vnd.ollama.image.template', digest: 'sha256:' + 'b'.repeat(64), size: 5}, {mediaType: 'application/vnd.ollama.image.model', digest: `sha256:${hex}`, size: model.length}]));
  fs.writeFileSync(path.join(mdir, '7b'), manifest([{mediaType: 'application/vnd.ollama.image.model', digest: `sha256:${hex}`, size: 1}]));
  fs.writeFileSync(path.join(mdir, 'baddigest'), manifest([{mediaType: 'application/vnd.ollama.image.model', digest: 'sha256:../../etc/passwd'}]));
  fs.writeFileSync(path.join(mdir, 'nomodel'), manifest([{mediaType: 'x', digest: `sha256:${hex}`}]));
  fs.writeFileSync(path.join(mdir, 'nolayers'), '{}');
  fs.writeFileSync(path.join(mdir, 'notjson'), '{nope');
  const info = await inspectModel('ollama:tiny', {ollamaDir: dir});
  assert.equal(info.source.kind, 'ollama'); assert.equal(info.source.ref, 'ollama:tiny:latest'); assert.equal(info.architecture, 'tiny');
  assert.ok(!JSON.stringify(info).includes(dir.replaceAll('\\', '\\\\')), 'no local paths leak into the report');
  const sized = await inspectModel('ollama:tiny:7b', {ollamaDir: dir});
  assert.ok(sized.limitations.some(l => /layer size differs/.test(l)));
  const env = await inspectModel('ollama:tiny', {env: {OLLAMA_MODELS: dir}});
  assert.equal(env.architecture, 'tiny');
  const home = await resolveOllamaBlob('tiny', {env: {}, homedir: () => dir, readFile: async () => manifest([{mediaType: 'application/vnd.ollama.image.model', digest: `sha256:${hex}`}])});
  assert.ok(home.blob.includes(path.join(dir, '.ollama', 'models')));
  for (const [ref, code] of [['ollama:tiny:baddigest', 'ollama_bad_digest'], ['ollama:tiny:nomodel', 'ollama_no_model_layer'], ['ollama:tiny:nolayers', 'ollama_no_model_layer'], ['ollama:tiny:notjson', 'ollama_manifest_invalid'], ['ollama:nope', 'ollama_not_found']]) {
    await assert.rejects(inspectModel(ref, {ollamaDir: dir}), e => e instanceof ModelFormatError && e.code === code, ref);
  }
  for (const bad of ['ollama:../etc', 'ollama:a/b', 'ollama:a\\b', 'ollama:a:b:c', 'ollama:', 'ollama:a:..', 'ollama:a..b', 'ollama:.hidden', 'ollama:a:/x', 'ollama:' + 'x'.repeat(100), 'ollama:name%2f..', 'ollama:a b']) {
    await assert.rejects(inspectModel(bad, {ollamaDir: dir}), /Invalid Ollama|Ollama reference/, bad);
  }
  assert.throws(() => parseOllamaRef(5), /short string/);
  assert.deepEqual(parseOllamaRef('llama3.2:3b-instruct-q4_K_M'), {name: 'llama3.2', tag: '3b-instruct-q4_K_M'});
  assert.deepEqual(parseOllamaRef('ollama:phi'), {name: 'phi', tag: 'latest'});
  // injected readFile (no disk) and a manifest whose blob is missing
  const info2 = await resolveOllamaBlob('ollama:x', {ollamaDir: dir, readFile: async () => manifest([{mediaType: 'application/vnd.ollama.image.model', digest: `sha256:${'c'.repeat(64)}`, size: 'big'}])});
  assert.equal(info2.layerSize, null);
  await assert.rejects(inspectModel('ollama:x', {ollamaDir: dir, readFile: async () => manifest([{mediaType: 'application/vnd.ollama.image.model', digest: `sha256:${'c'.repeat(64)}`}])}), e => e.code === 'ENOENT');
  await assert.rejects(inspectModel('ollama:x', {ollamaDir: dir, readFile: async () => { throw Object.assign(new Error('x'), {code: 'EACCES'}); }}), e => e.code === 'ollama_manifest_invalid');
});

test('inspectModel input validation and format selection', async t => {
  const dir = tmp(); t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  await assert.rejects(inspectModel(''), /Model target/); await assert.rejects(inspectModel('a\0b.gguf'), /Model target/); await assert.rejects(inspectModel(5), /Model target/);
  await assert.rejects(inspectModel(write(dir, 'x.bin', Buffer.alloc(64))), e => e.code === 'unknown_format');
  await assert.rejects(inspectModel(dir), e => e instanceof ModelFormatError || e.code === 'EISDIR' || e.code === 'EPERM' || e.code === 'EACCES');
  await assert.rejects(inspectModel(path.join(dir, 'missing.gguf')), e => e.code === 'ENOENT');
  // a GGUF with a misleading extension is still read by magic
  const info = await inspectModel(write(dir, 'weird.bin', gguf(DENSE_C)));
  assert.equal(info.format, 'gguf');
  // a safetensors file with a .gguf name is refused cleanly
  await assert.rejects(inspectModel(write(dir, 'fake.gguf', Buffer.alloc(64, 1))), e => e instanceof ModelFormatError);
  // injected open without close
  const buf = gguf(DENSE_C);
  const viaOpen = await inspectModel('mem.gguf', {open: async () => ({size: buf.length, read: async (b, o, l, p) => { const n = Math.max(0, Math.min(l, buf.length - p)); buf.copy(b, o, p, p + n); return {bytesRead: n}; }})});
  assert.equal(viaOpen.layers, 2);
  assert.ok(Object.keys(GGML_TYPES).length >= 25);
});

test('CLI modelinfo end to end with a profile file, hostile model, and reports', async t => {
  const dir = tmp(); t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const model = write(dir, 'a.gguf', gguf(DENSE_A));
  const profile = write(dir, 'p.json', JSON.stringify(hw(8, 12)));
  const edited = write(dir, 'e.json', JSON.stringify({...hw(8, 12), limitations: ['edited']}));
  const run = async args => {
    const lines = [], origLog = console.log, origErr = console.error, code = process.exitCode;
    console.log = (...a) => lines.push(a.join(' ')); console.error = (...a) => lines.push(a.join(' '));
    process.exitCode = 0;
    try { await main(args); const c = process.exitCode; return {out: lines.join('\n'), code: c}; } catch (e) { return {out: lines.join('\n'), code: e.exitCode || 1, message: e.message}; } finally { console.log = origLog; console.error = origErr; process.exitCode = code; }
  };
  const ok = await run(['modelinfo', '--model', model, '--profile', profile, '--context', '8192', '--kv', 'q8_0', '--flash-attention', '--json']);
  assert.equal(ok.code, 0);
  const rep = JSON.parse(ok.out.slice(ok.out.indexOf('{')));
  assert.equal(rep.schema, 'localsutra.exactfit.v1'); assert.equal(rep.inputs.kvQuant, 'q8_0'); assert.equal(rep.inputs.flashAttention, true); assert.equal(rep.inputs.contextTokens, 8192);
  assert.ok(verifySeal(rep));
  const live = await run(['modelinfo', '--model', model]);
  assert.equal(live.code, 0); assert.match(live.out, /exactfit|Exact Fit|fit/i);
  const md = await run(['modelinfo', '--model', model, '--profile', profile, '--format', 'md']);
  assert.match(md.out, /Context table/); assert.match(md.out, /measured-from-file/);
  assert.equal((await run(['modelinfo', '--model', model, '--profile', edited])).code, 3);
  assert.equal((await run(['modelinfo', '--model', model, '--profile', edited, '--trust-unsealed'])).code, 0);
  assert.equal((await run(['modelinfo', '--model', model, '--kv', 'q5'])).code, 2);
  assert.equal((await run(['modelinfo'])).code, 2);
  assert.equal((await run(['modelinfo', '--model', path.join(dir, 'missing.gguf')])).code, 2);
  const bad = write(dir, 'bad.gguf', Buffer.alloc(100, 7));
  assert.equal((await run(['modelinfo', '--model', bad])).code, 3);
  assert.equal((await run(['modelinfo', '--model', model, '--context', '0'])).code, 2);
  // report plugins render both schemas (model.v1 and exactfit.v1) and keep labels
  const info = await inspectModel(model);
  for (const r of [info, rep, exactFit(await inspectModel(write(dir, 'g.gguf', gguf({...DENSE_B, tensors: [...DENSE_B.tensors, {name: 'z', dims: [32], type: 99}]}))), hw(8))]) {
    const m = renderMarkdown(r), h = renderHtml(r);
    assert.ok(m.length > 200 && h.includes('<'));
  }
  assert.match(renderMarkdown(info), /measured-from-file/); assert.match(renderMarkdown(info), /Tensor types/);
  assert.match(renderMarkdown(rep), /\[estimated\]/);
  const moeInfo = await inspectModel(write(dir, 'moe.gguf', gguf(MOE)));
  assert.match(renderMarkdown(moeInfo), /2 \/ 8|8 \/ 2/);
  const unsupported = await inspectModel(write(dir, 'g3.gguf', gguf({kv: base('gemma3', [['gemma3.block_count', 'u32', 2]]), tensors: [{name: 'w', dims: [32], type: T.F32}]})));
  assert.match(renderMarkdown(unsupported), /unsupported_architecture/);
  assert.match(renderMarkdown(exactFit(unsupported, hw(8))), /unknown/);
});

test('model report renders safetensors, partial and incomplete layouts', async t => {
  const dir = tmp(); t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const h = Buffer.from(JSON.stringify({a: {dtype: 'MXFP4', shape: [8], data_offsets: [0, 4]}})); const l = Buffer.alloc(8); l.writeBigUInt64LE(BigInt(h.length));
  const st = await inspectModel(write(dir, 'p.safetensors', Buffer.concat([l, h])));
  const md = renderMarkdown(st);
  assert.match(md, /safetensors/); assert.match(md, /unknown \(partial\)/); assert.match(md, /extend past the end/);
  const noTypes = renderMarkdown({...st, tensorTypes: undefined, source: null, chatTemplate: 'x', chatTemplateSha256: 'abc', tokenizer: {model: null, tokens: null, bos: null, eos: null}, headCount: [1, 2], experts: 4, expertsUsed: null});
  assert.match(noTypes, /per-layer array/);
  assert.match(renderMarkdown(exactFit(st, hw(8))), /unknown/);
  const rc = await (async () => { const o = console.error, ol = console.log; console.error = () => {}; console.log = () => {}; try { await main(['modelinfo', '--model', dir]); return 0; } catch (e) { return e.exitCode ?? 1; } finally { console.error = o; console.log = ol; } })();
  assert.ok(rc === 1 || rc === 3, `exit ${rc}`); // EISDIR on Linux, not_a_file on Windows
});