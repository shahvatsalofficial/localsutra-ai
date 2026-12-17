// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah

// Shell completion scripts. Names only. No paths, no network.

export const COMMAND_NAMES = Object.freeze([
  'doctor', 'fit', 'probe', 'infer', 'benchmark', 'compare', 'privacy', 'audit',
  'verify', 'install-skills', 'uninstall-skills', 'serve', 'demo',
  'advisories', 'ask', 'baseline', 'bench', 'brief', 'check', 'cloud', 'completions', 'cost', 'datalayer',
  'diagnose', 'explain', 'exposure', 'fleet', 'help', 'history', 'intel', 'inventory',
  'measure', 'modelinfo', 'next', 'publish-check', 'recommend', 'sanity', 'scan',
  'scan-model', 'secrets', 'speed', 'supplychain', 'watch', 'whatif', 'why'
]);

const SHELLS = new Set(['bash', 'zsh', 'fish', 'powershell']);

function words() {
  for (const name of COMMAND_NAMES) {
    if (!/^[a-z][a-z0-9-]{0,63}$/.test(name)) throw new Error(`bad command name: ${name}`);
  }
  return COMMAND_NAMES;
}

function bash() {
  const list = words().join(' ');
  return `# LocalSutra bash completions. No network.
_localsutra() {
  local cmds="${list}"
  COMPREPLY=( $(compgen -W "$cmds" -- "\${COMP_WORDS[COMP_CWORD]}") )
}
complete -F _localsutra localsutra
`;
}

function zsh() {
  const list = words().join(' ');
  return `# LocalSutra zsh completions. No network.
#compdef localsutra
_localsutra() {
  local -a cmds
  cmds=(${list})
  _describe 'command' cmds
}
compdef _localsutra localsutra 2>/dev/null || true
`;
}

function fish() {
  const lines = words().map(name => `complete -c localsutra -n __fish_use_subcommand -a ${name} -d command`);
  return `# LocalSutra fish completions. No network.\n${lines.join('\n')}\n`;
}

function powershell() {
  const list = words().map(name => `'${name}'`).join(', ');
  return `# LocalSutra PowerShell completions. No network.
Register-ArgumentCompleter -Native -CommandName localsutra -ScriptBlock {
  param($wordToComplete, $commandAst, $cursorPosition)
  @(${list}) | Where-Object { $_ -like "$wordToComplete*" } | ForEach-Object {
    [System.Management.Automation.CompletionResult]::new($_, $_, 'ParameterValue', $_)
  }
}
`;
}

const BODIES = {bash, zsh, fish, powershell};

/** @param {string} shell bash, zsh, fish, or powershell (any case). */
export function completionScript(shell) {
  if (typeof shell !== 'string' || shell.length > 32) throw new Error('shell must be bash, zsh, fish or powershell');
  const name = shell.trim().toLowerCase();
  const build = BODIES[name];
  if (!build || !SHELLS.has(name)) throw new Error('shell must be bash, zsh, fish or powershell');
  return build();
}
