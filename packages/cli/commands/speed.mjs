// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import path from 'node:path';
import {measureBandwidth, measureCompute, predictSpeed, loadCalibration, saveCalibration, applyCalibration, recordCalibration, machineId, predictedVsMeasured, speedReport, gpuBandwidth} from '../../core/speed.mjs';
import {verifySeal, median} from '../../core/util.mjs';

// Test seam: tests replace these so no real thread, model file or home directory is needed.
export const deps = {
  measureBandwidth, measureCompute, loadCalibration, saveCalibration,
  inspectModel: async (...a) => {
    let mod;
    try { mod = await import('../../core/gguf.mjs'); } catch { return null; }
    return mod.inspectModel ? {inspectModel: mod.inspectModel, kvCacheBytes: mod.kvCacheBytes} : null;
  }
};

function measuredFromInference(report, UsageError) {
  if (!report || report.schema !== 'localsutra.inference.v1' || !Array.isArray(report.samples)) throw new UsageError('--infer-report must be a localsutra.inference.v1 report');
  const rate = s => (s && Number.isFinite(s.reportedTokensPerSecond) && s.reportedTokensPerSecond > 0 ? s.reportedTokensPerSecond : null);
  const warm = report.samples.filter(s => s?.phase === 'warm').map(rate).filter(v => v !== null);
  const all = report.samples.map(rate).filter(v => v !== null);
  const use = warm.length ? warm : all;
  if (!use.length) throw new UsageError('The inference report has no runtime-reported tokens per second');
  return {value: median(use), basis: warm.length ? 'median of warm samples' : 'median of all samples (no warm sample reported)', samples: use.length};
}

export default {
  name: 'speed',
  bool: ['calibrate', 'trust-unsealed'],
  value: ['model', 'bytes-per-token', 'context', 'infer-report', 'profile', 'threads', 'megabytes'],
  help: '  speed  [--model FILE|ollama:NAME] [--bytes-per-token N] [--context N] [--infer-report FILE] [--calibrate] [--profile FILE] [--trust-unsealed] [--threads N] [--megabytes N]\n         estimate decode/prefill tokens per second as a range from a measured RAM bandwidth test; compare with an infer report',
  async run(o, h) {
    const context = h.int(o, 'context', 0, 4000000, 4096);
    const threads = o.threads === undefined ? undefined : h.int(o, 'threads', 1, 32, 1);
    const megabytes = h.int(o, 'megabytes', 1, 1024, 256);
    if (o.calibrate && !o['infer-report']) throw new h.UsageError('--calibrate needs --infer-report');
    const inputs = {contextTokens: {value: context, label: 'user-supplied'}};

    let active, kvPerToken = 0, params = null, model = null;
    if (o.model) {
      const m = await deps.inspectModel();
      if (!m) {
        if (o['bytes-per-token'] === undefined) throw new h.UsageError('Model inspection (core/gguf.mjs) is not available in this build. Pass --bytes-per-token N instead.');
      } else {
        const info = await m.inspectModel(String(o.model));
        active = info.activeWeightBytes;
        if (typeof m.kvCacheBytes === 'function') kvPerToken = m.kvCacheBytes(info, Math.max(context, 1)) / Math.max(context, 1);
        if (info.quantBitsPerWeightEffective > 0) params = active * 8 / info.quantBitsPerWeightEffective;
        model = {source: info.source ?? null, sha256: info.sha256 ?? null, activeWeightBytes: active, quantisation: info.quantisation ?? null, label: 'from model file header'};
        inputs.kvBytesPerToken = {value: kvPerToken, label: 'estimated'};
        if (params) inputs.params = {value: params, label: 'estimated'};
      }
    }
    if (active === undefined) {
      if (o['bytes-per-token'] === undefined) throw new h.UsageError('Pass --model FILE|ollama:NAME or --bytes-per-token N');
      active = h.int(o, 'bytes-per-token', 1, 1e15, 1);
      inputs.bytesPerToken = {value: active, label: 'user-supplied'};
    }

    let profile = null, gpu = null;
    if (o.profile) {
      try { profile = h.acceptHardwareProfile(await h.loadJSON(o.profile), {trustUnsealed: Boolean(o['trust-unsealed']), fileName: path.basename(o.profile)}); }
      catch (e) { throw new h.UnsafeError(e.message); }
      gpu = gpuBandwidth(profile.report.profile ?? profile.report);
      inputs.profile = {trust: profile.trust, sha256: profile.profileSha256};
    }

    const bandwidth = await deps.measureBandwidth({bytes: megabytes * 1024 * 1024, ...(threads ? {threads} : {})});
    const compute = deps.measureCompute({});
    const args = {activeWeightBytes: active, contextTokens: context, kvBytesPerToken: kvPerToken, bandwidth: bandwidth.totalGBs.median, computeGflops: compute.gflops.median, params: params ?? undefined};
    let prediction = predictSpeed({...args, device: 'cpu'});
    const raw = prediction;
    const id = machineId();
    const cal = await deps.loadCalibration();
    prediction = applyCalibration(prediction, cal, id);
    if (gpu?.devices.length) gpu = {...gpu, prediction: predictSpeed({activeWeightBytes: active, contextTokens: context, kvBytesPerToken: kvPerToken, bandwidth: gpu.devices[0].bandwidthGBs, device: 'gpu'})};

    let measured = null, calibrationInfo = prediction.calibration ?? null;
    if (o['infer-report']) {
      const rep = await h.loadJSON(o['infer-report']);
      if (!verifySeal(rep)) throw new h.UnsafeError('The inference report seal does not match. Refusing to compare.');
      const m = measuredFromInference(rep, h.UsageError);
      measured = {...predictedVsMeasured(prediction, m.value), basis: m.basis, runtimeReportSamples: m.samples, model: rep.model ?? null};
      if (o.calibrate) {
        const saved = await deps.saveCalibration(recordCalibration(cal, id, m.value / raw.likely, null));
        calibrationInfo = {...(calibrationInfo ?? {}), saved: true, file: path.basename(saved), note: 'Saved because --calibrate was passed. Applies to later runs.'};
      }
    }
    return speedReport({prediction, inputs, measured, calibration: calibrationInfo, bandwidth, compute, gpu, model});
  }
};
