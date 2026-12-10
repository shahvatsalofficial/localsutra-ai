// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import path from 'node:path';

const KV = ['f16', 'q8_0', 'q4_0'];

export default {
  name: 'modelinfo',
  bool: ['flash-attention', 'trust-unsealed'],
  value: ['model', 'context', 'kv', 'profile', 'config'],
  help: '  modelinfo  --model FILE|ollama:NAME[:TAG] [--context N] [--kv f16|q8_0|q4_0] [--flash-attention] [--profile FILE] [--trust-unsealed] [--config config.json]\n             exact fit from the model file header (GGUF / safetensors); tensor data is never read',
  async run(o, h) {
    const model = h.required(o, 'model');
    const context = h.int(o, 'context', 1, 16777216, 4096);
    const kv = o.kv ?? 'f16';
    if (!KV.includes(kv)) throw new h.UsageError(`--kv must be one of ${KV.join(', ')}`);
    let loaded;
    if (o.profile) {
      try { loaded = h.acceptHardwareProfile(await h.loadJSON(o.profile), {trustUnsealed: Boolean(o['trust-unsealed']), fileName: path.basename(o.profile)}); }
      catch (e) { throw new h.UnsafeError(e.message); }
    }
    else { const report = h.profileHost(); loaded = {report, profileSource: 'this host (live profile)', profileSha256: null}; }
    const {inspectModel, exactFit, ModelFormatError} = await import('../../core/gguf.mjs');
    let info;
    try { info = await inspectModel(model, {configPath: o.config}); }
    catch (e) {
      if (e instanceof ModelFormatError) throw new h.UnsafeError(`Model file refused (${e.code}): ${e.message}`);
      if (e?.code === 'ENOENT') throw new h.UsageError('Model file not found');
      throw e;
    }
    return exactFit(info, loaded.report, {contextTokens: context, kvQuant: kv, flashAttention: Boolean(o['flash-attention']), profileSource: loaded.profileSource, profileSha256: loaded.profileSha256});
  }
};
