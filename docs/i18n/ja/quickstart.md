Status: machine draft. Native-speaker review has not been done.

# クイックスタート

LocalSutra AI は、オフラインを基本とするコマンドラインツールです。モデルが RAM または VRAM に収まりそうか、処理がどの程度の速さで動きそうか（ラベルは誇張しません）、Ollama または llama.cpp がループバックで応答するか、スタックがネットワーク上で何を公開しているかを調べます。

API キーは不要です。アカウントは不要です。既定ではネットワークを使いません。組み込みの外向き通信は、任意の `intel --sync` だけで、許可リストのホストに限ります。

すべての数値にはラベルが付きます。measured、estimated、reported by the runtime、not run、unknown のいずれかです。Intel の答えは "no known issue in bundle dated X" です。包括的なセキュリティ判定ではありません。

## 20秒で始める

Node.js 22 以降が必要です。

```bash
npx localsutra-ai doctor
npx localsutra-ai audit --out my-audit
```

任意のグローバルインストール:

```bash
npm i -g localsutra-ai
localsutra doctor
localsutra audit --out my-audit
```

git クローンから、グローバルインストールなしで:

```bash
node packages/cli/index.mjs doctor
```

レポートは `.json`、`.md`、`.html` としてまとめて書かれます。`--force` は既存の一式を置き換えます。

## 三つのコマンド

- `doctor` - ハードウェアのプロファイル（CPU、RAM、ディスク、ツールがあるときの GPU）。
- `fit` - モデルメモリの概算フィット。モデルが読み込めるとは約束しません。
- `probe` - Ollama または llama.cpp のループバック健全性。推論ではありません。

このページは、この言語の読者向けの機械下書きです。検討済みの翻訳ではありません。
