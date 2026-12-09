# Cronómetro do Moinho

App web para iPhone que mede, pelo som, quanto tempo o moinho de uma máquina de café automática mói. Carregas em **Armar**, carregas no botão do café na máquina, e a app conta sozinha enquanto ouvir o moinho. Distingue o moinho **com café** do moinho **em vazio** e continua a contar quando o café acaba a meio.

Todo o som é processado no telemóvel. As gravações só saem dele quando carregas em **Enviar gravações**, e vão para um repositório privado teu.

## Como funciona

1. **Análise de frequência.** A cada ~21 ms a app calcula o espectro do som (FFT de 2048 pontos) e resume-o em 48 bandas de frequência.
2. **Impressão digital.** A partir das tuas gravações de exemplo (separador *Gravar*), a app aprende o espectro médio do moinho com café, do moinho em vazio e do fundo da cozinha. Também aprende quais as bandas onde o moinho se destaca.
3. **Deteção.** Uma janela de som conta como moinho quando junta duas coisas:
   - **presença:** as bandas características têm pelo menos a energia que o moinho produz. Sons a mais, como voz ou rádio, não estragam esta verificação;
   - **forma:** depois de alinhar o volume, não faltam bandas que o moinho teria. É isto que distingue o moinho da bomba ou do motor do grupo, que podem ser mais altos mas têm outra forma.
4. **Café ou vazio.** Cada janela é atribuída ao modelo (com café ou em vazio) cuja forma está mais perto.
5. **Cronómetro.** Mostra "a moer" logo que reconhece o som e confirma o arranque depois de 0,2 s. Pára depois de 0,2 s sem moinho. O início e o fim contam a partir do instante real em que o som começou e em que o ouviu pela última vez.
   - **Sons curtos:** uma "moagem" com menos de 3 s é outra coisa (uma tosse, a porta do micro-ondas). A app ignora-a e continua à escuta.
   - **Sons por cima do moinho:** uma tosse ou uma porta estragam a forma, mas não tiram energia às bandas do moinho. Enquanto essa energia lá estiver, a app aguenta até 1 s sem parar. Isto só vale depois de ouvir o moinho estável durante 2 s: a bomba do enxaguamento dá impulsos curtos parecidos com o moinho, e assim não se colam uns aos outros.
   - **Tosse logo no início:** se uma tosse parte a moagem em dois, um troço curto seguido (sem silêncio pelo meio) de uma moagem com pelo menos 3 s junta-se a ela.
6. **Avaliação.** Depois de cada medição podes dizer se ficou certa ou o que correu mal. Isso segue com as gravações e serve para afinar a deteção.

Sem impressão digital, a app usa um **modo básico**: deteta uma subida de volume de 12 dB acima do fundo.

## Ficheiros

| Ficheiro | O que é |
| --- | --- |
| `index.html` | Interface e estilos |
| `app.js` | Microfone, gravação, separadores, envio para o GitHub |
| `dsp.js` | Processamento de sinal e detetor, sem dependências. Corre no browser e em Node |
| `ferramentas/avaliar.mjs` | Corre o detetor sobre gravações WAV, para afinar os parâmetros |

## Avaliar gravações offline

```sh
node ferramentas/avaliar.mjs caminho/para/gravacoes
```

Lê os `.wav` e os `.json` que a app envia, constrói a impressão digital e mostra o que o detetor encontra em cada gravação.

## Publicar uma nova versão

```sh
ferramentas/versao.sh 0.1.1
```

Atualiza o número de versão em `index.html` e `app.js`. O número também serve para o Safari não usar ficheiros antigos em cache.
