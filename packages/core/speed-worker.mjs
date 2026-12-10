// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import {isMainThread, parentPort, workerData} from 'node:worker_threads';

// One thread's memory copy test. `bytes` is the total this thread may allocate (source + destination).
// Bytes counted are bytes READ from the source per pass (a decode step reads weights; it does not write them).
export function copyBench({bytes, passes = 3, now = () => Number(process.hrtime.bigint()) / 1e9}) {
  if (!Number.isInteger(bytes) || bytes < 2048 || bytes > 2 ** 30) throw new RangeError('bytes out of range');
  if (!Number.isInteger(passes) || passes < 1 || passes > 20) throw new RangeError('passes out of range');
  const half = Math.floor(bytes / 2);
  const src = new Uint8Array(half), dst = new Uint8Array(half);
  for (let i = 0; i < half; i += 4096) src[i] = i & 255; // touch pages so they are really committed
  dst.set(src); // warm-up pass, discarded
  const start = now();
  for (let p = 0; p < passes; p++) dst.set(src);
  const seconds = Math.max(now() - start, 1e-9);
  return {seconds, bytesRead: half * passes, checksum: dst[half >> 1] + dst[0]};
}

if (!isMainThread && workerData && workerData.kind === 'localsutra-bandwidth' && parentPort) {
  try { parentPort.postMessage({ok: true, result: copyBench(workerData)}); }
  catch (e) { parentPort.postMessage({ok: false, error: String(e && e.message || e).slice(0, 200)}); }
}
