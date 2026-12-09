// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
// Public library surface. The CLI remains the supported way to produce reports.

export {VERSION} from './version.mjs';
export {seal, verifySeal, canonical, redact, loadJSON, safeUrl, ALLOWED_PORTS} from './util.mjs';
export {profileHost, fitModel, fitCatalog, acceptHardwareProfile, parseNvidiaSmi, parseMemAvailable, parseVmStat} from './hardware.mjs';
