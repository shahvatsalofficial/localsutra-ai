// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import * as G from '../packages/core/gpus.mjs';
import {profileHost, acceptHardwareProfile, parseNvidiaSmi as hwParseNvidia} from '../packages/core/hardware.mjs';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'gpu');
const fx = name => fs.readFileSync(path.join(dir, name), 'utf8');
const GIB = 1024 ** 3, MIB = 1024 ** 2;

// ---- NVIDIA
test('parseNvidiaSmi keeps the legacy shape and is re-exported from hardware.mjs', () => {
  assert.equal(hwParseNvidia, G.parseNvidiaSmi);
  const g = G.parseNvidiaSmi(fx('nvidia-smi-legacy.txt'));
  assert.equal(g.status, 'detected');
  assert.equal(g.source, 'nvidia-smi');
  assert.equal(g.devices.length, 2);
  assert.equal(g.vramBytes, 40960 * MIB);
  assert.equal(g.freeVramBytes, 1000 * MIB);
  assert.deepEqual(g.totals, {deviceCount: 2, vramBytes: (24564 + 40960) * MIB, freeVramBytes: 21000 * MIB, vramComplete: true, label: 'measured'});
  assert.equal(g.devices[0].vendor, 'nvidia');
  assert.equal(g.devices[0].driver, '551.23');
});

test('parseNvidiaSmi rejects malformed text', () => {
  for (const bad of [null, undefined, 5, '', '  ', fx('nvidia-smi-malformed.txt'), 'GPU, 8192, 1', 'x'.repeat(300000)]) assert.equal(G.parseNvidiaSmi(bad).status, 'unknown');
});

test('parseNvidiaSmiExtended: two GPUs, pcie, power, throttle, compute cap, N/A cells', () => {
  const g = G.parseNvidiaSmiExtended(fx('nvidia-smi-extended.txt'));
  assert.equal(g.status, 'detected');
  const [a, b] = g.devices;
  assert.equal(a.index, 0);
  assert.equal(a.pcieLinkGen, 4);
  assert.equal(a.pcieLinkWidth, 16);
  assert.equal(a.powerLimitWatts, 450);
  assert.equal(a.computeCapability, '8.9');
  assert.deepEqual(a.throttle.reasons, ['sw_power_cap']);
  assert.equal(a.throttle.throttling, true);
  assert.equal(b.powerLimitWatts, null);
  assert.equal(b.throttle, null);
  assert.equal(g.totals.deviceCount, 2);
  assert.equal(g.vramBytes, 40960 * MIB);
});

test('parseNvidiaSmiExtended rejects bad cells', () => {
  const ok = '0, GPU X, 8192, 8000, 551.23, 4, 16, 450.00, 0x0, 8.9';
  assert.equal(G.parseNvidiaSmiExtended(ok).status, 'detected');
  for (const bad of [null, '', ok + ', 1', '0, GPU X, 8192, 9000, 551.23, 4, 16, 450.00, 0x0, 8.9', 'a, GPU X, 8192, 8000, 551.23, 4, 16, 450.00, 0x0, 8.9',
    '0, GPU X, 8192, 8000, 551.23, 99, 16, 450.00, 0x0, 8.9', '0, GPU X, 8192, 8000, 551.23, 4, 16, big, 0x0, 8.9', '0, GPU X, 8192, 8000, 551.23, 4, 16, 450, nope, 8.9',
    '0, GPU X, 8192, 8000, 551.23, 4, 16, 450, 0x0, cc', '0, <b>, 8192, 8000, 551.23, 4, 16, 450, 0x0, 8.9', Array(20).fill(ok).join('\n')]) {
    assert.equal(G.parseNvidiaSmiExtended(bad).status, 'unknown', String(bad).slice(0, 40));
  }
});

test('decodeThrottleReasons decodes bits and reports unknown ones', () => {
  assert.deepEqual(G.decodeThrottleReasons('0x0000000000000000').reasons, []);
  assert.equal(G.decodeThrottleReasons('0x0000000000000001').throttling, false);
  const r = G.decodeThrottleReasons('0x000000000000004c');
  assert.deepEqual(r.reasons, ['sw_power_cap', 'hw_slowdown', 'hw_thermal_slowdown']);
  assert.equal(r.throttling, true);
  assert.equal(G.decodeThrottleReasons('0x200').unknownBits, '0x200');
  assert.equal(G.decodeThrottleReasons('0xffffffffffffffff').status, 'detected');
  for (const bad of ['zzz', '', '0x', '0x12345678901234567', 5, null]) assert.equal(G.decodeThrottleReasons(bad).status, 'unknown');
});

test('parseNvidiaSmiHeader reads driver and CUDA version', () => {
  const h = G.parseNvidiaSmiHeader(fx('nvidia-smi-header.txt'));
  assert.equal(h.status, 'detected');
  assert.equal(h.cudaVersion, '12.4');
  assert.equal(h.cudaMajor, 12);
  assert.equal(h.driverVersion, '551.23');
  for (const bad of [null, '', 'hello', 'NVIDIA-SMI 1.0 Driver Version: 1.0', 'NVIDIA-SMI CUDA Version: 12.4']) assert.equal(G.parseNvidiaSmiHeader(bad).status, 'unknown');
});

test('parseNvidiaSmiList: plain and MIG output, UUIDs dropped', () => {
  const plain = G.parseNvidiaSmiList(fx('nvidia-smi-L.txt'));
  assert.equal(plain.migInstancesPresent, false);
  const mig = G.parseNvidiaSmiList(fx('nvidia-smi-L-mig.txt'));
  assert.equal(mig.migInstanceCount, 2);
  assert.deepEqual(mig.gpus[0].migInstances.map(m => m.profile), ['3g.20gb', '3g.20gb']);
  assert.ok(!JSON.stringify(mig).includes('UUID'));
  assert.ok(!JSON.stringify(mig).includes('0000-0000'));
  for (const bad of [null, '', 'No devices found.', '  MIG 1g.5gb Device 0: (UUID: MIG-abcd)', 'GPU 0: X (UUID: GPU-abcd)\ngarbage', Array(20).fill('GPU 0: X (UUID: GPU-abcd)').join('\n')]) assert.equal(G.parseNvidiaSmiList(bad).status, 'unknown');
});

// ---- AMD
test('parseRocmSmi', () => {
  const r = G.parseRocmSmi(fx('rocm-smi.json'));
  assert.equal(r.status, 'detected');
  assert.equal(r.devices[0].vendor, 'amd');
  assert.equal(r.devices[0].vramBytes, 25753026560);
  assert.equal(r.devices[0].freeVramBytes, 25753026560 - 1073741824);
  assert.equal(r.devices[0].driver, '6.8.5');
  assert.equal(G.parseRocmSmi(fx('rocm-smi-malformed.json')).status, 'unknown');
  const base = {'Card Series': 'Radeon X', 'VRAM Total Memory (B)': '1000'};
  assert.equal(G.parseRocmSmi(JSON.stringify({card0: base})).devices[0].freeVramBytes, null);
  assert.equal(G.parseRocmSmi(JSON.stringify({card0: base})).devices[0].driver, 'unknown');
  for (const bad of [null, '', '[]', '{}', '{"card0": 5}', '{"card0": {"Card Series": "x"}}', '{"nocard": {}}',
    JSON.stringify({card0: {...base, 'VRAM Total Used Memory (B)': '5000'}}), JSON.stringify({card0: {...base, 'VRAM Total Used Memory (B)': 5}}),
    JSON.stringify({card0: {...base, 'VRAM Total Memory (B)': '0'}}), JSON.stringify({card0: {'Card Series': '\u0001', 'VRAM Total Memory (B)': '10'}}),
    JSON.stringify(Object.fromEntries(Array.from({length: 20}, (_, i) => [`card${i}`, base])))]) {
    assert.equal(G.parseRocmSmi(bad).status, 'unknown');
  }
});

test('amd-smi static, metric and merge', () => {
  const s = G.parseAmdSmiStatic(fx('amd-smi-static.json'));
  assert.equal(s.status, 'detected');
  assert.equal(s.devices[0].vramBytes, 24560 * MIB);
  assert.equal(s.devices[0].driver, '6.8.5');
  const m = G.parseAmdSmiMetric(fx('amd-smi-metric.json'));
  assert.equal(m.entries[0].freeVramBytes, 24260 * MIB);
  const merged = G.mergeAmdSmi(s, m);
  assert.equal(merged.status, 'detected');
  assert.equal(merged.devices[0].freeVramBytes, 24260 * MIB);
  assert.equal(merged.totals.deviceCount, 1);
  assert.equal(G.mergeAmdSmi(s, null).devices[0].freeVramBytes, null);
  assert.equal(G.mergeAmdSmi(null, m).status, 'unknown');
  const wrapped = G.parseAmdSmiStatic(JSON.stringify({gpu_data: [{gpu: 0, asic: {market_name: 'AMD X'}}]}));
  assert.equal(wrapped.devices[0].vramBytes, null);
  const derived = G.parseAmdSmiMetric(JSON.stringify([{gpu: 0, mem_usage: {total_vram: {value: '2', unit: 'GB'}, used_vram: {value: 1, unit: 'GB'}}}]));
  assert.equal(derived.entries[0].freeVramBytes, GIB);
  const noUsed = G.parseAmdSmiMetric(JSON.stringify([{gpu: 0, mem_usage: {total_vram: {value: 2048, unit: 'KB'}}}]));
  assert.equal(noUsed.entries[0].freeVramBytes, null);
  for (const bad of [null, '', '5', '[]', '[1]', '[{"gpu": -1, "asic": {"market_name": "x"}}]', '[{"gpu": 0}]', '[{"gpu": 0, "asic": {"market_name": "\u0001"}}]']) assert.equal(G.parseAmdSmiStatic(bad).status, 'unknown');
  for (const bad of [null, '', '[]', '[{"gpu": 0}]', '[{"gpu": 0, "mem_usage": {"total_vram": {"value": "x", "unit": "MB"}}}]',
    '[{"gpu": 0, "mem_usage": {"total_vram": {"value": 1, "unit": "MB"}, "used_vram": {"value": 9, "unit": "MB"}}}]', '[{"gpu": 0, "mem_usage": {"total_vram": {"value": 1, "unit": "parsec"}}}]',
    '[{"gpu": 0, "mem_usage": {"total_vram": {"value": -1, "unit": "MB"}}}]']) assert.equal(G.parseAmdSmiMetric(bad).status, 'unknown');
});

// ---- Intel
test('parseXpuSmi', () => {
  const x = G.parseXpuSmi(fx('xpu-smi-discovery.json'));
  assert.equal(x.status, 'detected');
  assert.equal(x.devices[0].vendor, 'intel');
  assert.equal(x.devices[0].vramBytes, 137438953472);
  assert.equal(G.parseXpuSmi('{"device_list":[{"device_id":0,"device_name":"Intel X"}]}').devices[0].vramBytes, null);
  for (const bad of [null, '', '{}', '{"device_list": []}', '{"device_list": [5]}', '{"device_list": [{"device_id": 0, "device_name": "\u0001"}]}',
    '{"device_list": [{"device_id": 0, "device_name": "Intel X", "memory_physical_size_byte": "big"}]}']) assert.equal(G.parseXpuSmi(bad).status, 'unknown');
});

test('parseSyclLs prefers level_zero, finds NPUs, is strict', () => {
  const s = G.parseSyclLs(fx('sycl-ls.txt'));
  assert.equal(s.status, 'detected');
  assert.equal(s.devices.length, 1);
  assert.equal(s.devices[0].name, 'Intel(R) Arc(TM) A770 Graphics');
  assert.equal(s.devices[0].backend, 'level_zero');
  assert.equal(s.devices[0].driver, '1.3.26241');
  assert.equal(s.npus.length, 1);
  assert.equal(s.npus[0].vendor, 'intel');
  const only = G.parseSyclLs('[opencl:gpu:0] Intel(R) OpenCL Graphics, NVIDIA RTX 4090 OpenCL 3.0 CUDA [535.1]\n[opencl:gpu:1] X, AMD Radeon RX 7900 OpenCL 3.0 [1.0]\n[opencl:gpu:2] X, Mystery GPU OpenCL 3.0 [1.0]');
  assert.deepEqual(only.devices.map(d => d.vendor), ['nvidia', 'amd', 'unknown']);
  assert.equal(G.parseSyclLs('[opencl:cpu:0] Intel(R) OpenCL, Some CPU OpenCL 3.0 [1.0]').status, 'unknown');
  for (const bad of [null, '', fx('sycl-ls-malformed.txt'), 'hello', '[opencl:gpu:0] A, B\nstray', 'x'.repeat(300000)]) assert.equal(G.parseSyclLs(bad).status, 'unknown');
  assert.equal(G.parseSyclLs(Array(70).fill('[opencl:cpu:0] A, B OpenCL 3.0 [1.0]').join('\n')).status, 'unknown');
  assert.equal(G.parseSyclLs('[opencl:gpu:0] A, \u0001bad OpenCL 3.0 [1.0]').status, 'unknown');
});

// ---- Apple
test('Apple sysctl and system_profiler parsers', () => {
  assert.equal(G.parseSysctlMemsize(fx('sysctl-memsize.txt')).bytes, 32 * GIB);
  for (const bad of [null, '', 'abc', '12', '99999999999999999', String(2 ** 60), '1'.repeat(70)]) assert.equal(G.parseSysctlMemsize(bad).status, 'unknown');
  assert.equal(G.parseCpuBrandString(fx('sysctl-brand.txt')).chip, 'Apple M2 Pro');
  assert.equal(G.parseCpuBrandString('Apple M1').chip, 'Apple M1');
  for (const bad of [null, '', 'Intel(R) Core(TM) i9-9980HK', 'Apple Mx', 'x'.repeat(200)]) assert.equal(G.parseCpuBrandString(bad).status, 'unknown');
  const p = G.parseSystemProfilerDisplays(fx('system-profiler-displays.json'));
  assert.equal(p.chip, 'Apple M2 Pro');
  assert.equal(p.gpuCores, 19);
  assert.equal(G.parseSystemProfilerDisplays('{"SPDisplaysDataType":[{"_name":"Apple M1","spdisplays_vendor":"sppci_vendor_Apple"}]}').gpuCores, null);
  for (const bad of [null, '', '{}', '{"SPDisplaysDataType": 5}', '{"SPDisplaysDataType": [{"spdisplays_vendor": "sppci_vendor_Intel", "sppci_model": "Intel Iris"}]}',
    '{"SPDisplaysDataType": [{"spdisplays_vendor": "Apple", "sppci_model": "Radeon"}]}', '{"SPDisplaysDataType": [{"spdisplays_vendor": "Apple", "sppci_model": "Apple M1", "sppci_cores": 8}]}']) assert.equal(G.parseSystemProfilerDisplays(bad).status, 'unknown');
  assert.equal(G.parseWiredLimit(fx('sysctl-wired-limit.txt')).isDefault, true);
  assert.equal(G.parseWiredLimit('24576\n').wiredLimitMb, 24576);
  for (const bad of [null, '', '-1', 'abc', '1'.repeat(40)]) assert.equal(G.parseWiredLimit(bad).status, 'unknown');
});

test('appleUnifiedMemory states its rule and labels the estimate', () => {
  const small = G.appleUnifiedMemory({memsizeBytes: 16 * GIB, chip: 'Apple M2'});
  assert.equal(small.vramBytes, Math.floor(16 * GIB * 2 / 3));
  assert.equal(small.label, 'estimated');
  assert.equal(small.unifiedMemory, true);
  assert.equal(small.wiredLimitRule, G.APPLE_WIRED_RULE);
  assert.match(small.wiredLimitRule, /ESTIMATE/);
  const big = G.appleUnifiedMemory({memsizeBytes: 64 * GIB, chip: 'Apple M2 Max', gpuCores: 38});
  assert.equal(big.vramBytes, 48 * GIB);
  assert.equal(big.gpuCores, 38);
  const edge = G.appleUnifiedMemory({memsizeBytes: 36 * GIB, chip: 'Apple M3 Max'});
  assert.equal(edge.vramBytes, 27 * GIB);
  const set = G.appleUnifiedMemory({memsizeBytes: 32 * GIB, chip: 'Apple M2 Pro', wiredLimitMb: 28672});
  assert.equal(set.vramBytes, 28672 * MIB);
  assert.equal(set.label, 'measured');
  assert.equal(G.appleUnifiedMemory({memsizeBytes: 8 * GIB, chip: 'Apple M1', wiredLimitMb: 999999}).vramBytes, 8 * GIB);
  assert.equal(G.appleUnifiedMemory({memsizeBytes: 5, chip: 'x'}).status, 'unknown');
  assert.equal(G.appleUnifiedMemory({memsizeBytes: 8 * GIB, chip: ''}).status, 'unknown');
});

// ---- Vulkan
test('parseVulkanSummary lists real devices and ignores llvmpipe', () => {
  const v = G.parseVulkanSummary(fx('vulkaninfo-summary.txt'));
  assert.equal(v.status, 'detected');
  assert.equal(v.devices.length, 1);
  assert.equal(v.devices[0].name, 'AMD Radeon RX 6800 XT (RADV NAVI21)');
  assert.equal(v.devices[0].deviceType, 'discrete');
  assert.equal(v.devices[0].driver, 'Mesa 22.3.6');
  assert.equal(v.devices[0].apiVersion, '1.3.246');
  assert.equal(v.devices[0].vendor, 'amd');
  assert.equal(v.devices[0].vramBytes, null);
  assert.equal(v.ignored.length, 1);
  const noInfo = G.parseVulkanSummary('GPU0:\n\tapiVersion = 1.3.1 (4206593)\n\tdriverVersion = 5.0\n\tdeviceType = PHYSICAL_DEVICE_TYPE_INTEGRATED_GPU\n\tdeviceName = Foo GPU\n');
  assert.equal(noInfo.devices[0].driver, '5.0');
  assert.equal(noInfo.devices[0].vendor, 'unknown');
  assert.equal(G.parseVulkanSummary('GPU0:\n\tapiVersion = 1.3.1\n\tdeviceType = PHYSICAL_DEVICE_TYPE_OTHER\n\tdeviceName = Foo\n').devices[0].driver, 'unknown');
  for (const bad of [null, '', fx('vulkaninfo-malformed.txt'), 'GPU0:\n\tdeviceName = X\n', 'GPU0:\n\tapiVersion = 1.3.1\n\tdeviceType = BOGUS\n\tdeviceName = X\n',
    'GPU0:\n\tapiVersion = 1.3.1\n\tdeviceType = PHYSICAL_DEVICE_TYPE_OTHER\n\tdeviceName = X\n\tdriverInfo = \u0001\n',
    'GPU0:\n\tapiVersion = 1.3.1\n\tdeviceType = PHYSICAL_DEVICE_TYPE_CPU\n\tdeviceName = llvmpipe\n']) {
    assert.equal(G.parseVulkanSummary(bad).status, 'unknown');
  }
  assert.equal(G.parseVulkanSummary(Array.from({length: 20}, (_, i) => `GPU${i}:\n\tapiVersion = 1.3.1\n\tdeviceType = PHYSICAL_DEVICE_TYPE_OTHER\n\tdeviceName = X`).join('\n')).status, 'unknown');
});

// ---- Windows
test('parseWindowsVideoController labels AdapterRAM as unreliable', () => {
  const w = G.parseWindowsVideoController(fx('win-video-controller.json'));
  assert.equal(w.status, 'detected');
  const [nv, intel] = w.devices;
  assert.equal(nv.vendor, 'nvidia');
  assert.equal(nv.vramBytes, null, 'a value capped near 4 GiB is not VRAM');
  assert.equal(nv.adapterRamBytes, 4293918720);
  assert.equal(nv.vramReliable, false);
  assert.match(nv.vramNote, /32-bit/);
  assert.equal(nv.driver, '31.0.15.5123');
  assert.equal(nv.label, 'runtime-reported');
  assert.equal(intel.vendor, 'intel');
  assert.equal(intel.vramBytes, 1073741824);
  assert.equal(intel.vramReliable, false);
  const single = G.parseWindowsVideoController('{"Name": "AMD Radeon RX 580", "AdapterRAM": null, "DriverVersion": null}');
  assert.equal(single.devices[0].vendor, 'amd');
  assert.equal(single.devices[0].vramBytes, null);
  assert.equal(G.parseWindowsVideoController('[{"Name": "Qualcomm(R) Adreno(TM) X1-85 GPU", "AdapterRAM": 0}, {"Name": "Weird"}]').devices.map(d => d.vendor).join(), 'qualcomm,unknown');
  const virt = G.parseWindowsVideoController('[{"Name": "Microsoft Basic Render Driver"}, {"Name": "Intel(R) Iris"}]');
  assert.equal(virt.devices.length, 1);
  assert.equal(virt.ignored.length, 1);
  assert.equal(G.parseWindowsVideoController('[{"Name": "Microsoft Basic Render Driver"}]').status, 'unknown');
  for (const bad of [null, '', 'oops', fx('win-video-malformed.json'), '[]', '[5]', '[{"Name": 1}]', '[{"Name": "X", "AdapterRAM": 1.5}]', '[{"Name": "X", "AdapterRAM": 4294967296}]',
    '[{"Name": "X", "DriverVersion": 5}]', '[{"Name": "X", "DriverVersion": "a;b"}]', JSON.stringify(Array(20).fill({Name: 'X'}))]) assert.equal(G.parseWindowsVideoController(bad).status, 'unknown');
});

test('parseWindowsPnpNpu is detection only', () => {
  const n = G.parseWindowsPnpNpu(fx('win-pnp-npu.json'));
  assert.equal(n.status, 'detected');
  assert.equal(n.npus[0].vendor, 'intel');
  assert.equal(n.npus[0].pnpClass, 'ComputeAccelerator');
  assert.ok(!('tops' in n.npus[0]) && !('memoryBytes' in n.npus[0]));
  const q = G.parseWindowsPnpNpu('{"FriendlyName": "Qualcomm(R) Hexagon(TM) NPU", "Class": "NPU", "Status": "OK"}');
  assert.equal(q.npus[0].vendor, 'qualcomm');
  const a = G.parseWindowsPnpNpu('[{"FriendlyName": "AMD IPU Device", "Class": "ComputeAccelerator"}, {"FriendlyName": "Thing", "Class": "NPU"}]');
  assert.deepEqual(a.npus.map(x => x.vendor), ['amd', 'unknown']);
  assert.equal(G.parseWindowsPnpNpu('[{"FriendlyName": "Some Mouse", "Class": "Mouse"}]').status, 'unknown');
  assert.equal(G.parseWindowsPnpNpu('').status, 'unknown');
  assert.match(G.parseWindowsPnpNpu('  ').reason, /absence is not proven/);
  for (const bad of [null, 'nope', '5', '[{"FriendlyName": 5, "Class": "NPU"}]', '[{"FriendlyName": "X", "Class": 5}]', JSON.stringify(Array(70).fill({FriendlyName: 'X', Class: 'Mouse'}))]) assert.equal(G.parseWindowsPnpNpu(bad).status, 'unknown');
});

// ---- driver compatibility
test('driverCompat table', () => {
  const d = (version, platform = 'linux') => ({vendor: 'nvidia', version, platform});
  assert.equal(G.driverCompat('cuda-12.4', d('525.60.13')).status, 'compatible');
  assert.equal(G.driverCompat('cuda-12.4', d('525.60.12')).status, 'too_old');
  assert.equal(G.driverCompat('CUDA 12', d('535.54.03')).status, 'compatible');
  assert.equal(G.driverCompat('cuda12', d('527.41', 'win32')).status, 'compatible');
  assert.equal(G.driverCompat('cuda_12.1.1', d('527.40', 'win32')).status, 'too_old');
  assert.equal(G.driverCompat('cuda-11.8', d('450.80.02')).status, 'compatible');
  assert.equal(G.driverCompat('cuda-11.8', d('450.80.01')).status, 'too_old');
  assert.equal(G.driverCompat('cuda-11.8', d('452.39', 'win32')).status, 'compatible');
  assert.equal(G.driverCompat('cuda-11.8', d('452.38', 'win32')).status, 'too_old');
  assert.equal(G.driverCompat('cuda-12.4', d('551.23', 'win32')).required, '527.41');
  assert.match(G.driverCompat('cuda-12.4', d('551.23')).source, /not verified on hardware/);
  assert.equal(G.driverCompat('cuda-12.4', {version: '551.23', platform: 'linux'}).status, 'compatible');
  for (const [r, i] of [['rocm-6', d('551.23')], ['cuda-99', d('551.23')], ['cuda-12', null], ['cuda-12', {vendor: 'amd', version: '1', platform: 'linux'}],
    ['cuda-12', d('551.23', 'darwin')], ['cuda-12', d('x1')], ['cuda-12', d(5)], [5, d('551.23')], ['cuda-12'.repeat(10), d('551.23')], ['cuda-10.2', d('440.33')]]) {
    const res = G.driverCompat(r, i);
    assert.equal(res.status, 'unknown');
    assert.ok(res.reason && res.source);
  }
});

test('computeTotals never counts unknown VRAM as zero', () => {
  assert.deepEqual(G.computeTotals([]), {deviceCount: 0, vramBytes: null, freeVramBytes: null, vramComplete: false, label: 'unknown'});
  assert.deepEqual(G.computeTotals(undefined).deviceCount, 0);
  const t = G.computeTotals([{vramBytes: 10, freeVramBytes: 4, label: 'measured'}, {vramBytes: null, freeVramBytes: null, label: 'runtime-reported'}]);
  assert.equal(t.vramBytes, 10);
  assert.equal(t.vramComplete, false);
  assert.equal(t.label, 'measured');
  assert.equal(G.computeTotals([{vramBytes: 10, label: 'estimated'}]).label, 'estimated');
  assert.equal(G.computeTotals([{vramBytes: 10, label: 'runtime-reported'}]).label, 'runtime-reported');
});

// ---- runner
test('runTool is bounded, shell-free and returns null on any failure', () => {
  assert.equal(G.runTool('definitely-not-a-real-tool-xyz', []), null);
  assert.equal(G.runTool('bad name; rm', []), null);
  assert.equal(G.runTool(5, []), null);
  assert.equal(G.runTool('node', 'nope'), null);
  const out = G.runTool('node', ['-p', '1+1'], {timeoutMs: 30000});
  assert.ok(out !== null, 'node -p should succeed with extended timeout');
  assert.equal(out.trim(), '2');
});

// ---- orchestration
const execFrom = map => {
  const calls = [];
  const fn = (file, args) => { calls.push([file, args]); const k = `${file} ${args.join(' ')}`.trim(); return Object.hasOwn(map, k) ? map[k] : null; };
  fn.calls = calls;
  return fn;
};
const on = (...names) => n => names.includes(n);
const key = (file, args) => `${file} ${args.join(' ')}`.trim();

test('detectAccelerators: multi-GPU NVIDIA with CUDA version, MIG and throttle', () => {
  const exec = execFrom({
    [key('nvidia-smi', G.NVIDIA_EXTENDED_ARGS)]: fx('nvidia-smi-extended.txt'),
    'nvidia-smi': fx('nvidia-smi-header.txt'),
    'nvidia-smi -L': fx('nvidia-smi-L-mig.txt')
  });
  const {gpu, npu} = G.detectAccelerators({platform: 'linux', arch: 'x64', commands: on('nvidia-smi'), exec});
  assert.equal(gpu.status, 'detected');
  assert.equal(gpu.source, 'nvidia-smi');
  assert.equal(gpu.devices.length, 2);
  assert.equal(gpu.totals.deviceCount, 2);
  assert.equal(gpu.totals.vramBytes, (24564 + 40960) * MIB);
  assert.equal(gpu.totals.freeVramBytes, 21000 * MIB);
  assert.equal(gpu.cuda.version, '12.4');
  assert.equal(gpu.mig.instanceCount, 2);
  assert.equal(gpu.devices[0].throttle.reasons[0], 'sw_power_cap');
  assert.equal(gpu.vramBytes, 40960 * MIB);
  assert.equal(npu.status, 'unknown');
  assert.ok(exec.calls.every(([f]) => f === 'nvidia-smi'));
  assert.ok(gpu.probes.some(p => p.tool === 'nvidia-smi' && p.result === 'parsed'));
});

test('detectAccelerators: falls back to the legacy NVIDIA query', () => {
  const exec = execFrom({[key('nvidia-smi', G.NVIDIA_LEGACY_ARGS)]: fx('nvidia-smi-legacy.txt')});
  const {gpu} = G.detectAccelerators({platform: 'linux', arch: 'x64', commands: on('nvidia-smi'), exec});
  assert.equal(gpu.status, 'detected');
  assert.equal(gpu.devices.length, 2);
  assert.equal(gpu.cuda, undefined);
});

test('detectAccelerators: unreadable nvidia-smi stays unknown with a reason', () => {
  const bad = G.detectAccelerators({platform: 'linux', arch: 'x64', commands: on('nvidia-smi'), exec: () => 'Failed to initialize NVML'});
  assert.equal(bad.gpu.status, 'unknown');
  assert.match(bad.gpu.reason, /nvidia-smi/);
  const none = G.detectAccelerators({platform: 'linux', arch: 'x64', commands: on('nvidia-smi'), exec: () => null});
  assert.equal(none.gpu.status, 'unknown');
});

test('detectAccelerators: nothing on PATH is unknown, with Apple hint', () => {
  const r = G.detectAccelerators({platform: 'linux', arch: 'x64', commands: () => false, exec: () => { throw new Error('must not run'); }});
  assert.equal(r.gpu.status, 'unknown');
  assert.match(r.gpu.reason, /none was on PATH/);
  assert.equal(r.npu.status, 'unknown');
  const a = G.detectAccelerators({platform: 'darwin', arch: 'arm64', commands: () => false, exec: () => null});
  assert.match(a.gpu.reason, /unified memory/);
  const d = G.detectAccelerators({platform: 'darwin', arch: 'arm64', commands: on('sysctl'), exec: execFrom({'sysctl -n hw.memsize': '34359738368\n', 'sysctl -n machdep.cpu.brand_string': 'Intel Xeon\n'})});
  assert.equal(d.gpu.status, 'unknown');
  assert.match(d.gpu.reason, /Apple Silicon chip/);
  const nomem = G.detectAccelerators({platform: 'darwin', arch: 'arm64', commands: on('sysctl'), exec: () => null});
  assert.equal(nomem.gpu.status, 'unknown');
  const defaults = G.detectAccelerators({commands: () => false});
  assert.equal(defaults.gpu.status, 'unknown');
  const noCommands = G.detectAccelerators({platform: 'linux', arch: 'x64', exec: 5, probes: 'bad'});
  assert.equal(noCommands.gpu.status, 'unknown');
});

const appleExec = extra => execFrom({
  'sysctl -n hw.memsize': fx('sysctl-memsize.txt'), 'sysctl -n machdep.cpu.brand_string': fx('sysctl-brand.txt'),
  'system_profiler SPDisplaysDataType -json': fx('system-profiler-displays.json'), 'sysctl -n iogpu.wired_limit_mb': fx('sysctl-wired-limit.txt'), ...extra
});

test('detectAccelerators: Apple Silicon unified memory is an estimate; ANE is detection only', () => {
  const {gpu, npu} = G.detectAccelerators({platform: 'darwin', arch: 'arm64', commands: on('sysctl', 'system_profiler'), exec: appleExec()});
  assert.equal(gpu.status, 'detected');
  const d = gpu.devices[0];
  assert.equal(d.vendor, 'apple');
  assert.equal(d.label, 'estimated');
  assert.equal(d.vramBytes, Math.floor(32 * GIB * 2 / 3));
  assert.equal(d.gpuCores, 19);
  assert.equal(d.freeVramBytes, null);
  assert.equal(gpu.freeVramBytes, null);
  assert.equal(gpu.totals.label, 'estimated');
  assert.equal(gpu.source, 'sysctl+system_profiler');
  assert.equal(npu.status, 'detected');
  assert.equal(npu.devices[0].name, 'Apple Neural Engine');
  assert.equal(npu.devices[0].detectionOnly, true);
  assert.match(npu.reason, /No TOPS/);
  const set = G.detectAccelerators({platform: 'darwin', arch: 'arm64', commands: on('sysctl'), exec: appleExec({'sysctl -n iogpu.wired_limit_mb': '24576\n', 'system_profiler SPDisplaysDataType -json': 'garbage'})});
  assert.equal(set.gpu.devices[0].vramBytes, 24576 * MIB);
  assert.equal(set.gpu.devices[0].label, 'measured');
  assert.equal(set.gpu.devices[0].gpuCores, null);
});

test('detectAccelerators: Intel xpu-smi, sycl-ls and NPU', () => {
  const sycl = G.detectAccelerators({platform: 'linux', arch: 'x64', commands: on('sycl-ls'), exec: execFrom({'sycl-ls': fx('sycl-ls.txt')})});
  assert.equal(sycl.gpu.devices.length, 1);
  assert.equal(sycl.gpu.vramBytes, null);
  assert.equal(sycl.gpu.totals.vramBytes, null);
  assert.equal(sycl.npu.status, 'detected');
  const both = G.detectAccelerators({platform: 'linux', arch: 'x64', commands: on('sycl-ls', 'xpu-smi'), exec: execFrom({'sycl-ls': fx('sycl-ls.txt'), 'xpu-smi discovery -j': fx('xpu-smi-discovery.json')})});
  assert.equal(both.gpu.devices[0].name, 'Intel(R) Data Center GPU Max 1550');
  assert.equal(both.gpu.vramBytes, 137438953472);
  assert.equal(both.npu.devices.length, 1);
  assert.equal(both.gpu.source, 'xpu-smi/sycl-ls');
});

test('detectAccelerators: AMD via rocm-smi, then amd-smi', () => {
  const rocm = G.detectAccelerators({platform: 'linux', arch: 'x64', commands: on('rocm-smi', 'amd-smi'), exec: execFrom({'rocm-smi --showproductname --showmeminfo vram --json': fx('rocm-smi.json')})});
  assert.equal(rocm.gpu.devices[0].name, 'Radeon RX 7900 XTX');
  const amd = G.detectAccelerators({platform: 'linux', arch: 'x64', commands: on('amd-smi'), exec: execFrom({'amd-smi static --json': fx('amd-smi-static.json'), 'amd-smi metric --json': fx('amd-smi-metric.json')})});
  assert.equal(amd.gpu.devices[0].freeVramBytes, 24260 * MIB);
  const noMetric = G.detectAccelerators({platform: 'linux', arch: 'x64', commands: on('amd-smi'), exec: execFrom({'amd-smi static --json': fx('amd-smi-static.json')})});
  assert.equal(noMetric.gpu.devices[0].freeVramBytes, null);
  assert.equal(noMetric.gpu.vramBytes, 24560 * MIB);
  const mac = G.detectAccelerators({platform: 'darwin', arch: 'x64', commands: () => true, exec: () => { throw new Error('must not run'); }});
  assert.equal(mac.gpu.status, 'unknown');
});

test('detectAccelerators: Windows CIM and PnP, vendor tool outranks CIM', () => {
  const win = {[key('powershell', G.WINDOWS_VIDEO_ARGS)]: fx('win-video-controller.json'), [key('powershell', G.WINDOWS_NPU_ARGS)]: fx('win-pnp-npu.json')};
  const a = G.detectAccelerators({platform: 'win32', arch: 'x64', commands: on('powershell'), exec: execFrom(win)});
  assert.equal(a.gpu.devices.length, 2);
  assert.equal(a.gpu.source, 'windows-cim');
  assert.equal(a.npu.devices[0].vendor, 'intel');
  assert.equal(a.gpu.vramBytes, 1073741824);
  const b = G.detectAccelerators({platform: 'win32', arch: 'x64', commands: on('powershell', 'nvidia-smi'), exec: execFrom({...win, [key('nvidia-smi', G.NVIDIA_LEGACY_ARGS)]: 'NVIDIA GeForce RTX 4070, 12282, 11000, 551.23'})});
  assert.deepEqual(b.gpu.devices.map(d => d.vendor), ['nvidia', 'intel']);
  assert.equal(b.gpu.devices[0].label, 'measured');
  assert.equal(b.gpu.source, 'nvidia-smi, windows-cim');
  const linuxWin = G.detectAccelerators({platform: 'linux', arch: 'x64', commands: on('powershell'), exec: execFrom(win)});
  assert.equal(linuxWin.gpu.status, 'unknown');
});

test('detectAccelerators: Vulkan is a fallback below vendor tools', () => {
  const vk = {'vulkaninfo --summary': fx('vulkaninfo-summary.txt')};
  const only = G.detectAccelerators({platform: 'linux', arch: 'x64', commands: on('vulkaninfo'), exec: execFrom(vk)});
  assert.equal(only.gpu.devices.length, 1);
  assert.equal(only.gpu.source, 'vulkaninfo');
  const withAmd = G.detectAccelerators({platform: 'linux', arch: 'x64', commands: on('vulkaninfo', 'rocm-smi'), exec: execFrom({...vk, 'rocm-smi --showproductname --showmeminfo vram --json': fx('rocm-smi.json')})});
  assert.equal(withAmd.gpu.devices.length, 1);
  assert.equal(withAmd.gpu.devices[0].label, 'measured');
  const two = G.detectAccelerators({platform: 'linux', arch: 'x64', commands: on('vulkaninfo'), exec: execFrom({'vulkaninfo --summary': 'GPU0:\n\tapiVersion = 1.3.1\n\tdeviceType = PHYSICAL_DEVICE_TYPE_OTHER\n\tdeviceName = Mystery A\nGPU1:\n\tapiVersion = 1.3.1\n\tdeviceType = PHYSICAL_DEVICE_TYPE_OTHER\n\tdeviceName = Mystery B\n'})});
  assert.equal(two.gpu.devices.length, 2);
});

test('detectAccelerators: injectable probes replace defaults; a throwing probe is contained', () => {
  const custom = {status: 'x', devices: [{vendor: 'nvidia', name: 'Fake', vramBytes: 8 * GIB, freeVramBytes: 4 * GIB, driver: '1', label: 'measured'}]};
  const r = G.detectAccelerators({platform: 'linux', arch: 'x64', commands: () => false, probes: {nvidia: () => custom, amd: () => { throw new Error('boom'); }, vulkan: () => null, bogus: () => custom, intel: 'not a function'}});
  assert.equal(r.gpu.status, 'detected');
  assert.equal(r.gpu.devices.length, 1);
  assert.equal(r.gpu.source, 'nvidia-smi');
});

// ---- profileHost integration
const sys = {platform: () => 'linux', arch: () => 'x64', totalmem: () => 64e9, freemem: () => 32e9, cpus: () => [{model: 'Fixture CPU'}], release: () => '6.0.0'};

test('profileHost keeps gpu fields, adds the new ones, stays localsutra.hardware.v1', () => {
  const exec = execFrom({[key('nvidia-smi', G.NVIDIA_EXTENDED_ARGS)]: fx('nvidia-smi-extended.txt'), 'nvidia-smi': fx('nvidia-smi-header.txt')});
  const h = profileHost({system: sys, commands: on('nvidia-smi'), exec, disk: () => ({freeBytes: 1})});
  assert.equal(h.schema, 'localsutra.hardware.v1');
  const g = h.profile.gpu;
  for (const k of ['status', 'devices', 'vramBytes', 'freeVramBytes', 'source']) assert.ok(k in g, k);
  assert.equal(g.devices[0].driver, '551.23');
  assert.equal(typeof g.devices[0].vramBytes, 'number');
  assert.equal(g.totals.deviceCount, 2);
  assert.equal(h.profile.npu.status, 'unknown');
  assert.ok(typeof h.profile.npu.reason === 'string');
  assert.ok(!h.limitations.some(l => /NVIDIA via nvidia-smi only/i.test(l)));
  assert.ok(h.limitations.some(l => /fixtures only/.test(l) && /not verified on real hardware|have not verified/.test(l)));
  const accepted = acceptHardwareProfile(JSON.parse(JSON.stringify(h)));
  assert.equal(accepted.trust, 'sealed');
});

test('profileHost accepts the probes map and the legacy zero-arg exec', () => {
  const h = profileHost({system: sys, commands: on('nvidia-smi'), exec: () => 'Fixture GPU, 8192, 8000, 551.23', disk: () => ({freeBytes: 1})});
  assert.equal(h.profile.gpu.status, 'detected');
  assert.equal(h.profile.gpu.devices[0].name, 'Fixture GPU');
  const p = profileHost({system: sys, commands: () => false, probes: {npu: () => ({npus: [{vendor: 'intel', name: 'Fake NPU', source: 'test'}]})}, disk: () => ({freeBytes: 1})});
  assert.equal(p.profile.gpu.status, 'unknown');
  assert.equal(p.profile.npu.status, 'detected');
});

// ---- fuzzing (seeded, deterministic)
function prng(seed) { let s = seed >>> 0; return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const PARSERS = {
  parseNvidiaSmi: G.parseNvidiaSmi, parseNvidiaSmiExtended: G.parseNvidiaSmiExtended, decodeThrottleReasons: G.decodeThrottleReasons, parseNvidiaSmiHeader: G.parseNvidiaSmiHeader,
  parseNvidiaSmiList: G.parseNvidiaSmiList, parseRocmSmi: G.parseRocmSmi, parseAmdSmiStatic: G.parseAmdSmiStatic, parseAmdSmiMetric: G.parseAmdSmiMetric, parseXpuSmi: G.parseXpuSmi,
  parseSyclLs: G.parseSyclLs, parseSysctlMemsize: G.parseSysctlMemsize, parseCpuBrandString: G.parseCpuBrandString, parseSystemProfilerDisplays: G.parseSystemProfilerDisplays,
  parseWiredLimit: G.parseWiredLimit, parseVulkanSummary: G.parseVulkanSummary, parseWindowsVideoController: G.parseWindowsVideoController, parseWindowsPnpNpu: G.parseWindowsPnpNpu
};
const SAMPLES = ['nvidia-smi-legacy.txt', 'nvidia-smi-extended.txt', 'nvidia-smi-header.txt', 'nvidia-smi-L-mig.txt', 'rocm-smi.json', 'amd-smi-static.json', 'amd-smi-metric.json', 'xpu-smi-discovery.json', 'sycl-ls.txt',
  'sysctl-memsize.txt', 'sysctl-brand.txt', 'system-profiler-displays.json', 'sysctl-wired-limit.txt', 'vulkaninfo-summary.txt', 'win-video-controller.json', 'win-pnp-npu.json'].map(fx);

test('fuzz: random bytes never throw and are never "detected"', () => {
  const rnd = prng(0xC0FFEE);
  for (const [name, parse] of Object.entries(PARSERS)) {
    for (let i = 0; i < 400; i++) {
      const len = 8 + Math.floor(rnd() * 300);
      let s = '';
      for (let j = 0; j < len; j++) s += String.fromCharCode(Math.floor(rnd() * (i % 2 ? 256 : 128)));
      let r;
      assert.doesNotThrow(() => { r = parse(s); }, name);
      assert.notEqual(r.status, 'detected', `${name} accepted garbage ${JSON.stringify(s.slice(0, 40))}`);
      assert.equal(r.status, 'unknown');
      assert.equal(typeof r.reason, 'string');
    }
  }
});

test('fuzz: non-string and hostile values never throw', () => {
  const values = [undefined, null, 0, 1, NaN, {}, [], () => 1, Symbol.iterator.toString(), '\u0000'.repeat(50), '{'.repeat(5000), '[' .repeat(5000), '{"__proto__": {"x": 1}}', '{"constructor": {"prototype": {}}}', '9'.repeat(100000), '\n'.repeat(1000)];
  for (const parse of Object.values(PARSERS)) for (const v of values) {
    let r;
    assert.doesNotThrow(() => { r = parse(v); });
    assert.equal(r.status, 'unknown');
  }
  assert.equal(Object.prototype.x, undefined);
});

test('fuzz: mutated real-format samples never throw and always return a well-formed result', () => {
  const rnd = prng(20261210);
  for (const parse of Object.values(PARSERS)) {
    for (const base of SAMPLES) {
      for (let i = 0; i < 60; i++) {
        let s = base;
        const edits = 1 + Math.floor(rnd() * 4);
        for (let e = 0; e < edits; e++) {
          const pos = Math.floor(rnd() * (s.length + 1));
          const kind = Math.floor(rnd() * 4);
          if (kind === 0) s = s.slice(0, pos) + s.slice(pos + 1 + Math.floor(rnd() * 5));
          else if (kind === 1) s = s.slice(0, pos) + String.fromCharCode(Math.floor(rnd() * 256)) + s.slice(pos);
          else if (kind === 2) s = s.slice(0, pos);
          else s = s.slice(0, pos) + s.slice(Math.max(0, pos - 10), pos) + s.slice(pos);
        }
        let r;
        assert.doesNotThrow(() => { r = parse(s); });
        assert.ok(r.status === 'detected' || (r.status === 'unknown' && typeof r.reason === 'string'));
        if (r.status === 'detected' && Array.isArray(r.devices)) for (const d of r.devices) assert.ok(d.vramBytes === null || Number.isSafeInteger(d.vramBytes));
      }
    }
  }
});

test('fuzz: orchestrator survives random exec output', () => {
  const rnd = prng(7);
  for (let i = 0; i < 60; i++) {
    const exec = () => { let s = ''; const n = Math.floor(rnd() * 120); for (let j = 0; j < n; j++) s += String.fromCharCode(Math.floor(rnd() * 256)); return rnd() < 0.2 ? null : s; };
    for (const [platform, arch] of [['linux', 'x64'], ['win32', 'x64'], ['darwin', 'arm64']]) {
      let r;
      assert.doesNotThrow(() => { r = G.detectAccelerators({platform, arch, commands: () => true, exec}); });
      assert.equal(r.gpu.status, 'unknown');
      assert.equal(r.npu.status, 'unknown');
      assert.doesNotThrow(() => JSON.stringify(r));
    }
  }
});
