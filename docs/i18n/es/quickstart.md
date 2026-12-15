Status: machine draft. Native-speaker review has not been done.

# Inicio rápido

LocalSutra AI es una CLI que funciona primero sin red. Comprueba si un modelo cabe probablemente en su RAM o VRAM, a qué velocidad podría correr una carga (las etiquetas se mantienen honestas), si Ollama o llama.cpp responden en loopback, y qué expone su pila en la red.

Sin clave de API. Sin cuenta. Sin red de forma predeterminada. La única salida integrada es el `intel --sync` opcional, y solo hacia hosts de la lista permitida.

Cada número lleva una etiqueta: measured, estimated, reported by the runtime, not run o unknown. Las respuestas de Intel dicen "no known issue in bundle dated X". No son un veredicto general de seguridad.

## Inicio en 20 segundos

Necesita Node.js 22 o más reciente.

```bash
npx localsutra-ai doctor
npx localsutra-ai audit --out my-audit
```

Instalación global opcional:

```bash
npm i -g localsutra-ai
localsutra doctor
localsutra audit --out my-audit
```

Desde un clon de git, sin instalación global:

```bash
node packages/cli/index.mjs doctor
```

Los informes se escriben juntos como `.json`, `.md` y `.html`. `--force` sustituye un conjunto que ya existe.

## Tres comandos

- `doctor` - perfil de hardware (CPU, RAM, disco y GPU cuando la herramienta existe).
- `fit` - ajuste aproximado de memoria del modelo. No promete que el modelo cargue.
- `probe` - salud del runtime en loopback para Ollama o llama.cpp. No es inferencia.

Esta página es un borrador de máquina para lectores de este idioma. No es una traducción revisada.
