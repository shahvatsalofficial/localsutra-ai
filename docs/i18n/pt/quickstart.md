Status: machine draft. Native-speaker review has not been done.

# Início rápido

LocalSutra AI é uma CLI offline-first. Ela verifica se um modelo provavelmente cabe na sua RAM ou VRAM, quão rápido uma carga pode correr (os rótulos continuam honestos), se o Ollama ou o llama.cpp respondem em loopback, e o que a sua pilha expõe na rede.

Sem chave de API. Sem conta. Sem rede por padrão. O único caminho de saída integrado é o `intel --sync` opcional, e só para hosts na lista permitida.

Cada número tem um rótulo: measured, estimated, reported by the runtime, not run ou unknown. As respostas do Intel dizem "no known issue in bundle dated X". Não são um veredito geral de segurança.

## Início em 20 segundos

Precisa de Node.js 22 ou mais recente.

```bash
npx localsutra-ai doctor
npx localsutra-ai audit --out my-audit
```

Instalação global opcional:

```bash
npm i -g localsutra-ai
localsutra doctor
localsutra audit --out my-audit
```

A partir de um clone git, sem instalação global:

```bash
node packages/cli/index.mjs doctor
```

Os relatórios são escritos em conjunto como `.json`, `.md` e `.html`. `--force` substitui um conjunto que já existe.

## Três comandos

- `doctor` - perfil de hardware (CPU, RAM, disco e GPU quando a ferramenta existe).
- `fit` - ajuste aproximado da memória do modelo. Não promete que o modelo carregue.
- `probe` - saúde do runtime em loopback para Ollama ou llama.cpp. Não é inferência.

Esta página é um rascunho de máquina para leitores desta língua. Não é uma tradução revista.
