// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
const fs = require('node:fs');

const REPORT_MAX = 2999999;

function verdictFromFile(file) {
  if (typeof file !== 'string' || file.length === 0 || file.length > 1024) return 'Set localsutra.reportPath to a local report JSON file';
  let st;
  try { st = fs.statSync(file); } catch { return 'Report file could not be read'; }
  if (!st.isFile() || st.size > REPORT_MAX) return 'Report file could not be read';
  let report;
  try { report = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return 'Report file could not be read'; }
  if (!report || typeof report !== 'object' || Array.isArray(report)) return 'verdict not present';
  if (typeof report.verdict !== 'string' || report.verdict.length === 0 || report.verdict.length > 200) return 'verdict not present';
  return report.verdict;
}

function activate(context) {
  const vscode = require('vscode');
  const provider = {
    getTreeItem(item) { return item; },
    getChildren() {
      const file = vscode.workspace.getConfiguration('localsutra').get('reportPath');
      const item = new vscode.TreeItem(verdictFromFile(file));
      item.contextValue = 'localsutraVerdict';
      return [item];
    }
  };
  context.subscriptions.push(vscode.window.registerTreeDataProvider('localsutra.report', provider));
}

function deactivate() {}

module.exports = {activate, deactivate, verdictFromFile};
