// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah

/**
 * Hand-written declarations for `packages/api/index.mjs`.
 * These types are not generated from `schemas/v1` or from the JavaScript sources.
 * The module re-exports the core functions. It does not wrap them.
 *
 * `schema` on each report is the schemaVersion const (`localsutra.*.v1`).
 * Sealed reports do not carry a separate `schemaVersion` property.
 * GPU, NPU, storage and VRAM objects may include probe fields beyond the ones listed here.
 */

export interface ReportEvidence {
  algorithm: 'sha256';
  canonicalVersion: 1;
  sha256: string;
}

/** Envelope shared by sealed hardware, fit and privacy reports. */
export interface Report<TSchema extends string = string> {
  schema: TSchema;
  canonicalVersion: 1;
  evidence: ReportEvidence;
}

export interface HardwareTools {
  ollama: boolean;
  llamaServer: boolean;
  nvidiaSmi: boolean;
  node: boolean;
}

export interface HardwareProfile {
  os: string;
  architecture: string;
  wsl: boolean;
  cpuLogical: number;
  cpuModel: string;
  ramBytes: number;
  freeRamBytes: number;
  memorySource: string;
  systemMemoryBytesEstimate: number;
  gpu: {status: string};
  npu: {status: string};
  storage: {status: string};
  tools: HardwareTools;
}

export interface HardwareReport extends Report<'localsutra.hardware.v1'> {
  source: string;
  profile: HardwareProfile;
  limitations: string[];
}

export interface HostSystem {
  platform: () => string;
  arch: () => string;
  release?: () => string;
  cpus?: () => Array<{model?: string} | undefined>;
  totalmem?: () => number;
  freemem?: () => number;
}

export interface ProfileHostOptions {
  system?: HostSystem;
  commands?: (name: string) => boolean;
  exec?: (file: string, args?: readonly string[], opts?: {timeoutMs?: number}) => string | null;
  disk?: () => {freeBytes: number};
  probes?: Record<string, (ctx: unknown) => unknown>;
}

export interface FitModelInput {
  id?: string;
  parametersB: number;
  bitsPerWeight: number;
  contextTokens?: number;
  kvBytesPerToken?: number;
  extraOverheadGB?: number;
  license?: string;
  source?: string;
}

export interface FitCatalogMeta {
  profileSource?: string;
  profileSha256?: string | null;
  trust?: string;
}

export interface FitResult extends Report<'localsutra.fit.v1'> {
  inputs: {profileSource: string; profileSha256: string | null};
  model: {
    id: string;
    parametersB: number;
    bitsPerWeight: number;
    contextTokens: number;
    license: string;
    source: string;
  };
  hardware: {
    os: string;
    architecture: string;
    freeRamGB: number;
    usableRamGB: number;
    gpuStatus: string;
  };
  estimate: {
    weightsGB: number;
    kvCacheGB: number | null;
    overheadGB: number;
    multiplier: number;
    reserveGB: number;
    rangeGB: {best: number; likely: number; worst: number};
    estimatedRequiredGB: number;
    fitCategory: 'fits_comfortably' | 'tight' | 'does_not_fit' | 'unknown';
    kind: 'heuristic_not_measured';
    vram: {status: string};
    gpuOffloading: string;
    speed: string;
    modelQuality: string;
    assumptions: string[];
  };
  limitations: string[];
}

export interface FitCatalogReport extends Report<'localsutra.catalog.v1'> {
  inputs: {profileSource: string; profileSha256: string | null; trust: string};
  summary: {
    total: number;
    fitsComfortably: number;
    tight: number;
    doesNotFit: number;
    unknown: number;
  };
  results: FitResult[];
}

export interface PrivacyClaimSet {
  coreHasNoMandatoryCloudApiKey: boolean;
  remoteEndpointBlockedByValidation: boolean;
  modelRuntimeEgress: 'not_tested';
  modelRuntimeTelemetry: 'not_tested';
}

export interface PrivacyInventoryRow {
  field: string;
  storedIn: string;
  retention: string;
  shared: string;
}

export interface PrivacyReport extends Report<'localsutra.privacy.v1'> {
  endpointAllowed: boolean;
  reason: string;
  claims: PrivacyClaimSet;
  dataInventory: PrivacyInventoryRow[];
  notes: string[];
}

export function profileHost(options?: ProfileHostOptions): HardwareReport;

export function fitCatalog(models: FitModelInput[], hw: HardwareReport, meta?: FitCatalogMeta): FitCatalogReport;

export function privacyAudit(options?: {endpoint?: string}): PrivacyReport;

/** True when the SHA-256 seal matches the canonical body. False when the value is missing, edited, or not a sealed object. Does not throw. */
export function verifySeal(value: unknown): boolean;
