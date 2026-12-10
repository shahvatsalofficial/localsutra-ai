// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
// Evidence labels for every number in every report.
//
// Reports are sealed and produced by many modules, so labels live in ONE registry here instead of inside each report.
// A rule says, for a path pattern in a report schema: where the number comes from (source), which method made it, the
// plain-words formula or command, and where its range or assumptions are. Reports are never changed by this module.
//
// Sources: measured | runtime-reported | estimated | user-supplied | unknown, plus 'structural' for bookkeeping that
// describes the report itself (counts, indexes, format versions). Never use 'structural' for a measurement.
//
// Paths are dotted, array indexes are plain numbers: estimate.rangeGB.likely, results.0.after.weightsGB.
// A key that contains a dot is written with a backslash: a\.b.
// In a rule path: * is one segment, ** is any number of segments (including none).

export const LABELS = Object.freeze(['measured', 'runtime-reported', 'estimated', 'user-supplied', 'unknown']);
export const STRUCTURAL = 'structural';
export const SOURCES = Object.freeze([...LABELS, STRUCTURAL]);

const MAX_DEPTH = 40, MAX_LEAVES = 20000;
const isObj = v => v !== null && typeof v === 'object';
const isNum = v => typeof v === 'number' && Number.isFinite(v);

// ------------------------------------------------------------------ path helpers

export function parsePath(text) {
  if (typeof text !== 'string' || text === '') return [];
  const out = [];
  let cur = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '\\' && (text[i + 1] === '.' || text[i + 1] === '\\')) { cur += text[i + 1]; i += 1; }
    else if (c === '.') { out.push(cur); cur = ''; }
    else cur += c;
  }
  out.push(cur);
  return out;
}
const escSeg = s => String(s).replaceAll('\\', '\\\\').replaceAll('.', '\\.');
export const joinPath = segs => segs.map(escSeg).join('.');

function getAt(root, segs) {
  let cur = root;
  for (const s of segs) {
    if (!isObj(cur) || !Object.hasOwn(cur, s)) return undefined;
    cur = cur[s];
  }
  return cur;
}

// Returns the list of segments captured by each * (in order) or null. ** captures nothing.
function match(pattern, segs, pi = 0, si = 0, caps = []) {
  if (pi === pattern.length) return si === segs.length ? caps : null;
  const p = pattern[pi];
  if (p === '**') {
    for (let k = si; k <= segs.length; k++) { const r = match(pattern, segs, pi + 1, k, caps); if (r) return r; }
    return null;
  }
  if (si >= segs.length) return null;
  if (p === '*') return match(pattern, segs, pi + 1, si + 1, [...caps, segs[si]]);
  return p === segs[si] ? match(pattern, segs, pi + 1, si + 1, caps) : null;
}

// Replaces the n-th * of a template with the n-th captured segment (a template may name another field of the same row).
function fill(template, caps) {
  let n = 0;
  return parsePath(template).map(s => (s === '*' ? (caps[n++] ?? '*') : s));
}

// ------------------------------------------------------------------ rule builders

const COMMAND_KINDS = new Set(['measured', 'runtime-reported', 'user-supplied']);
const rule = (source, path, method, how, extra = {}) => {
  const r = {path, source, method, ...(COMMAND_KINDS.has(source) ? {command: how} : {formula: how}), ...extra};
  if (source === 'estimated' && !r.range && !r.assumptions) throw new Error(`Estimated rule without range or assumptions: ${path}`);
  return r;
};
const measured = (path, method, how, extra) => rule('measured', path, method, how, extra);
const reported = (path, method, how, extra) => rule('runtime-reported', path, method, how, extra);
const supplied = (path, method, how, extra) => rule('user-supplied', path, method, how, extra);
const estimated = (path, method, how, extra) => rule('estimated', path, method, how, extra);
const structural = (path, how, extra) => rule(STRUCTURAL, path, 'structural.bookkeeping.v1', how, extra);
// The label is written in the report next to the value (the nearest ancestor object with a label field, or labelFrom).
const inline = (path, method, how, extra) => ({path, source: 'unknown', inline: true, method, formula: how, ...extra});

const prefixed = (rules, p) => rules.map(r => ({
  ...r, path: p + r.path,
  ...(r.range ? {range: p + r.range} : {}), ...(r.assumptions ? {assumptions: p + r.assumptions} : {}), ...(r.inputs ? {inputs: r.inputs.map(i => p + i)} : {}),
  ...(r.labelFrom ? {labelFrom: p + r.labelFrom} : {}), ...(r.resolveRoot ? {resolveRoot: p + r.resolveRoot} : {})
}));

// ------------------------------------------------------------------ resolvers (value-specific labels)

// Header values of a model file are read from the file (gguf). For safetensors they come from an explicit config.json.
const fromConfig = (formatPath, extra = {}) => ({
  ...extra,
  resolve: ({report, caps}) => (getAt(report, fill(formatPath, caps)) === 'safetensors'
    ? {source: 'user-supplied', method: 'safetensors.config.v1', command: 'config.json passed explicitly with --config (a safetensors file has no layer or head metadata)'} : null)
});
// Mixture-of-experts active bytes are a formula over equal-sized experts; a dense model reads every weight.
const activeBytes = (expertsPath, extra = {}) => ({
  ...extra,
  resolve: ({report, caps}) => {
    const n = getAt(report, fill(expertsPath, caps));
    return isNum(n) && n > 1 ? {source: 'estimated', method: 'model.moe.active.v1', formula: 'non-expert tensor bytes + (experts used / experts) x expert tensor bytes (experts assumed equal size)', assumptions: 'activeWeightNote'} : null;
  }
});
const cpuOrGpu = (devicePath, extra = {}) => ({
  ...extra,
  resolve: ({report, caps}) => (getAt(report, fill(devicePath, caps)) === 'gpu'
    ? {source: 'estimated', method: 'speed.gpu.vendor-table.v1', formula: 'vendor-table peak memory bandwidth for the GPU (never measured by this tool)', assumptions: 'note'} : null)
});
const afterIsWhatIf = extra => ({
  ...extra,
  resolve: ({report}) => {
    const c = report?.inputs?.change;
    return isObj(c) && (c.vramGB != null || c.gpuId != null) ? {source: 'user-supplied', method: 'whatif.change.v1', command: 'the vramGB or gpuId given in --what-if (a hypothetical GPU)'} : null;
  }
});
const byVendor = (vendorPath, extra = {}) => ({
  ...extra,
  resolve: ({report, caps}) => {
    const v = getAt(report, fill(vendorPath, caps));
    if (v === 'nvidia' || v === 'amd') return {source: 'measured'};
    if (v === 'apple') return {source: 'estimated', method: 'hardware.apple.unified.v1', formula: 'GPU working set = 2/3 of RAM (under 36 GiB) or 3/4, unless iogpu.wired_limit_mb is set', assumptions: 'machines.*.gpuStatus'};
    return null;
  }
});

// ------------------------------------------------------------------ the rules

const COMMON = [
  structural('**.canonicalVersion', 'version number of the canonical JSON form used for the SHA-256 seal'),
  structural('**.evidence.canonicalVersion', 'version number of the canonical JSON form used for the SHA-256 seal')
];

const FIT = [
  supplied('model.parametersB', 'catalog.descriptor.v1', 'parametersB in the model descriptor (catalog file)'),
  supplied('model.bitsPerWeight', 'catalog.descriptor.v1', 'bitsPerWeight in the model descriptor (catalog file)'),
  supplied('model.contextTokens', 'catalog.descriptor.v1', 'contextTokens in the model descriptor, default 4096'),
  estimated('estimate.weightsGB', 'fit.weights.v1', 'parametersB x bitsPerWeight / 8', {range: 'estimate.rangeGB', inputs: ['model.parametersB', 'model.bitsPerWeight']}),
  estimated('estimate.kvCacheGB', 'fit.kv.v1', 'kvBytesPerToken (from the descriptor) x contextTokens / 1e9', {assumptions: 'estimate.assumptions', inputs: ['model.contextTokens']}),
  estimated('estimate.overheadGB', 'fit.overhead.v1', 'extraOverheadGB from the descriptor, or an assumed 1.0 GB', {assumptions: 'estimate.assumptions'}),
  estimated('estimate.multiplier', 'fit.headroom.v1', 'headroom factor for the likely case, default 1.35 (an assumption)', {assumptions: 'estimate.assumptions'}),
  estimated('estimate.reserveGB', 'fit.reserve.v1', '0.5 GB held back for the operating system (an assumption)', {assumptions: 'estimate.assumptions'}),
  estimated('estimate.rangeGB.best', 'fit.heuristic.v1', 'weights x 1.15 + overhead + KV cache', {range: 'estimate.rangeGB', assumptions: 'estimate.assumptions', inputs: ['estimate.weightsGB', 'estimate.overheadGB', 'estimate.kvCacheGB']}),
  estimated('estimate.rangeGB.likely', 'fit.heuristic.v1', 'weights x headroom (default 1.35) + overhead + KV cache', {range: 'estimate.rangeGB', assumptions: 'estimate.assumptions', inputs: ['estimate.weightsGB', 'estimate.multiplier', 'estimate.overheadGB', 'estimate.kvCacheGB']}),
  estimated('estimate.rangeGB.worst', 'fit.heuristic.v1', 'weights x 1.5 + overhead + KV cache', {range: 'estimate.rangeGB', assumptions: 'estimate.assumptions', inputs: ['estimate.weightsGB', 'estimate.overheadGB', 'estimate.kvCacheGB']}),
  estimated('estimate.estimatedRequiredGB', 'fit.heuristic.v1', 'same as rangeGB.likely: weights x headroom + overhead + KV cache', {range: 'estimate.rangeGB', assumptions: 'estimate.assumptions', inputs: ['estimate.weightsGB', 'estimate.multiplier', 'estimate.overheadGB', 'estimate.kvCacheGB']}),
  measured('estimate.vram.vramGB', 'fit.vram.copy.v1', 'total VRAM from the hardware profile (vendor tool such as nvidia-smi), divided by 1e9. Copied, not measured by fit', {note: 'Only evaluated when the profile reports free VRAM'}),
  measured('estimate.vram.freeVramGB', 'fit.vram.copy.v1', 'free VRAM from the hardware profile (vendor tool such as nvidia-smi), divided by 1e9. Copied, not measured by fit'),
  measured('hardware.freeRamGB', 'fit.hardware.copy.v1', 'freeRamBytes from the hardware profile (operating system) / 1e9'),
  estimated('hardware.usableRamGB', 'fit.usable.v1', 'max(0, freeRamGB - 0.5 GB reserve)', {assumptions: 'estimate.assumptions', inputs: ['hardware.freeRamGB', 'estimate.reserveGB']})
];

const FLEET_ROWS = [
  measured('machines.*.cpuLogical', 'hardware.cpu.count', 'cpuLogical copied from the submitted hardware profile (os.cpus().length on that machine)'),
  measured('machines.*.ramBytes', 'hardware.ram.total', 'ramBytes copied from the submitted hardware profile (os.totalmem() on that machine)'),
  measured('machines.*.freeRamBytes', 'hardware.ram.available', 'freeRamBytes copied from the submitted hardware profile; changes constantly'),
  byVendor('machines.*.gpuVendor', {path: 'machines.*.vramBytes', source: 'unknown', method: 'hardware.gpu.copy.v1', command: 'vramBytes copied from the submitted profile (vendor tool); label depends on the GPU vendor'}),
  byVendor('machines.*.gpuVendor', {path: 'machines.*.freeVramBytes', source: 'unknown', method: 'hardware.gpu.copy.v1', command: 'freeVramBytes copied from the submitted profile (vendor tool); label depends on the GPU vendor'})
];

const MODEL_HEADER = ['layers', 'embeddingLength', 'headCount', 'headDim', 'keyLength', 'valueLength', 'feedForwardLength', 'vocabSize', 'contextLength', 'experts', 'expertsUsed', 'slidingWindow'];
const modelHeaderRules = (prefix, formatPath, mapPath = k => k) => MODEL_HEADER.map(k => measured(prefix + mapPath(k), 'gguf.header.v3', `${k} read from the GGUF metadata (header only, no tensor data)`, fromConfig(formatPath)));

const SPEED_PRED = p => [
  estimated(`${p}.low`, 'speed.decode.v1', 'low end: usable bandwidth (0.55 of the figure) / bytes read per token', {range: `${p}.decodeTokensPerSecond`, assumptions: `${p}.assumptions`, inputs: [`${p}.bandwidthGBs`, `${p}.bytesPerToken`]}),
  estimated(`${p}.likely`, 'speed.decode.v1', 'likely: usable bandwidth (0.70 of the figure) / bytes read per token', {range: `${p}.decodeTokensPerSecond`, assumptions: `${p}.assumptions`, inputs: [`${p}.bandwidthGBs`, `${p}.bytesPerToken`]}),
  estimated(`${p}.high`, 'speed.decode.v1', 'high end: usable bandwidth (0.85 of the figure) / bytes read per token', {range: `${p}.decodeTokensPerSecond`, assumptions: `${p}.assumptions`, inputs: [`${p}.bandwidthGBs`, `${p}.bytesPerToken`]}),
  estimated(`${p}.decodeTokensPerSecond.*`, 'speed.decode.v1', 'decode tokens/s = usable bandwidth (0.55 to 0.85 of the figure) / bytes read per token', {range: `${p}.decodeTokensPerSecond`, assumptions: `${p}.assumptions`, inputs: [`${p}.bandwidthGBs`, `${p}.bytesPerToken`]}),
  estimated(`${p}.prefillTokensPerSecond.*`, 'speed.prefill.v1', 'prefill tokens/s = achievable GFLOP/s (0.5 to 1.0 of the measured single-thread figure) / (2 x parameters)', {range: `${p}.prefillTokensPerSecond`, assumptions: `${p}.assumptions`}),
  estimated(`${p}.bytesPerToken`, 'speed.bytes.v1', 'active weight bytes + KV bytes per token x context tokens', {assumptions: `${p}.assumptions`}),
  cpuOrGpu(`${p}.device`, measured(`${p}.bandwidthGBs`, 'speed.bandwidth.copy.v1', 'median of the typed-array copy test run by this tool (CPU / system RAM, not GPU)'))
];

const MEASURE_LABELLED = [
  inline('runs.*.*.value', 'measure.run.v1', 'one value per run; label written beside it. measured = this client clock; runtime-reported = the runtime counters', {assumptions: 'limitations'}),
  structural('runs.*.run', 'run number (1, 2, 3 ...)'),
  inline('sweep.*.*.value', 'measure.sweep.v1', 'one value per context size; label written beside it', {assumptions: 'limitations'}),
  structural('sweep.*.run', 'run number'),
  supplied('sweep.*.numCtx', 'measure.sweep.v1', 'context size sent as num_ctx for this sweep point (default 1024, 4096, 8192, 16384)'),
  inline('model.details.*.value', 'measure.model.details.v1', 'model detail reported by the runtime (/api/show); label written beside it'),
  inline('model.placementDetail.*.value', 'measure.placement.v1', 'size and VRAM share from the runtime (/api/ps); vramFraction = size_vram / size'),
  inline('server.*.value', 'measure.server.v1', 'value read from the runtime server endpoint; label written beside it'),
  structural('server.slots.count', 'number of slots the server listed'),
  reported('server.metrics.whitelist.*', 'measure.metrics.v1', 'gauge or counter from the llama.cpp /metrics endpoint (whitelisted names only)'),
  supplied('numPredict', 'measure.options.v1', 'tokens to generate per run (--num-predict or the default 48)'),
  structural('runsRequested', 'how many runs were requested')
];
const MEASURE_STATS = ['phases.*.*', 'ci.*'].flatMap(base => [
  structural(`${base}.n`, 'number of successful runs in the statistic'),
  structural(`${base}.level`, 'confidence level used for the interval (0.95)'),
  structural(`${base}.tCritical`, 'Student t critical value for n - 1 degrees of freedom (table constant)'),
  inline(`${base}.*`, 'measure.stats.v1', 'mean, min, max, stdev and the 95 % interval of the per-run values; same label as those values')
]);

export const REGISTRY = {
  'localsutra.hardware.v1': [
    measured('profile.cpuLogical', 'hardware.cpu.count', 'os.cpus().length'),
    measured('profile.ramBytes', 'hardware.ram.total', 'os.totalmem()'),
    measured('profile.freeRamBytes', 'hardware.ram.available', 'MemAvailable (Linux), vm_stat (macOS), Windows free physical memory, else os.freemem(); the one used is in profile.memorySource. Swap is not counted'),
    estimated('profile.systemMemoryBytesEstimate', 'hardware.ram.used.v1', 'ramBytes - freeRamBytes (memory the system says is not available to programs)', {assumptions: 'limitations', inputs: ['profile.ramBytes', 'profile.freeRamBytes']}),
    structural('profile.gpu.devices.*.index', 'position or id the vendor tool gave the device'),
    measured('profile.gpu.devices.*.pcieLinkGen', 'hardware.gpu.nvidia.v1', 'nvidia-smi --query-gpu=pcie.link.gen.current'),
    measured('profile.gpu.devices.*.pcieLinkWidth', 'hardware.gpu.nvidia.v1', 'nvidia-smi --query-gpu=pcie.link.width.current'),
    measured('profile.gpu.devices.*.powerLimitWatts', 'hardware.gpu.nvidia.v1', 'nvidia-smi --query-gpu=power.limit'),
    measured('profile.gpu.devices.*.gpuCores', 'hardware.gpu.apple.v1', 'system_profiler SPDisplaysDataType -json (sppci_cores)'),
    measured('profile.gpu.devices.*.ramBytes', 'hardware.gpu.apple.v1', 'sysctl -n hw.memsize'),
    inline('profile.gpu.devices.*.vramBytes', 'hardware.gpu.vram.v1', 'VRAM from the vendor tool that found the device; the label beside it says which kind (Apple unified memory is an estimate unless iogpu.wired_limit_mb is set)', {assumptions: 'profile.gpu.devices.*.wiredLimitRule'}),
    inline('profile.gpu.devices.*.freeVramBytes', 'hardware.gpu.vram.v1', 'free VRAM from the vendor tool that found the device; the label beside it says which kind', {assumptions: 'profile.gpu.devices.*.wiredLimitRule'}),
    inline('profile.gpu.vramBytes', 'hardware.gpu.vram.v1', 'VRAM of the largest device (see profile.gpu.devices); label taken from profile.gpu.totals.label', {labelFrom: 'profile.gpu.totals.label'}),
    inline('profile.gpu.freeVramBytes', 'hardware.gpu.vram.v1', 'free VRAM of the largest device; label taken from profile.gpu.totals.label', {labelFrom: 'profile.gpu.totals.label'}),
    structural('profile.gpu.totals.deviceCount', 'number of devices in profile.gpu.devices'),
    inline('profile.gpu.totals.*', 'hardware.gpu.totals.v1', 'sum over devices that report the figure; unknown VRAM is excluded, never counted as zero'),
    measured('profile.gpu.mig.instanceCount', 'hardware.gpu.mig.v1', 'nvidia-smi -L (count of MIG instances)'),
    measured('profile.storage.freeBytes', 'hardware.disk.free', 'fs.statfsSync of the working directory volume (free blocks x block size)'),
    ...COMMON
  ],
  'localsutra.fit.v1': [...FIT, ...COMMON],
  'localsutra.catalog.v1': [
    structural('summary.total', 'number of models in the catalog'),
    estimated('summary.*', 'fit.catalog.tally.v1', 'number of models whose heuristic fit category is this one', {assumptions: 'results.0.estimate.assumptions'}),
    ...prefixed(FIT, 'results.*.'),
    ...COMMON
  ],
  'localsutra.runtime.v1': [
    measured('httpStatus', 'runtime.probe.http.v1', 'HTTP status code of the loopback GET (observed by this tool)'),
    reported('models.*.sizeBytes', 'runtime.ollama.tags.v1', 'size field of Ollama GET /api/tags'),
    ...COMMON
  ],
  'localsutra.inference.v1': [
    structural('runs', 'number of runs requested'),
    structural('samples.*.run', 'run number'),
    measured('samples.*.wallMs', 'infer.wall.v1', 'process.hrtime around the HTTP request, includes HTTP overhead and model load on the first run'),
    measured('samples.*.processRssBeforeBytes', 'infer.rss.v1', 'process.memoryUsage().rss of this CLI (not of the runtime)'),
    measured('samples.*.processRssAfterBytes', 'infer.rss.v1', 'process.memoryUsage().rss of this CLI (not of the runtime)'),
    reported('samples.*.evalTokens', 'ollama.eval_count.v1', 'eval_count in the Ollama /api/generate response'),
    reported('samples.*.evalDurationNs', 'ollama.eval_duration.v1', 'eval_duration (nanoseconds) in the Ollama /api/generate response'),
    reported('samples.*.reportedTokensPerSecond', 'ollama.tokens-per-second.v1', 'eval_count / (eval_duration / 1e9), both counters reported by Ollama', {inputs: ['samples.*.evalTokens', 'samples.*.evalDurationNs']}),
    structural('timing.samples', 'number of wall-time samples'),
    measured('timing.*', 'infer.timing.v1', 'summary statistic (mean, median, p95, min, max, stdev) of the measured wall times'),
    ...COMMON
  ],
  'localsutra.benchmark.v1': [
    structural('runs', 'number of timed runs'),
    supplied('iterations', 'benchmark.options.v1', '--iterations (default 100000)'),
    structural('samples.*.checksum', 'result of the deterministic integer loop, used to check every run did the same work'),
    measured('samples.*.wallMs', 'benchmark.wall.v1', 'process.hrtime around the synthetic CPU loop (not AI inference)'),
    measured('samples.*.cpuUserMs', 'benchmark.cpu.v1', 'process.cpuUsage().user / 1000'),
    measured('samples.*.cpuSystemMs', 'benchmark.cpu.v1', 'process.cpuUsage().system / 1000'),
    measured('samples.*.processRssBytes', 'benchmark.rss.v1', 'process.memoryUsage().rss of this CLI'),
    structural('statistics.*.samples', 'number of samples in the statistic'),
    measured('statistics.*.*', 'benchmark.stats.v1', 'summary statistic (mean, median, p95, min, max, stdev) of the measured samples'),
    ...COMMON
  ],
  'localsutra.compare.v1': [
    measured('aMedianMs', 'compare.median.v1', 'median wall time copied from benchmark report A'),
    measured('bMedianMs', 'compare.median.v1', 'median wall time copied from benchmark report B'),
    measured('ratio', 'compare.ratio.v1', 'aMedianMs / bMedianMs (a ratio of two measured medians)', {inputs: ['aMedianMs', 'bMedianMs']}),
    ...COMMON
  ],
  'localsutra.privacy.v1': [...COMMON],
  'localsutra.audit.v1': [
    structural('assurance.*', 'count of audit checks by result'),
    ...COMMON
  ],
  'localsutra.model.v1': [
    ...modelHeaderRules('', 'format'),
    {...measured('headCountKv', 'gguf.header.v3', 'head_count_kv read from the file', fromConfig('format')), resolve: ({report}) => (report?.headCountKvSource === 'defaulted_to_head_count'
      ? {source: 'estimated', method: 'model.kv-heads.default.v1', formula: 'the file has no head_count_kv, so the number of attention heads is used (multi-head attention assumed)', assumptions: 'headCountKvSource'}
      : report?.format === 'safetensors' ? {source: 'user-supplied', method: 'safetensors.config.v1', command: 'num_key_value_heads in the config.json passed with --config'} : null)},
    measured('ggufVersion', 'gguf.header.v3', 'version field of the GGUF header'),
    measured('tensorCount', 'gguf.header.v3', 'tensor count in the header'),
    measured('parameters', 'gguf.tensors.v3', 'sum of tensor element counts from the tensor table'),
    measured('weightBytes', 'gguf.tensors.v3', 'sum of tensor sizes from the ggml block layout of every tensor'),
    activeBytes('experts', measured('activeWeightBytes', 'gguf.tensors.v3', 'dense: every weight is read per token, so equals weightBytes')),
    measured('expertBytes', 'gguf.tensors.v3', 'sum of ffn_*_exps tensor sizes'),
    measured('nonExpertBytes', 'gguf.tensors.v3', 'weightBytes - expertBytes'),
    measured('embeddingBytes', 'gguf.tensors.v3', 'size of token_embd.weight'),
    measured('outputBytes', 'gguf.tensors.v3', 'size of output.weight'),
    measured('quantBitsPerWeightEffective', 'gguf.tensors.v3', 'weightBytes x 8 / parameters', {inputs: ['weightBytes', 'parameters']}),
    measured('headerBytes', 'gguf.header.v3', 'number of header bytes read'),
    measured('fileSizeBytes', 'gguf.file.v3', 'file size from fs.stat'),
    measured('tokenizer.tokens', 'gguf.header.v3', 'length of tokenizer.ggml.tokens'),
    measured('tokenizer.bos', 'gguf.header.v3', 'tokenizer.ggml.bos_token_id'),
    measured('tokenizer.eos', 'gguf.header.v3', 'tokenizer.ggml.eos_token_id'),
    measured('tensorTypes.*.bytes', 'gguf.tensors.v3', 'bytes of all tensors of this type'),
    measured('tensorTypes.*.tensors', 'gguf.tensors.v3', 'number of tensors of this type'),
    measured('tensorsOutsideFile', 'gguf.tensors.v3', 'tensors whose data lies beyond the end of the file'),
    measured('unknownTensors', 'gguf.tensors.v3', 'tensors of a type this tool does not know'),
    ...COMMON
  ],
  'localsutra.exactfit.v1': [
    supplied('inputs.contextTokens', 'exactfit.options.v1', '--context (default 4096)'),
    supplied('inputs.ubatch', 'exactfit.options.v1', 'micro-batch size, default 512'),
    ...['contextLength', 'layers', 'experts', 'expertsUsed'].map(k => measured(`model.${k}`, 'gguf.header.v3', `${k} read from the model file header`, fromConfig('model.format'))),
    measured('memory.weights.bytes', 'gguf.tensors.v3', 'sum of tensor sizes read from the model file header'),
    measured('memory.weights.gb', 'gguf.tensors.v3', 'weights bytes / 1e9', {inputs: ['memory.weights.bytes']}),
    activeBytes('model.experts', measured('memory.activeWeights.bytes', 'gguf.tensors.v3', 'dense: every weight is read per token, so equals the weights bytes')),
    activeBytes('model.experts', measured('memory.activeWeights.gb', 'gguf.tensors.v3', 'active weight bytes / 1e9')),
    measured('memory.embeddingOutputOverhead.bytes', 'gguf.tensors.v3', 'embedding + output tensor sizes from the header (already inside the weights)'),
    measured('memory.embeddingOutputOverhead.gb', 'gguf.tensors.v3', 'embedding + output bytes / 1e9'),
    estimated('memory.kvCache.bytes', 'exactfit.kv.v1', 'sum over layers of kvHeads x (keyDim + valueDim) x bytes per element x contextTokens', {assumptions: 'assumptions', inputs: ['inputs.contextTokens', 'memory.kvCache.bytesPerToken']}),
    estimated('memory.kvCache.gb', 'exactfit.kv.v1', 'KV cache bytes / 1e9', {assumptions: 'assumptions', inputs: ['memory.kvCache.bytes']}),
    estimated('memory.kvCache.bytesPerToken', 'exactfit.kv.v1', 'sum over layers of kvHeads x (keyDim + valueDim) x bytes per element (f16 2, q8_0 1.0625, q4_0 0.5625)', {assumptions: 'assumptions'}),
    estimated('memory.computeBuffer.likelyGB', 'exactfit.compute.v1', 'activations + attention scores + logits (see assumptions for the formula)', {range: 'memory.computeBuffer.rangeGB', assumptions: 'assumptions'}),
    estimated('memory.computeBuffer.rangeGB.*', 'exactfit.compute.v1', 'low = 0.5 x (activations + scores) + logits; high = 1.5 x (activations + scores) + logits x ubatch', {range: 'memory.computeBuffer.rangeGB', assumptions: 'assumptions'}),
    estimated('memory.totalGB.*', 'exactfit.total.v1', 'weights (measured) + KV cache (estimated) + compute buffer low / likely / high (estimated)', {range: 'memory.totalGB', assumptions: 'assumptions', inputs: ['memory.weights.bytes', 'memory.kvCache.bytes']}),
    measured('hardware.freeRamGB', 'exactfit.hardware.copy.v1', 'freeRamBytes from the hardware profile (operating system) / 1e9'),
    estimated('hardware.usableRamGB', 'exactfit.usable.v1', 'max(0, freeRamGB - 0.5 GB reserve)', {assumptions: 'assumptions', inputs: ['hardware.freeRamGB', 'hardware.reserveGB']}),
    estimated('hardware.reserveGB', 'exactfit.reserve.v1', '0.5 GB held back for the operating system (an assumption)', {assumptions: 'assumptions'}),
    measured('hardware.freeVramGB', 'exactfit.hardware.copy.v1', 'free VRAM from the hardware profile (vendor tool) / 1e9. Copied, not measured by exactfit'),
    estimated('fit.maxContextThatFits.*', 'exactfit.maxctx.v1', 'largest context where usable memory >= the likely total, found by bisection and capped at the trained context', {assumptions: 'assumptions'}),
    structural('fit.table.*.contextTokens', 'fixed context sizes of the table: 4096, 8192, 16384, 32768, 131072'),
    estimated('fit.table.*.kvCacheGB', 'exactfit.kv.v1', 'KV cache for this context / 1e9', {assumptions: 'assumptions'}),
    estimated('fit.table.*.computeBufferGB', 'exactfit.compute.v1', 'likely compute buffer for this context / 1e9', {range: 'fit.table.*.requiredGB', assumptions: 'assumptions'}),
    estimated('fit.table.*.requiredGB.*', 'exactfit.total.v1', 'weights + KV cache + compute buffer (low / likely / high) for this context', {range: 'fit.table.*.requiredGB', assumptions: 'assumptions'}),
    ...COMMON
  ],
  'localsutra.speed.v1': [
    ...SPEED_PRED('prediction'),
    estimated('prediction.calibration.medianRatio', 'speed.calibration.v1', 'median of measured / predicted tokens per second over earlier local runs', {assumptions: 'prediction.calibration.note'}),
    structural('prediction.calibration.samples', 'number of earlier runs used'),
    estimated('prediction.calibration.rangeShrinkFactor', 'speed.calibration.v1', 'max(0.4, 1 / sqrt(samples)): how much the range is narrowed', {assumptions: 'prediction.calibration.note'}),
    estimated('calibration.medianRatio', 'speed.calibration.v1', 'median of measured / predicted tokens per second over earlier local runs', {assumptions: 'calibration.note'}),
    structural('calibration.samples', 'number of earlier runs used'),
    estimated('calibration.rangeShrinkFactor', 'speed.calibration.v1', 'max(0.4, 1 / sqrt(samples)): how much the range is narrowed', {assumptions: 'calibration.note'}),
    ...SPEED_PRED('gpu.prediction'),
    estimated('gpu.devices.*.bandwidthGBs', 'speed.gpu.vendor-table.v1', 'peak memory bandwidth quoted from the vendor spec table in the hardware profile (never measured by this tool)', {assumptions: 'gpu.note'}),
    structural('bandwidth.threads', 'threads used by the copy test'),
    structural('bandwidth.bytes', 'size of the buffer copied by the test'),
    structural('bandwidth.bytesPerThread', 'buffer size per thread'),
    structural('bandwidth.roundsRequested', 'rounds asked for'),
    structural('bandwidth.roundsCompleted', 'rounds that finished'),
    structural('bandwidth.maxSeconds', 'time limit of the test'),
    structural('bandwidth.*.samples', 'number of rounds in the statistic'),
    measured('bandwidth.*.*', 'speed.bandwidth.copy.v1', 'GB/s of a typed-array copy run in worker threads (CPU / system RAM, not GPU); median, min, max, stdev over the rounds'),
    structural('compute.size', 'matrix size of the multiply test'),
    structural('compute.rounds', 'rounds of the multiply test'),
    structural('compute.checksum', 'two matrix cells, used to prove the multiply ran'),
    structural('compute.gflops.samples', 'number of rounds in the statistic'),
    measured('compute.gflops.*', 'speed.compute.matmul.v1', '2 x n^3 / seconds / 1e9 for a single-thread JavaScript matrix multiply (a floor, not hardware peak); median, min, max, stdev'),
    inline('inputs.*.value', 'speed.inputs.v1', 'input of the estimate; the label written beside it says whether it was supplied or estimated', {assumptions: 'prediction.assumptions'}),
    estimated('model.activeWeightBytes', 'speed.model.active.v1', 'dense: sum of tensor bytes from the model file header; mixture-of-experts: non-expert + (used / experts) x expert bytes', {assumptions: 'prediction.assumptions'}),
    reported('measuredComparison.measured', 'speed.measured.v1', 'median reportedTokensPerSecond of the warm samples of an infer report (counters reported by the runtime)'),
    estimated('measuredComparison.predicted*', 'speed.compare.v1', 'the predicted low / likely / high tokens per second, copied for comparison', {range: 'prediction.decodeTokensPerSecond', assumptions: 'prediction.assumptions'}),
    estimated('measuredComparison.errorPercent', 'speed.compare.v1', '(predicted likely - measured) / measured x 100', {assumptions: 'prediction.assumptions', inputs: ['measuredComparison.predictedLikely', 'measuredComparison.measured']}),
    structural('measuredComparison.runtimeReportSamples', 'number of runtime-reported samples used'),
    ...COMMON
  ],
  'localsutra.measure.v1': [...MEASURE_LABELLED, ...MEASURE_STATS, ...COMMON],
  'localsutra.diagnose.v1': [
    estimated('causes.*.confidence', 'diagnose.confidence.v1', 'heuristic score between 0 and 1 from the rule that matched and the error text; not a probability', {assumptions: 'limitations'}),
    structural('causes.*.rank', 'position in the list, highest confidence first'),
    structural('rulesChecked', 'number of rules evaluated'),
    structural('ruleErrors', 'rules that threw while evaluating'),
    ...COMMON
  ],
  'localsutra.recommend.v1': [
    structural('counts.catalogRows', 'rows in the catalog'),
    structural('counts.taskMatches', 'rows whose task tags include the requested task'),
    estimated('counts.*', 'recommend.tally.v1', 'number of task-matching models in this heuristic fit category', {assumptions: 'limitations'}),
    inline('inputs.*.value', 'recommend.inputs.v1', 'request setting; the label beside it says user-supplied or default (a default is an assumption)', {assumptions: 'limitations'}),
    supplied('inputs.limit', 'recommend.options.v1', '--limit (default 5)'),
    supplied('recommendations.*.parametersB', 'catalog.row.v1', 'parametersB of the catalog row (source URL and date are in the row)'),
    supplied('recommendations.*.bitsPerWeightEffective', 'catalog.row.v1', 'bitsPerWeightEffective of the catalog row'),
    supplied('recommendations.*.contextTokensModel', 'catalog.row.v1', 'trained context length of the catalog row'),
    supplied('recommendations.*.contextTokensRequested', 'recommend.options.v1', '--context (default 4096)'),
    structural('recommendations.*.rank', 'position in the ranked list'),
    estimated('recommendations.*.fit.weightsGB', 'recommend.fit.v1', 'parametersB x bitsPerWeightEffective / 8', {range: 'recommendations.*.fit', assumptions: 'limitations'}),
    estimated('recommendations.*.fit.kvCacheGB', 'recommend.fit.v1', 'layers x kvHeads x headDim x 2 x 2 bytes x context / 1e9', {assumptions: 'limitations'}),
    estimated('recommendations.*.fit.bestGB', 'recommend.fit.v1', 'weights x 1.15 + overhead + KV cache (best); same arithmetic as fit', {range: 'recommendations.*.fit', assumptions: 'limitations'}),
    estimated('recommendations.*.fit.likelyGB', 'recommend.fit.v1', 'weights x 1.35 + overhead + KV cache (likely); same arithmetic as fit', {range: 'recommendations.*.fit', assumptions: 'limitations'}),
    estimated('recommendations.*.fit.worstGB', 'recommend.fit.v1', 'weights x 1.50 + overhead + KV cache (worst); same arithmetic as fit', {range: 'recommendations.*.fit', assumptions: 'limitations'}),
    estimated('recommendations.*.fit.usableRamGB', 'recommend.fit.v1', 'usable RAM after 0.5 GB reserve', {assumptions: 'limitations'}),
    ...COMMON
  ],
  'localsutra.whatsnew.v1': [
    supplied('added.*.parametersB', 'catalog.row.v1', 'parametersB of the catalog row'),
    supplied('changed.*.*.parametersB', 'catalog.row.v1', 'parametersB of the catalog row before / after'),
    structural('summary.*', 'number of rows added, changed or removed between the two catalogs'),
    ...COMMON
  ],
  'localsutra.whatif.v1': [
    structural('inputs.catalog.models', 'number of models compared'),
    structural('inputs.gpuTable.entries', 'rows in the GPU table'),
    supplied('inputs.change.*', 'whatif.change.v1', 'the --what-if value you gave (context, ramAddGB, vramGB, gpuBandwidthGBs ...)'),
    ...['before', 'after'].flatMap(side => [
      supplied(`results.*.${side}.bitsPerWeight`, 'whatif.model.v1', 'bitsPerWeight of the model descriptor, or the quant you asked for'),
      supplied(`results.*.${side}.contextTokens`, 'whatif.model.v1', 'contextTokens of the model descriptor, or the context you asked for'),
      estimated(`results.*.${side}.weightsGB`, 'whatif.weights.v1', 'parametersB x bitsPerWeight / 8', {range: `results.*.${side}.rangeGB`, assumptions: 'limitations'}),
      estimated(`results.*.${side}.kvCacheGB`, 'whatif.kv.v1', 'kvBytesPerToken x contextTokens / 1e9', {assumptions: 'limitations'}),
      estimated(`results.*.${side}.rangeGB.*`, 'whatif.fit.v1', 'weights x 1.15 / headroom / 1.5 + overhead + KV cache (best / likely / worst)', {range: `results.*.${side}.rangeGB`, assumptions: 'limitations'}),
      estimated(`results.*.${side}.usableRamGB`, 'whatif.usable.v1', 'max(0, free RAM - 0.5 GB reserve); free RAM includes any RAM you added', {assumptions: 'limitations'})
    ]),
    afterIsWhatIf(measured('results.*.after.vram.*', 'whatif.vram.v1', 'VRAM from the hardware profile (vendor tool) when no GPU change was asked for')),
    estimated('results.*.*.speed.decodeTokensPerSecond.*', 'whatif.speed.v1', 'decode tokens/s = GPU bandwidth x efficiency (0.55 to 0.85) / bytes read per token', {range: 'results.*.*.speed.decodeTokensPerSecond', assumptions: 'results.*.*.speed.note'}),
    estimated('results.*.*.speed.bandwidthGBs', 'whatif.speed.v1', 'vendor peak GPU memory bandwidth from the GPU table or your --what-if value (never measured)', {assumptions: 'results.*.*.speed.note'}),
    estimated('results.*.*.speed.bytesPerToken', 'whatif.speed.v1', 'active weight bytes, or parameters x bits per weight / 8', {assumptions: 'results.*.*.speed.note'}),
    estimated('results.*.*.speed.efficiency.*', 'whatif.speed.v1', 'assumed share of the vendor peak bandwidth that decoding can use', {assumptions: 'results.*.*.speed.note'}),
    structural('results.*.cheapest.**.tier', 'search tier: 0 quant or context, 1 RAM step, 2 a GPU from the table'),
    structural('results.*.cheapest.**.order', 'position inside the tier'),
    estimated('results.*.cheapest.**.change.*', 'whatif.cheapest.v1', 'smallest RAM step or GPU from the table that reaches a better fit category in the same heuristic', {assumptions: 'results.*.cheapest.ordering'}),
    estimated('results.*.delta.*', 'whatif.delta.v1', 'after minus before, using the estimates above', {assumptions: 'limitations'}),
    structural('summary.total', 'number of models compared'),
    estimated('summary.*.*', 'whatif.tally.v1', 'number of models in this heuristic fit category', {assumptions: 'limitations'}),
    ...COMMON
  ],
  'localsutra.cost.v1': [
    inline('inputs.**.value', 'cost.input.v1', 'an input of the cost sums; the label beside it says user-supplied, estimated or measured', {assumptions: 'limitations'}),
    inline('inputs.**.range.*', 'cost.input.v1', 'low and high of the input range; same label as the value', {assumptions: 'limitations'}),
    inline('results.*.value', 'cost.result.v1', 'derived figure; takes the weakest label of its inputs (estimated, then user-supplied, then measured). Formula is in the limitations and the unit beside it', {assumptions: 'limitations'}),
    inline('results.*.range.*', 'cost.result.v1', 'low and high of the derived figure when an input had a range; same label as the value', {assumptions: 'limitations'}),
    ...COMMON
  ],
  'localsutra.fleet.v1': [
    structural('inputs.*', 'count of submitted, accepted, refused, duplicate or over-cap reports'),
    structural('inputs.attachments.*', 'count of attached fit or exposure reports'),
    ...FLEET_ROWS,
    structural('summary.machines', 'number of machines'),
    measured('summary.ramGB.*', 'fleet.ram.v1', 'min, median or max of ramBytes / 1e9 over the accepted profiles (each measured with node:os on its machine)'),
    structural('summary.ramGB.distribution.*', 'number of machines in this RAM bucket'),
    structural('summary.vramGB.distribution.*', 'number of machines in this VRAM bucket'),
    structural('summary.osMix.*', 'number of machines with this OS and architecture'),
    structural('summary.gpuVendors.*', 'number of machines with this GPU vendor'),
    structural('summary.toolsPresent.*', 'number of machines where the tool was found on PATH'),
    structural('summary.trust.*', 'number of machines whose profile was sealed or unverified'),
    structural('canRun.counts.*', 'number of machines in this heuristic fit category'),
    supplied('canRun.model.*', 'fleet.model.v1', 'the model descriptor you passed (parametersB, bitsPerWeight, contextTokens)'),
    estimated('canRun.results.*.requiredGB', 'fleet.fit.v1', 'likely memory need: weights x 1.35 + overhead + KV cache (same arithmetic as fit)', {assumptions: 'limitations'}),
    estimated('canRun.results.*.usableRamGB', 'fleet.fit.v1', 'max(0, free RAM of the machine - 0.5 GB reserve)', {assumptions: 'limitations'}),
    ...COMMON
  ],
  'localsutra.policycheck.v1': [
    supplied('policy.rules.*', 'policy.rule.v1', 'a limit written in your policy file'),
    structural('exitCode', 'exit code the command returns for this verdict (0 pass, 1 violation)'),
    ...COMMON
  ],
  'localsutra.scan.v1': [
    measured('findings.*.line', 'scan.location.v1', 'line number where the rule matched in the scanned file'),
    measured('findings.*.column', 'scan.location.v1', 'column where the rule matched in the scanned file'),
    measured('suppressions.*.line', 'scan.location.v1', 'line number of the suppression comment'),
    supplied('options.*', 'scan.options.v1', 'scan limit (default or option you passed)'),
    structural('summary.findings', 'number of findings listed'),
    structural('summary.suppressed', 'number of suppressed findings listed'),
    structural('summary.byRule.*', 'number of findings for this rule'),
    structural('summary.bySeverity.*', 'number of findings of this severity'),
    measured('summary.filesConsidered', 'scan.files.v1', 'files found in the folder after ignore rules'),
    measured('summary.filesScanned', 'scan.files.v1', 'files read and checked'),
    measured('summary.skipped.*', 'scan.files.v1', 'files skipped for this reason (binary, too large, symlink, unreadable ...)'),
    ...COMMON
  ],
  'localsutra.sanity.v1': [
    structural('promptCount', 'number of fixed prompts in the set'),
    supplied('options.*', 'sanity.options.v1', 'temperature, seed or token limit sent with every prompt'),
    supplied('models.*.determinism.*', 'sanity.options.v1', 'temperature or seed used for the determinism check'),
    measured('models.*.passRate.value', 'sanity.passrate.v1', 'prompts that met their expected property / prompts run (a sanity check, not a benchmark)', {inputs: ['models.*.passRate.passed', 'models.*.passRate.total']}),
    measured('models.*.passRate.passed', 'sanity.property.v1', 'number of prompts whose output met the expected property'),
    structural('models.*.passRate.total', 'number of prompts run'),
    reported('models.*.results.*.evalTokens', 'ollama.eval_count.v1', 'eval_count in the Ollama /api/generate response'),
    structural('comparison.comparedPrompts', 'prompts both models answered'),
    measured('comparison.*', 'sanity.compare.v1', 'pass rate, gap in points, agreement or word overlap between the two models on the same fixed prompts (not a quality score)'),
    ...COMMON
  ],
  'localsutra.history.v1': [
    structural('entryCount', 'number of recorded reports'),
    structural('entries.*.bytes', 'size in bytes of the stored report file'),
    inline('trends.*.points.*.value', 'history.trend.v1', 'value of the trended field copied from each stored report; label beside the trend names how it was made'),
    ...COMMON
  ],
  'localsutra.historydiff.v1': [
    structural('changeCount', 'number of fields that differ'),
    {path: 'changes.*.old', source: 'unknown', inherit: {schema: ['schemaA', 'schemaB'], pointer: 'changes.*.path'}, method: 'history.diff.inherit.v1', formula: 'the old value of the field, labelled like that field in its own report schema'},
    {path: 'changes.*.new', source: 'unknown', inherit: {schema: ['schemaB', 'schemaA'], pointer: 'changes.*.path'}, method: 'history.diff.inherit.v1', formula: 'the new value of the field, labelled like that field in its own report schema'},
    inline('regressions.*.old', 'history.regression.v1', 'old value of the field that regressed; label beside it'),
    inline('regressions.*.new', 'history.regression.v1', 'new value of the field that regressed; label beside it'),
    inline('regressions.*.changePercent', 'history.regression.v1', '(new - old) / old x 100 on the two values above; same label'),
    structural('rules.*', 'threshold in percent used by the regression rule'),
    ...COMMON
  ],
  'localsutra.historysummary.v1': [
    {path: 'fields.*', source: 'unknown', inherit: {schema: ['sourceSchema'], key: true}, method: 'history.summary.inherit.v1', formula: 'numeric field copied from the source report, labelled like that field in its own schema'},
    ...COMMON
  ],
  'localsutra.why.v1': [
    inline('explanation.value', 'why.explain.v1', 'the value of the field you asked about, copied from the report; label beside it'),
    inline('explanation.rangeValues.*', 'why.explain.v1', 'sibling range of the value, copied from the report; same label'),
    inline('explanation.inputs.*.value', 'why.explain.v1', 'input of the formula, copied from the report; label beside it'),
    inline('fields.*.value', 'why.list.v1', 'numeric field copied from the report; label beside it'),
    structural('explanation.count', 'number of fields matched by the rule'),
    structural('summary.*', 'number of numeric fields in the report, labelled or not'),
    ...COMMON
  ]
};

for (const rules of Object.values(REGISTRY)) for (const r of rules) if (!r.segs) { r.segs = parsePath(r.path); Object.freeze(r); }
Object.freeze(REGISTRY);

// ------------------------------------------------------------------ resolution

function normaliseLabel(v) {
  if (typeof v !== 'string') return null;
  if (SOURCES.includes(v)) return v;
  const alias = {default: 'estimated', 'measured-from-file': 'measured', 'estimated from vendor spec table': 'estimated', 'measured-from-file (bytes / parameters)': 'measured'};
  return alias[v] ?? null;
}

function nearestLabel(report, segs) {
  for (let d = segs.length - 1; d >= 0; d--) {
    const o = getAt(report, segs.slice(0, d));
    if (isObj(o) && !Array.isArray(o) && typeof o.label === 'string') return normaliseLabel(o.label);
  }
  return null;
}

function findRule(schema, segs) {
  const rules = REGISTRY[schema];
  if (!rules) return null;
  for (const r of rules) { const caps = match(r.segs, segs); if (caps) return {rule: r, caps}; }
  return null;
}

const pointerToSegs = p => (typeof p === 'string' && p.startsWith('/') ? p.slice(1).split('/').map(s => s.replaceAll('~1', '/').replaceAll('~0', '~')) : null);

// Returns the resolved label of one leaf: {rule, caps, source, method, how, assumptions, range, inputs, note} (source is null when unresolvable).
function resolve(schema, segs, report) {
  const hit = findRule(schema, segs);
  if (!hit) return null;
  const {rule: r, caps} = hit;
  let source = r.source, extra = {};
  if (r.inline || r.labelFrom) {
    const lab = r.labelFrom ? normaliseLabel(getAt(report, fill(r.labelFrom, caps))) : nearestLabel(report, segs);
    source = report ? lab : null;
  } else if (r.inherit && report) {
    const i = r.inherit;
    const sch = i.schema.map(k => getAt(report, parsePath(k))).find(x => typeof x === 'string');
    const ptr = i.key ? caps.at(-1) : getAt(report, fill(i.pointer, caps));
    const ps = pointerToSegs(ptr);
    const inner = sch && ps && sch !== schema ? findRule(sch, ps) : null;
    source = inner ? (inner.rule.inline || inner.rule.labelFrom || inner.rule.inherit ? 'unknown' : inner.rule.source) : 'unknown';
    extra = {note: sch && ps ? `value of ${sch} field ${joinPath(ps)}` : 'source field could not be identified'};
  } else if (r.resolve && report) {
    const o = r.resolve({report, segs, caps});
    if (o) { source = o.source ?? source; extra = o; }
  }
  const out = {rule: r, caps, source: SOURCES.includes(source) ? source : null, method: extra.method ?? r.method, how: extra.command ?? extra.formula ?? r.command ?? r.formula,
    assumptions: extra.assumptions ?? r.assumptions, range: r.range, inputs: r.inputs, note: extra.note ?? r.note};
  if (r.inherit && !report) out.source = 'unknown';
  return out;
}

// Plain lookup without a report: the static label of a path. null when no rule matches.
export function labelFor(schema, pathString) {
  const segs = typeof pathString === 'string' ? parsePath(pathString) : Array.isArray(pathString) ? pathString.map(String) : null;
  if (!segs || !segs.length) return null;
  const hit = findRule(schema, segs);
  if (!hit) return null;
  const r = hit.rule;
  return {source: r.source, method: r.method, ...(r.command ? {command: r.command} : {}), ...(r.formula ? {formula: r.formula} : {}), range: r.range ?? null, assumptions: r.assumptions ?? null, note: r.note ?? null, dynamic: Boolean(r.inline || r.labelFrom || r.inherit || r.resolve)};
}

// Every numeric leaf as {segs, path, value}. Bounded and total: hostile shapes never throw.
function numericLeaves(report) {
  const out = [];
  const walk = (v, segs) => {
    if (out.length >= MAX_LEAVES || segs.length > MAX_DEPTH) return;
    if (isNum(v)) { out.push({segs, path: joinPath(segs), value: v}); return; }
    if (!isObj(v)) return;
    if (Array.isArray(v)) { v.forEach((x, i) => walk(x, [...segs, String(i)])); return; }
    for (const k of Object.keys(v)) walk(v[k], [...segs, k]);
  };
  if (isObj(report)) walk(report, []);
  return out;
}

export function unlabelledNumbers(report) {
  const schema = isObj(report) ? report.schema : null;
  return numericLeaves(report).filter(l => !resolve(schema, l.segs, report)?.source).map(l => l.path);
}

const rangeOf = (report, rule, caps) => {
  if (!rule.range) return {range: null, rangeValues: null};
  const segs = fill(rule.range, caps);
  const v = segs.includes('*') ? undefined : getAt(report, segs);
  if (isObj(v) && !Array.isArray(v)) {
    const values = {};
    for (const [k, x] of Object.entries(v)) if (isNum(x)) values[k] = x;
    return {range: joinPath(segs), rangeValues: Object.keys(values).length ? values : null};
  }
  return {range: rule.range, rangeValues: null};
};
const textAt = (report, path, caps) => {
  if (!path) return null;
  const v = getAt(report, fill(path, caps));
  if (typeof v === 'string') return v;
  if (Array.isArray(v) && v.every(x => typeof x === 'string')) return v.join(' | ');
  return null;
};

// Explains one field. Returns null when the field does not exist.
// {field, value, source, method, formula, range, rangeValues, assumptions, at, inputs, note, labelled}
export function explain(report, fieldPath) {
  if (!isObj(report)) return null;
  const segs = parsePath(fieldPath);
  if (!segs.length || segs.length > MAX_DEPTH) return null;
  const value = getAt(report, segs);
  if (value === undefined) return null;
  const at = [report.recordedAt, report.at, report.generatedAt].find(x => typeof x === 'string') ?? null;
  const base = {field: joinPath(segs), value: isObj(value) ? null : value, at};
  if (!isNum(value)) return {...base, source: null, method: null, formula: null, range: null, rangeValues: null, assumptions: null, inputs: [], note: isObj(value) ? 'This is a group of fields, not one number. Ask about a field inside it.' : 'Only numbers carry labels; this field is text or a flag.', labelled: false};
  const r = resolve(report.schema, segs, report);
  if (!r || !r.source) return {...base, source: null, method: null, formula: null, range: null, rangeValues: null, assumptions: null, inputs: [], note: 'No evidence rule covers this number.', labelled: false};
  const {range, rangeValues} = rangeOf(report, r.rule, r.caps);
  const inputs = (r.inputs ?? []).map(p => fill(p, r.caps)).filter(s => !s.includes('*')).map(s => ({path: joinPath(s), value: getAt(report, s)}))
    .filter(i => isNum(i.value)).map(i => ({...i, label: resolve(report.schema, parsePath(i.path), report)?.source ?? null}));
  return {...base, source: r.source, method: r.method, formula: r.how ?? null, range, rangeValues, assumptions: textAt(report, r.assumptions, r.caps), inputs, note: r.note ?? null, labelled: true, rule: r.rule.path};
}

// Rows for renderers: one row per rule (and resolved label) that matched numbers in this report.
export function labelTable(report) {
  const schema = isObj(report) ? report.schema : null;
  const groups = new Map();
  for (const l of numericLeaves(report)) {
    const r = resolve(schema, l.segs, report);
    const key = r ? `${REGISTRY[schema].indexOf(r.rule)}|${r.source}|${r.method}` : 'none';
    const g = groups.get(key) ?? {pattern: r ? r.rule.path : '(no rule)', source: r?.source ?? 'unlabelled', method: r?.method ?? '-', how: r?.how ?? 'No evidence rule covers this number', range: r?.rule.range ?? r?.assumptions ?? null, count: 0, order: r ? REGISTRY[schema].indexOf(r.rule) : 1e9};
    g.count += 1;
    groups.set(key, g);
  }
  return [...groups.values()].sort((a, b) => a.order - b.order).map(({order: _o, ...g}) => g);
}

// For future modules: a value that carries its own label, shaped like the labelled values the measure and cost reports already use.
export function labelled(value, {source, method, at, range} = {}) {
  if (!LABELS.includes(source)) throw new Error(`source must be one of ${LABELS.join(', ')}`);
  if (typeof method !== 'string' || !method) throw new Error('method id required');
  if (value !== null && !isNum(value)) throw new Error('value must be a finite number or null');
  return {value, label: source, method, ...(at ? {at: String(at)} : {}), ...(range ? {range} : {})};
}

export const knownSchemas = () => Object.keys(REGISTRY);
export const numericPaths = report => numericLeaves(report).map(l => l.path);
export const ruleCount = () => Object.values(REGISTRY).reduce((n, r) => n + r.length, 0);
