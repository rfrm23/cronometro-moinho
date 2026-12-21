# Estudo: avaliação contínua da moagem (trabalho futuro)

Estado: **estudado, não incluído na app**. A app publicada é a v0.3.6 (verificação do som inteiro só no fim
de cada troço). Decisão de 17/12/2026: ficar com a v0.3.6 e guardar isto para mais tarde.

## A ideia

Além da verificação no fim do troço (v0.3.6), ir avaliando a "visão geral" do som enquanto a moagem decorre:

- só começa a avaliar quando o troço tem **3 s** (a duração mínima de uma moagem);
- a cada bloco de ~0,26 s calcula a nota da v0.3.6 (tom do motor − 26,5 × instabilidade) com tudo o que já
  se ouviu do troço;
- se a nota ficar abaixo do limite, **ignora logo o troço** e volta à escuta (não espera pelo fim).

O protótipo está em `dsp-continua.patch` (aplica-se ao `dsp.js` da v0.3.6 com `git apply`). Parâmetros novos,
todos desligados por omissão:

- `contFrom` (s): a partir de quando avalia (null = desligado; estudado com 3);
- `contMin`: limite da nota durante a moagem (por omissão o mesmo da verificação final, −20,2);
- `contBlock`: depois de ignorar, não deixa começar outro troço enquanto o som não parar (pior: não usar).

## Resultados (gravações até 16/12, 80 moagens e 45 outros sons parecidos)

| | v0.3.6 | Contínua, limite −20,2 | Contínua, limite −21,5 |
|---|---|---|---|
| Sítio normal: medições | 0 falsas, 0 falhadas | igual | igual |
| "A moer" falso no ecrã, total em 40 min sem moagem | 69 s | 64 s | 66 s |
| "A moer" falsos com 3 s ou mais | 6 | 3 | 4 |
| Telemóvel 2× mais perto: medições certas | 70/81 | 72/81 | 71/81 |
| Telemóvel 2× mais perto: falsas moagens | 11 | 9 | 9 |
| Telemóvel 1,4× mais perto: falsas moagens | 4 | 3 | 3 |
| Mais longe, chaleira | — | igual | igual |
| Tosse/porta por cima: medições estragadas (de 324) | 17 e 33 | 18 e 34 | 17 e 33 |

- O ganho é sobretudo no ecrã: 57 dos 63 "A moer" falsos duram menos de 3 s e a regra nem lhes chega.
- Risco (limite −20,2): com tosses/porta nos primeiros segundos, uma moagem verdadeira pode ser cortada aos 3 s
  e voltar a ser apanhada logo a seguir, com o início ~3 s atrasado (2 em 648 simulações).

## Tosse e frequências (estudado a 17/12)

Energia por faixa (moinho com café vs. 6 momentos da gravação de tosse/porta de 9/12 9:38):

| Faixa | Moinho | Tosse/porta |
|---|---|---|
| 100–1000 Hz | 67 % | 33–92 % |
| 1–2,8 kHz | 13 % | 12–36 % |
| 2,8–4 kHz (tom do motor) | 18 % | 1–3 % |
| 4–6 kHz | 1 % | 2–8 % |
| 6–16 kHz | 1 % | 1–7 % |

- A tosse partilha frequências com o moinho; um filtro não a separa. O que protege é deixar de fora os momentos
  com tosse: a instabilidade usa os 20 % de meios segundos mais calmos (com a mediana, a contínua cortaria
  moagens em 156 de 560 simulações, em vez de 8).
- Tirar blocos mais altos do que o típico (+2 a +6 dB) não ajudou: a tosse quase não muda o volume total.
- **Melhoria encontrada:** medir a instabilidade só na faixa do tom do motor (2,8–4 kHz) em vez de 1,5–6 kHz.
  Na contínua, moagens cortadas: tosse ao volume real 1/240 → 0/240, tosse contínua 1/80 → 0/80,
  tosse +6 dB 6/240 → 5/240. Na verificação final, passam 21 dos 45 outros sons em vez de 19. Proposta para
  quando se retomar: contínua a partir dos 3 s com a instabilidade em 2,8–4 kHz, e a verificação final como na v0.3.6.

## Ferramentas (`ferramentas/`)

Cópias dos scripts usados (corriam numa pasta de trabalho temporária; os caminhos no topo de cada um apontam para
ela e têm de ser ajustados). `dsp_v035.mjs` = `dsp.js` do commit ac0750d; `dsp_v036c.mjs` = `dsp.js` do commit
eb25f31 (v0.3.6); `dsp_run2.mjs` = v0.3.6 com `dsp-continua.patch`.

- `act3.mjs`: ativações do ecrã fora do moinho, tempo de "a moer" falso, moagens falhadas, ecrã a piscar.
- `stress.mjs`: chaleira e tosse/porta reais misturadas com as moagens (`NOSYN=1`, `V=1` para detalhe).
- `distancia.mjs`: telemóvel mais longe/perto (`G=6,3,0,-3,-6,-9`, `P='{...}'` parâmetros).
- `recolha.mjs`, `recolha2.mjs`: troços candidatos (>= 3 s) por ganho, rotulados moinho/outro.
- `blocos*.mjs`, `agreg.mjs`, `fit2.mjs`, `continua.mjs`, `gating.mjs`, `faixas.mjs`: valores por bloco,
  afinação (deixa-um-dia-de-fora), avaliação contínua, exclusão de blocos e faixas da instabilidade.
- `e2e5.cjs` + `mkmix.mjs`: teste no browser com microfone simulado (servir a app em 127.0.0.1:8123).
- `run.sh`: a bateria de testes da contínua.
