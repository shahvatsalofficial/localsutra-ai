// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
// Demo only. One character of canonical() is changed in a temporary function.
// This is not a mutation-testing framework and it does not produce a mutation score.
import {canonical, seal} from '../packages/core/util.mjs';

const JOIN = ".join(',')";

export function oneCharacterMutation(source) {
  const at = source.indexOf(JOIN);
  if (at < 0) throw new Error('canonical source has no join comma to mutate');
  return source.slice(0, at) + ".join(';')" + source.slice(at + JOIN.length);
}

export function mutatedCanonical(source = canonical.toString()) {
  const mutated = oneCharacterMutation(source);
  // Concatenate. A template literal would interpolate ${...} inside canonical's source.
  const factory = new Function('return (' + mutated + ');');
  return factory();
}

export function showMutation(value = [1, 2]) {
  const fn = mutatedCanonical();
  const original = canonical(value);
  const mutated = fn(value);
  const sealed = seal({items: value});
  return {
    original,
    mutated,
    differs: original !== mutated,
    mutation: "first .join(',') comma became a semicolon",
    sealSha256: sealed.evidence.sha256,
  };
}
