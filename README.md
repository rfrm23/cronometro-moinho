# Cronómetro do Moinho

App web para iPhone que mede, pelo som, quanto tempo o moinho de uma máquina de café automática mói. Carregas em **Armar**, carregas no botão do café na máquina, e a app conta sozinha enquanto ouvir o moinho. Distingue o moinho **com café** do moinho **em vazio** e continua a contar quando o café acaba a meio.

Todo o som é processado no telemóvel. As gravações só saem dele quando carregas em **Enviar gravações**, e vão para um repositório privado teu.

## Como funciona

1. **Análise de frequência.** A cada ~21 ms a app calcula o espectro do som (FFT de 2048 pontos) e resume-o em 48 bandas de frequência. A análise é sempre feita a 48 kHz, como a calibração: se o iPhone abrir o microfone a 44,1 kHz (por exemplo com auscultadores ligados), a app converte o som antes. Analisado a 44,1 kHz, o mesmo som dá bandas ligeiramente diferentes, e isso chegava para o enxaguamento passar por moinho.
2. **Impressão digital.** A partir das tuas gravações de exemplo (separador *Gravar*), a app aprende o espectro médio do moinho com café, do moinho em vazio e do fundo da cozinha. Também aprende quais as bandas onde o moinho se destaca.
3. **Deteção.** Uma janela de som conta como moinho quando junta duas coisas:
   - **presença:** as bandas características têm pelo menos a energia que o moinho produz. Sons a mais, como voz ou rádio, não estragam esta verificação;
   - **forma:** depois de alinhar o volume, não faltam bandas que o moinho teria. É isto que distingue o moinho da bomba ou do motor do grupo, que podem ser mais altos mas têm outra forma.
4. **Café ou vazio.** Junta duas pistas: a **forma** do espectro (de que modelo, com café ou em vazio, está mais perto) e o **tom do motor**. Em vazio, o motor sem carga assobia numa frequência fixa entre ~320 e 400 Hz, 15 a 29 dB acima das frequências vizinhas; com café, a moagem tapa-o. O tom mede-se num espectro fino (FFT de 8192 pontos, ~6 Hz) somado ao longo de ~0,4 s, como proeminência do pico mais forte em 300–480 Hz face à mediana de ±80 Hz à volta. Não depende do volume, por isso vale também com o telemóvel mais longe, onde a forma do café parece vazio. Vazio se 2,754 × forma + 0,827 × min(tom, 16) − 8,917 > 0 e forma > −0,8 (ajustado a 87 moagens rotuladas, deixando um dia de fora de cada vez). No resultado, as duas pistas usam só o som dentro da moagem; os primeiros 0,4 s (o motor a arrancar) ficam com a classe dos 0,4 s seguintes, e o ecrã só mostra "com café" ou "em vazio" depois desse arranque.
5. **Cronómetro.** Mostra "a moer" logo que reconhece o som e confirma o arranque depois de 0,2 s. Pára depois de 0,2 s sem moinho. O início e o fim contam a partir do instante real em que o som começou e em que o ouviu pela última vez.
   - **Início ao longe:** em vazio e com o telemóvel longe, o motor a ganhar velocidade parece-se com o moinho, mas não o suficiente para ligar (0,8–0,88), durante 1–2 s. Por isso, ao confirmar, a app recua o início até 2 s, enquanto o som se parecer com o moinho (média de 5 janelas ≥ 0,4) e com o volume a menos de 10 dB, mas só se antes houver uma subida nítida de volume (≥ 6 dB). Com um som contínuo antes, como uma chaleira, não recua.
   - **Fim pela queda de volume:** o moinho é muito constante (±1 dB). Se o volume cair mais de 10 dB face ao último segundo e ficar assim 0,15 s, a moagem acabou nesse instante, mesmo que logo a seguir a máquina faça um som parecido (a bomba ou o grupo), que antes se colava à moagem. O cronómetro pára na queda. A decisão "era o moinho?" continua a olhar para o som todo, até à pausa ou até 3 s depois da queda, como sem a queda, e só então aparece o resultado ("O moinho parou · a confirmar…" no ecrã).
   - **Arranque:** o moinho começa com uma subida brusca de volume (em média 22 dB) face ao que se ouvia 0,5 a 1,5 s antes. A referência é o percentil 20 dessa janela, para uma tosse mesmo antes não esconder a subida. Com subida de pelo menos 6 dB, a app confirma ao fim de 0,2 s. Sem subida (o som já lá estava, como uma chaleira que passa a parecer moinho), só confirma depois de 1 s estável e com os graves do moinho. O ecrã só mostra "A moer" quando o som dura pelo menos 0,25 s, para estalidos e loiça não acenderem o ecrã.
  - **Graves a mais:** a chaleira e outros eletrodomésticos têm mais energia abaixo de 300 Hz do que o moinho. Comparados com a impressão digital do café, depois de alinhar o volume, a chaleira sozinha dá 2,4 a 6,4 dB a mais; o moinho fica abaixo de 1 dB, e com a chaleira ligada por cima até fica abaixo de zero. Sem subida de volume, o arranque só conta até 2 dB; com subida, até 5 dB (o motor a ganhar velocidade tem alguns graves). Uma "moagem" inteira com mais de 3 dB é ignorada.
  - **Sons curtos:** uma "moagem" com menos de 3 s é outra coisa (uma tosse, a porta do micro-ondas). A app ignora-a e continua à escuta.
  - **Forma ao longo da moagem inteira:** quando o som pára, a app vê se se pareceu com o moinho durante o troço todo (mediana da semelhança, sem os primeiros 0,3 s). O moinho fica em 0,96 a 1; o enxaguamento da máquina, ao arrancar, só se parece de vez em quando (0,87 a 0,91): falta-lhe o tom do motor perto dos 3,5 kHz e tem agudos a mais. Com o telemóvel mais longe, o moinho chega mais baixo e esta medida também desce, por isso a app calcula ainda a média da semelhança com o volume alinhado à impressão digital: o moinho fica acima de 0,95 mesmo ao dobro da distância, o enxaguamento entre 0,89 e 0,92. O troço só é ignorado quando as duas ficam baixas (abaixo de 0,935 e de 0,94).
  - **Pulsação da bomba:** a bomba vibratória da máquina bate ao ritmo da rede elétrica, e os agudos (6 a 16 kHz) pulsam 50 vezes por segundo. A app mede essa pulsação em janelas de 0,5 s: o moinho fica até 3,7 dB, o enxaguamento entre 5 e 11 dB. Um troço com a forma imperfeita (abaixo de 0,935) e pulsação acima de 4,5 dB é ignorado, mesmo que a média com o volume alinhado passe.
  - **Visão geral do som inteiro:** no fim de cada troço com 3 s ou mais, a app junta duas medidas tiradas do som todo, em blocos de ~0,26 s (sem os primeiros 0,3 s e os últimos 0,2 s): o **tom do motor** (mediana da energia entre 2,8 e 4 kHz face a 1–2,8 kHz; moinho −10 a +1 dB, outros sons parecidos muitas vezes −21 a −10 dB) e a **instabilidade** (coeficiente de variação da envolvente 1,5–6 kHz em blocos de ~0,5 s, nos 20 % mais calmos; o moinho é muito constante). Nota = tom − 26,5 × instabilidade; abaixo de −20,2 o troço é ignorado (nas gravações, as moagens ficam entre −18,6 e −6, mesmo com o telemóvel mais longe, chaleira ou tosses por cima). Nenhuma das duas medidas depende do volume nem da impressão digital. Afinado com 80 moagens e 45 outros sons, deixando um dia de fora de cada vez.
   - **Sons por cima do moinho:** uma tosse ou uma porta estragam a forma, mas não tiram energia às bandas do moinho. Enquanto essa energia lá estiver, a app aguenta até 1 s sem parar. Isto só vale depois de ouvir o moinho estável durante 2 s: a bomba do enxaguamento dá impulsos curtos parecidos com o moinho, e assim não se colam uns aos outros.
   - **Tosse logo no início:** se uma tosse parte a moagem em dois, um troço curto seguido (sem silêncio pelo meio) de uma moagem com pelo menos 3 s junta-se a ela.
6. **Medições.** Depois de Armar, o botão passa a **Parar**. A medição termina sozinha quando o moinho pára (ou ao fim de 90 s sem o ouvir), ou quando carregas em Parar; se parares a meio de uma moagem, conta até ao último instante em que ouviu o moinho.
   - Cada medição fica no telemóvel como **não guardada** e aparece em *Últimas medições*, com o tempo, para acompanhares a moagem e a média.
   - Só passa para as **Gravações** (e só aí pode ser enviada) quando a classificas, escreves uma nota ou o tempo manual, ou carregas em **Guardar**. Dá para o fazer logo, ou mais tarde tocando na medição na lista.
   - Guarda-se o som das últimas 10 medições não guardadas; as mais antigas ficam só com o tempo, e a partir de 50 apagam-se.
   - Nas **Gravações**, a classificação, o tempo manual e a nota de uma gravação ainda não enviada podem ser alterados. Nas gravações do separador *Gravar* só a nota: mudar o tipo mudaria a impressão digital.
7. **Avaliação.** A classificação diz se a medição ficou certa ou o que correu mal (quando não ouviu o moinho: "certa, não houve moagem" ou "o moinho trabalhou e não o ouviu"). Segue com as gravações e serve para afinar a deteção.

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
