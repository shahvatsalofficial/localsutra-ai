// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah

// Linear patterns only. Each replacement is a label, never a prefix or suffix of the secret.
const RULES = [
  ['pem', /-----BEGIN [A-Z ]{0,40}PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]{0,40}PRIVATE KEY-----|$)/g],
  ['huggingface', /\bhf_[A-Za-z0-9]{20,}\b/g],
  ['google', /\bAIza[0-9A-Za-z\-_]{35}\b/g],
  ['slack', /\bxox[baprs]-[0-9A-Za-z-]{10,}\b/g],
  ['stripe', /\bsk_live_[0-9A-Za-z]{16,}\b/g],
  ['gitlab', /\bglpat-[0-9A-Za-z\-_]{16,}\b/g],
  ['jwt', /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g],
  ['database-url', /\b(?:postgres|postgresql|mysql|mongodb(?:\+srv)?|redis):\/\/[^:\s]+:[^@\s]+@\S+/gi],
  ['azure', /\bAccountKey=[A-Za-z0-9+/=]{20,}/g],
  ['aws-secret', /\b(?:aws_secret_access_key|AWS_SECRET_ACCESS_KEY)\s*[:=]\s*\S+/g],
  ['openai', /\bsk-[A-Za-z0-9_-]{12,}\b/g],
  ['github', /\bgh[pousr]_[A-Za-z0-9]{12,}\b/g],
  ['github-pat', /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g],
  ['npm', /\bnpm_[A-Za-z0-9]{20,}\b/g],
  ['aws-access', /\bAKIA[0-9A-Z]{16}\b/g],
  ['bearer', /\bBearer\s+[A-Za-z0-9_.\-]{12,}/g],
  ['assignment', /([A-Za-z0-9_]*(?:TOKEN|PASSWORD|SECRET|API_KEY)[A-Za-z0-9_]*\s*[:=]\s*)(\S+)/gi]
];

export function redact(text) {
  let s = String(text);
  for (const [name, re] of RULES) {
    re.lastIndex = 0;
    if (name === 'assignment') s = s.replace(re, `$1[REDACTED:${name}]`);
    else if (name === 'aws-secret') s = s.replace(re, `[REDACTED:${name}]`);
    else s = s.replace(re, `[REDACTED:${name}]`);
  }
  return s;
}
