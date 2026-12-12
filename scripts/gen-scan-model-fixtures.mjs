// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.join(root, 'fixtures', 'intel', 'scan-model');
fs.mkdirSync(dir, {recursive: true});
fs.mkdirSync(path.join(dir, 'hf-config'), {recursive: true});

const u32 = n => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };
const u64 = n => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
const str = s => { const d = Buffer.from(s, 'utf8'); return Buffer.concat([u64(d.length), d]); };

function gguf({version = 3, kv = [], tensors = [], tensorCount, kvCount, data = false} = {}) {
  const parts = [Buffer.from('GGUF'), u32(version), u64(tensorCount ?? tensors.length), u64(kvCount ?? kv.length)];
  for (const [k, t, v] of kv) {
    if (t === 'str') parts.push(str(k), u32(8), str(v));
    else if (t === 'u32') parts.push(str(k), u32(4), u32(v));
  }
  const align = 32;
  let off = 0;
  const sizes = [];
  for (const t of tensors) {
    const o = t.offset ?? off;
    parts.push(str(t.name), u32(t.dims.length), ...t.dims.map(u64), u32(t.type), u64(o));
    const nel = t.dims.reduce((a, d) => a * d, 1);
    const typeBytes = {0: 4, 1: 2, 2: 18}[t.type] ?? nel * 4;
    const sz = t.type === 2 ? nel / 32 * 18 : nel * (typeBytes === 18 ? 4 : typeBytes);
    sizes.push(sz);
    off = Math.ceil((o + sz) / align) * align;
  }
  let buf = Buffer.concat(parts);
  if (data) {
    const start = Math.ceil(buf.length / align) * align;
    buf = Buffer.concat([buf, Buffer.alloc(start - buf.length), Buffer.alloc(off)]);
  }
  return buf;
}

const notice = {notice: 'format sample / labelled corpus fixture', schema: 'localsutra.scanmodel.fixture.v1'};
fs.writeFileSync(path.join(dir, 'NOTICE.json'), `${JSON.stringify(notice, null, 2)}\n`);
fs.writeFileSync(path.join(dir, 'clean-minimal.gguf'), gguf({
  kv: [['general.architecture', 'str', 'tiny'], ['tiny.block_count', 'u32', 1]],
  tensors: [{name: 'blk.0.w', dims: [8, 8], type: 0, offset: 0}],
  data: true
}));
fs.writeFileSync(path.join(dir, 'bad-header-oob.gguf'), gguf({
  kv: [['general.architecture', 'str', 'tiny'], ['tiny.block_count', 'u32', 1]],
  tensors: [{name: 'huge', dims: [4096, 4096], type: 0, offset: 0}]
}));
const inj = '{% import os %}{{ messages }}';
fs.writeFileSync(path.join(dir, 'bad-template.gguf'), gguf({
  kv: [['general.architecture', 'str', 'llama'], ['tokenizer.chat_template', 'str', inj], ['llama.block_count', 'u32', 1]],
  tensors: [{name: 'w', dims: [4, 4], type: 0}],
  data: true
}));
fs.writeFileSync(path.join(dir, 'pickle-reduce.pkl'), Buffer.from("cposix\nsystem\n(S'echo'\ntR.", 'latin1'));
fs.writeFileSync(path.join(dir, 'pickle-truncated.pkl'), Buffer.from("cposix\nsystem\n(S'e", 'latin1'));
fs.writeFileSync(path.join(dir, 'gguf-truncated.gguf'), Buffer.from('GGUF'));
fs.writeFileSync(path.join(dir, 'Modelfile.remote'), 'FROM https://example.invalid/x.gguf\n');
fs.writeFileSync(path.join(dir, 'hf-config', 'config.json'), `${JSON.stringify({trust_remote_code: true, model_type: 'x'})}\n`);