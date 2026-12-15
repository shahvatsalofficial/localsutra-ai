Status: machine draft. Native-speaker review has not been done.

# Schnellstart

LocalSutra AI ist eine Offline-zuerst-Kommandozeile. Sie prüft, ob ein Modell voraussichtlich in Ihren RAM oder VRAM passt, wie schnell eine Last laufen könnte (die Kennzeichnungen bleiben ehrlich), ob Ollama oder llama.cpp auf dem Loopback antwortet, und was Ihr Stapel im Netz offenlegt.

Kein API-Schlüssel. Kein Konto. Standardmäßig kein Netz. Der einzige eingebaute Ausgang ist optionales `intel --sync`, und nur zu Hosts auf der Erlaubnisliste.

Jede Zahl trägt eine Kennzeichnung: measured, estimated, reported by the runtime, not run oder unknown. Intel-Antworten sagen "no known issue in bundle dated X". Das ist kein pauschales Sicherheitsurteil.

## Start in 20 Sekunden

Sie brauchen Node.js 22 oder neuer.

```bash
npx localsutra-ai doctor
npx localsutra-ai audit --out my-audit
```

Optionale globale Installation:

```bash
npm i -g localsutra-ai
localsutra doctor
localsutra audit --out my-audit
```

Aus einem Git-Klon, ohne globale Installation:

```bash
node packages/cli/index.mjs doctor
```

Berichte werden gemeinsam als `.json`, `.md` und `.html` geschrieben. `--force` ersetzt einen vorhandenen Satz.

## Drei Befehle

- `doctor` - Hardwareprofil (CPU, RAM, Platte und GPU, wenn das Werkzeug vorhanden ist).
- `fit` - ungefähre Modell-Speicher-Passung. Es verspricht nicht, dass das Modell lädt.
- `probe` - Loopback-Laufzeitprüfung für Ollama oder llama.cpp. Das ist keine Inferenz.

Diese Seite ist ein Maschinenentwurf für Leser dieser Sprache. Sie ist keine geprüfte Übersetzung.
