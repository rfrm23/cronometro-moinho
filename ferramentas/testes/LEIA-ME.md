# Ferramentas de teste (estudo da v0.3.8)

Ferramentas usadas para afinar e testar a v0.3.8 com as gravações reais (repositório `cronometro-moinho-dados`).
Os caminhos estão escritos à mão para a sessão em que foram usadas (`/tmp/claude-0/s/.../scratchpad` e
`/home/user/cronometro-moinho-dados`): ajustar antes de voltar a usar.

- `ref.mjs` → `ref.json`: referência (início/fim reais) de cada moagem, pelo volume e pela semelhança; `kind: ruido` nas gravações sem moinho.
- `labels.json` (feito por `fit.mjs`): café/vazio de cada gravação usada para afinar (perto/longe).
- `reg.mjs`: todas as gravações, contra a referência; compara versões do detetor.
- `cveval.mjs`, `ecra.mjs`: segundos com café/vazio errado no resultado e no ecrã.
- `feat.mjs`, `tone.mjs`, `fit.mjs`, `fit2.mjs`: tom do motor e ajuste da regra café/vazio (deixando um dia de fora).
- `stress.mjs`, `stress_k.mjs`: chaleiras simuladas e reais, tosse e porta reais, sons curtos.
- `distancia.mjs`: telemóvel mais longe/mais perto (ganho + fundo reposto).
- `ruidoganho.mjs`: falsos positivos nas gravações sem moinho com ganho.
- `colado.mjs`: moagem com um enxaguamento real colado logo a seguir.
- `lat2.mjs`: tempos de reação do ecrã.
- `e2e8.cjs`, `mkmix.mjs`: teste no browser (Chromium com microfone simulado por um WAV).
