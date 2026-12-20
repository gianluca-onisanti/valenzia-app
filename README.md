# Valenzia

Caderno de mundo de RPG. Hoje o app tem um setor pronto, o **Atlas**: um
editor de mapas onde cada mapa é um **corpo celeste** (planeta ou lua). Os
outros setores (campanhas, personagens, bestiário) já têm lugar no menu
lateral e entram depois.

No Atlas você cria um planeta a partir de uma imagem ou desenha do zero,
divide a superfície em países, mares e zonas, pinta biomas e marca cidades e
pontos de interesse.

## Stack

| Parte | Tecnologia |
| --- | --- |
| `apps/web` | React 19 + TypeScript + Vite, react-router. Mapa em `<canvas>` |
| `apps/api` | Node 24 + Fastify 5 + Drizzle ORM + sharp |
| `packages/shared` | tipos, schemas zod, modelos de planeta, cálculo de área |
| Banco | PostgreSQL 17 |
| Deploy | Docker Compose: `db`, `api` e `web` (nginx servindo o build e fazendo proxy de `/api`) |

## Como rodar

### Tudo no Docker

```bash
docker compose up -d --build
```

Abra **http://localhost:8080**. A API aplica as migrações sozinha ao subir.

### Desenvolvimento (com recarga automática)

```bash
npm install
docker compose up -d db      # só o Postgres, na porta 5442
npm run db:migrate
npm run dev                  # API em :3100 e Vite em :5173
```

Abra **http://localhost:5173**. O Vite faz proxy de `/api` para a API.

As portas fogem das padrão de propósito (5442 em vez de 5432, 3100 em vez de
3000), para não brigar com um Postgres instalado na máquina nem com outros
projetos. Para mudar, copie `.env.example` para `.env`.

### Comandos

| Comando | O que faz |
| --- | --- |
| `npm run dev` | API + front com recarga automática |
| `npm run build` | checa os tipos dos três pacotes e gera o build do front |
| `npm test` | testes (vitest). Os de API usam o banco `valenzia_test` no Postgres do compose |
| `npm run db:generate` | gera migração nova depois de mexer em `apps/api/src/db/schema.ts` |
| `npm run db:migrate` | aplica as migrações pendentes |
| `npm run import:legacy` | importa um mundo do formato antigo (arquivos em `public/`). Veja o topo de `apps/api/src/scripts/import-legacy.ts` |

Para os testes de API, crie o banco uma vez:
`docker compose exec db psql -U valenzia -c "CREATE DATABASE valenzia_test"`.

## Modelo de dados

Cada mapa é uma linha em `bodies`. **Planeta ou lua não é uma coluna**:
quem tem `parent_id` é lua. Vincular um planeta a outro já faz dele uma lua.
A API garante que o vínculo tenha um nível só: lua não tem lua, e um planeta
que já tem luas não pode virar lua.

| Tabela | O que guarda |
| --- | --- |
| `bodies` | nome, descrição, **raio em km** (a interface mostra e recebe o diâmetro), largura e altura do mapa, `parent_id`, anéis (`rings`, jsonb), inclinação do eixo (`axial_tilt`, graus), sentido da rotação (`retrograde`), projeção de origem (`source_projection`), miniatura, `revision` |
| `materials` | os materiais de terreno do corpo: nome, fase (`solid`, `liquid` ou `gas`), cor, textura |
| `layers` | as três camadas raster, em PNG (`terrain`, `territory`, `biome`) |
| `territories` | países, mares e zonas: nome, cor, ficha (governo, população...) |
| `biome_areas` | áreas de bioma |
| `pois` | pontos de interesse: tipo, posição, descrição |

Todas as entidades têm `uuid` estável, para que as features futuras
(personagens, campanhas) possam apontar para um planeta, um país ou uma
cidade. `bodies.owner_id` já existe, nulo, para quando houver login.

### As três camadas

Cada camada guarda um número por pixel:

| Camada | O número é |
| --- | --- |
| **Terreno** | o código de um material (mar, rocha, gás...) |
| **Território** | o `slot` do país, mar ou zona dono do pixel |
| **Bioma** | o `slot` da área de bioma |

Território e bioma são separados porque uma floresta vive *dentro* de um
país. Renomear um país, trocar uma cor ou uma textura é mudar uma linha no
banco, sem repintar nenhum pixel.

As camadas são grandes demais para JSON (até 4096 × 2048 posições), então
viajam e são gravadas como PNG, com o número em `R + G*256`. Como são poucos
valores em áreas chapadas, o PNG comprime muito bem (centenas de KB). Ao ler
de volta, o editor desliga a conversão de cor do navegador, porque um bit
trocado inventaria um país. Mesmo assim, ao abrir, uma faxina (`cleanLayer`)
remove pixels soltos e avisa se houver tinta sem ficha correspondente.

### Fases e estêncil

Cada material tem uma fase, e cada tipo de território só pega na sua:

| Tinta | Pega em |
| --- | --- |
| País | sólido |
| Mar | líquido |
| Zona | gás (para gigantes gasosos) |
| Bioma | sólido |
| Material de terreno | qualquer lugar |

É por isso que dá para passar o laço por cima do oceano à vontade: a tinta
do país **para sozinha na costa**. E fronteira entre dois países nunca tem
buraco nem sobreposição: pintar o país B reescreve o pixel que era do A.

Mexer no terreno (abrir um canal, aterrar o mar, mudar a fase de um
material) tira a tinta que ficou do lado errado, no mesmo passo do desfazer.

## Usando

### Criar um corpo celeste

**Atlas → Novo corpo celeste**, por um destes dois caminhos:

- **A partir de uma imagem.** Envie um mapa com terra de uma cor e mar de
  outra (a costa pode estar riscada em preto). A API mostra uma prévia da
  separação terra/mar e as cores detectadas, que dá para trocar. Ao
  confirmar, a imagem vira a camada de terreno e é descartada: nada vai para
  o repositório. O canto superior esquerdo da imagem precisa ser mar, porque
  é a referência.
- **Em branco.** Escolha um modelo (oceânico, rochoso, gigante gasoso ou lua
  cinzenta) e a resolução, e desenhe os continentes com o pincel e o laço na
  aba **Terreno**.

O botão **+ Lua** ao lado de um planeta cria uma lua já vinculada a ele.

### Tamanho

O tamanho do corpo se dá pelo **diâmetro em km**, em toda a interface:
na criação, na engrenagem, no cartão do atlas, nos anéis e na distância das
luas ("= 3,4 diâmetros do planeta"). O banco guarda o raio (metade do
diâmetro), que é o que entra nas contas de física; a conversão é só na
tela. É com esse tamanho que o editor calcula a **área real** de cada país, mar e bioma em km². O mapa é equirretangular, e a
área de cada linha de pixels encolhe rumo aos polos. A resolução do mapa é
outra coisa: só o nível de detalhe do desenho.

O nome, a descrição, o diâmetro e a órbita se editam no botão de engrenagem ao
lado do nome, no editor. Essas mudanças são gravadas na hora.

### Ferramentas

**Visualizar e editar.** Todo corpo abre em **visualização**, tanto no mapa
quanto no globo. Nesse modo:
- arrastar navega;
- o clique abre a ficha do país, bioma ou ponto, só para leitura;
- `1`, `2` e `3` trocam a visão.

O botão **Editar**, na barra de cima, liga o modo de edição, que é **um só
para o mapa e o globo** (são duas vistas do mesmo corpo). Com ele ligado
aparecem a doca de ferramentas, os campos das fichas, criar e excluir, mover
pontos e os atalhos de pintura. Trocar de vista não muda o modo.

No botão flutuante do canto inferior esquerdo (só editando; atalhos entre
parênteses):

- **Mover** (`M`): o padrão. Só arrasta o mapa.
- **Selecionar** (`V`): o clique abre a ficha do que estiver embaixo.
- **Balde** (`G`): preenche a região contígua inteira num clique. É assim
  que uma ilha vira um país de uma vez. O mapa é um planeta: a borda
  esquerda encosta na direita, e a linha de cima (e a de baixo) passa pelo
  polo, então um oceano cortado pela emenda enche de uma vez.
- **Laço** (`L`): desenhe uma volta e solte. O miolo é pintado.
- **Pincel** (`B`): pinta à mão livre. `[` e `]` mudam o tamanho, e o
  controle também aparece acima do botão.
- **Cortar** (`C`): solta do dono o que for cortado, e aquilo vira área
  livre. Não precisa armar nada. Age nos territórios (países, mares e
  zonas) ou, com um bioma armado, nos biomas. Tem dois modos, acima do
  botão:
  - **Área**: desenhe uma volta, e o miolo é cortado.
  - **Racha**: risque, e abre-se uma fenda com a largura do pincel. Serve
    para partir um território em dois.

  Com **Preservar** ligado e um território armado, só ele é cortado. Também
  funciona no globo em edição.

Escolher na barra lateral o que pintar (um país, bioma ou material, ou criar
um novo) já arma o **laço**.

**Apagar** (`E`, na barra de cima) faz o laço, o pincel e o balde devolverem
a área para "sem dono". No terreno não há apagar, porque todo pixel é de
algum material.

**Sobrepor / Preservar** (`P`, acima do botão de ferramenta, com laço,
pincel ou balde em países, mares, zonas ou biomas) decide o que acontece ao
passar por cima de um vizinho:

- **Sobrepor**: a tinta cobre tudo. Serve para recortar um estado novo
  dentro de um reino no meio de uma campanha.
- **Preservar**: a tinta só pega onde não há dono, ou no que já é do
  próprio território. Assim dá para desenhar países lado a lado com laços
  folgados, porque cada um para na fronteira do outro. A borracha, nesse
  modo, só apaga o território armado, e o balde clicado num vizinho não faz
  nada.

A escolha fica guardada no navegador.

`Ctrl+Z` desfaz (pinturas, exclusões, edições de terreno) e `Ctrl+S` salva.
Os botões do meio e direito do mouse arrastam o mapa com qualquer ferramenta.

### Como o laço decide o que é "dentro"

Não por paridade de cruzamentos: essa regra abre buracos quando o traço se
cruza, e traço à mão livre se cruza o tempo todo. O caminho é rasterizado
como uma cerca e a inundação começa **de fora** da moldura: o que a água de
fora não alcança é o miolo. A cerca é desenhada em 8-vizinhos e a inundação
anda em 4-vizinhos, o que garante que uma diagonal da cerca vede de verdade.
O traço pode sair do mapa (para contornar uma ilha na borda, por exemplo) sem
problema.

### Painel da direita

As abas aparecem conforme o corpo:

- **Países**, **Águas** e **Zonas** só aparecem se houver material daquela
  fase. Águas é tudo que é corpo d'água pintado: oceano, mar, golfo, lago,
  rio...
- **Biomas** só aparece se houver material sólido.
- **Pontos** e **Terreno** sempre aparecem.

O painel tem dois níveis, a lista ou a ficha do item escolhido, e a seta no
topo da ficha volta para a lista. Quando se chega a uma ficha por outra (o
bioma pela ficha do país, o país pela ficha do bioma), a seta volta para a
ficha de onde se veio.

**Países, biomas e águas se ligam pela pintura**, como o ponto e o país dele:
nada é guardado à parte, então repintar uma fronteira já muda as fichas.

- **Ficha do país (ou da água, ou da zona):** em cima, fixo, o nome, com o
  tipo, a área e (no país) a **população** no canto direito, junto do olho;
  o **governo** vem pequeno, sem rótulo, logo abaixo do nome. Depois, a
  **História** do país (numa água ou zona, a Descrição): duas linhas e um
  **ver mais** no fim da segunda. Aberta, o texto inteiro toma o espaço das
  abas, que ficam apagadas; clicar numa aba (ou em **ver menos**) fecha. No
  país, ainda vem a **barra de
  biomas**. A barra mostra quantas áreas e quantos tipos há. Com mais de 7
  tipos, os pequenos (menos de 3%) se juntam num "Outros" listrado, e a
  **Legenda** (botão ao lado) abre num popover com todos os tipos.
  Embaixo, em **abas**: **Biomas** (as áreas, da maior para a menor),
  **Banhado por** e **Pontos**; numa água, **Banha** (ou "Às margens"),
  **Liga-se a** e **Pontos**. Só a aba rola: o cabeçalho e a barra ficam à
  vista. A aba escolhida fica ao ir para outra ficha e voltar. Editando, o
  Excluir fica num rodapé fixo.
- **Menções na História:** editando, `@` abre um menu com o que tem a ver
  com o lugar (pontos e biomas do país, águas que o banham, países
  vizinhos); `@@` procura no mapa todo (países, águas, zonas, pontos e
  biomas de qualquer lugar). Digitar depois do `@` filtra; setas e Enter
  escolhem; Esc fecha. A menção vira um bloco que apaga inteiro, e copiar e
  colar dentro do campo mantém as menções. No texto, fica gravada como
  `@[Nome](t:id)` (t = território, b = bioma, p = ponto): presa ao id, então
  renomear não quebra e a ficha mostra o nome atual; se o lugar for
  excluído, o nome gravado aparece riscado. Na leitura, cada menção é um
  link que abre a ficha (o voltar retorna ao país) e, com o mouse parado
  em cima, mostra uma prévia: tipo, área, governo e população, o país onde
  o bioma fica, o clima do ponto e o começo do texto dele.
- **Menções nas descrições de biomas e pontos:** o mesmo editor, com o `@`
  sugerindo o que é de cada um. No **bioma**: o país (ou países) onde fica,
  os pontos dentro dele, os biomas vizinhos (que encostam), as águas que o
  tocam e os biomas próximos, com a distância. No **ponto**: onde fica
  (país e bioma sob ele), os pontos mais perto (com a distância em km na
  esfera), a água mais próxima e as que banham o país, e os biomas
  próximos. No **país**, o `@` também traz os biomas de fora: primeiro os
  "na divisa" (encostam nos biomas do país), depois os mais perto; numa
  água, os biomas da costa. Lendo, a descrição mostra duas linhas e "ver
  mais", como a História. Tudo é lido da pintura (vizinhos de bioma, água
  mais perto), calculado só quando a ficha pede e guardado até a próxima
  repintura.
- **Mencionado em:** toda ficha (país, água, bioma, ponto) lista quem cita
  aquele lugar no próprio texto, como links com prévia. É uma varredura dos
  textos, nada guardado à parte.
- **Pontos no mapa:** símbolos de atlas pequenos (capital ⊛, cidade ●, vila •,
  porto ⚓, fortaleza ■, templo ▲, ruína ✕, masmorra ◆, marco ◇), que
  aparecem por nível conforme o zoom (em vezes o mapa inteiro): capitais a
  partir de 1,6×, cidades/portos/fortalezas a partir de 3×, o resto a partir
  de 5×. O selecionado aparece sempre, com o pino completo; pondo ou
  arrastando um ponto, aparecem todos. Pontos que se sobrepõem na tela: fica
  o mais importante, com um selinho "+N" (passar o mouse lista os outros;
  clicar aproxima até eles se separarem). O nome tem halo creme e tenta
  quatro lados (direita, esquerda, em cima, embaixo); o da capital é maior,
  em negrito e terracota. Parar o mouse sobre o ponto mostra a mesma prévia
  das menções. O globo segue os mesmos níveis e símbolos, e o Isolado e a
  legenda do menu de pontos usam os mesmos símbolos.
- **População:** no banco continua texto; no app é número inteiro. O campo
  aceita só dígitos e mostra os pontos ("1.234.567"); no canto da ficha sai
  curto ("300.000 hab.", "14,3 mi hab."). Países ordenam por **Mais
  populoso** e **Menos populoso** (na lista e na aba Banha de uma água);
  quem não tem o número vai para o fim nos dois sentidos.
- **Filtros dentro da ficha:** cada aba tem o seu botão **Filtros**, como
  as listas: Biomas (nome ou tipo, tipo ou grupo, origem; Maior, Menor,
  A–Z, Recente), águas (nome, tipo; Maior, A–Z, Tipo), países de uma água
  (nome; A–Z, Maior) e Pontos (nome, tipo; Tipo, A–Z, Recente). Cada
  território guarda os filtros das suas abas, mesmo indo a uma ficha de
  bioma e voltando.
- **Ficha do bioma:** em que país ele fica (ou em quais, com quanto em cada
  um, se foi pintado à mão atravessando fronteira).
- **Ficha da água:** os países banhados (ou "às margens", num lago ou rio)
  e as outras águas com que ela se liga.
- **Aba Biomas:** em "Todos", cada linha mostra o país do bioma; filtrando
  por país, a fatia do país que ele ocupa.

**Filtros das listas.** Cada aba tem um botão **Filtros** no topo da lista
(fica preso no alto ao rolar). Ele abre um popover com a busca por nome, os
filtros de dados daquela aba e a ordem:

| Aba | Filtros | Ordem |
|---|---|---|
| Países, Zonas | situação (pintados / sem pintura), faz fronteira com | Maior, Menor, A–Z, Recente |
| Águas | situação, tipo (oceano, golfo, lago, rio...), banha ou encosta em | Maior, Menor, A–Z, Recente |
| Biomas | país (ou fora de qualquer país), tipo ou grupo de tipos, origem (à mão / automáticos) | Maior, Menor, A–Z, Recente |
| Pontos | tipo (vários de uma vez), país | A–Z, País, Tipo, Recente |
| Terreno | fase (sólido, líquido, gasoso) | Maior, A–Z, Ordem de criação |

- A busca ignora acentos ("ozeria" acha Ozéria); em Biomas ela também acha
  pelo tipo e pelo país, e em Pontos, pelo país do ponto.
- Os filtros ligados viram etiquetas abaixo do botão, cada uma com seu ×, e
  o botão mostra quantos estão ligados. Ao lado, "12 de 92" e a ordem atual.
- Cada aba guarda os seus filtros, mesmo indo e voltando de uma ficha ou
  trocando de aba. A ordem de cada aba fica lembrada no navegador.
- Só aparecem as opções que existem no corpo: o tipo "Fiorde" só entra no
  filtro se houver um fiorde.

**Quais pontos aparecem no mapa** fica nos três pontinhos: **Pontos** liga e
desliga todos, e a seta (ou passar o mouse) abre o submenu com cada tipo,
mais Todos e Nenhum. Com algum tipo escondido, o item mostra "8 de 9".

Na aba **Terreno**, escolher um material arma a ferramenta com ele e abre o
editor de nome, cor, fase e **textura**: liso, ruído, faixas (para gás) ou
crateras, com segunda cor, intensidade e escala. Excluir um material pede
outro para ficar com os pixels dele.

Todo corpo com superfície sólida tem **Gelo** (sólido, branco-azulado, com
textura de ruído) para geleiras e calotas polares: vem nos modelos Oceânico,
Rochoso e Lua cinzenta, nos corpos criados a partir de imagem, e foi
acrescentado aos corpos que já existiam (migração 0005). Gigantes gasosos
não ganham. Um rascunho do navegador feito antes disso recebe o material
novo ao ser restaurado.

No fim da aba, **Limpar manchas** some com ilhotas, lagoinhas e pingos de
material menores que um limite (de 16 a 1024 px): cada mancha vira o
material que mais a cerca. A contagem aparece antes de limpar, e dá para
desfazer. Mapas extraídos de imagem costumam trazer dezenas delas, que na
esfera, com a costa ligada, viram pontinhos escuros.

Na aba **Países**, editando, um aviso aparece quando há **fiapos**: pedaços
de terra sem dono, de até 64 px, colados num país. São a franja da costa que
o laço não pegou ou o pixel esquecido entre dois vizinhos. **Preencher**
entrega cada pixel ao país mais perto, então um fiapo entre dois países se
divide entre eles. Uma ilha solta, sem país encostado, fica como está, porque
pode ser terra de ninguém de propósito. Dá para desfazer.

### Regiões e estradas

**Regiões** ficam por cima dos países sem trocar nenhum, em três níveis
fixos: **continente**, **região** e **sub-região**. Cada nível é uma camada
própria (`continente.png`, `regiao.png`, `subregiao.png`, como a de
território, gravadas só depois de usadas). Dentro do mesmo nível um pedaço de
chão tem um dono só; entre níveis tudo se sobrepõe, então uma região pode
estar em dois continentes.

- **Pintar:** na aba **Regiões**, "+ Novo continente" (ou região,
  sub-região) já arma o balde, e um clique pega o país, mar ou zona inteiro.
  O laço e o pincel recortam à mão, só em terra. Apagar, Cortar, Proteger e
  desfazer funcionam como nos países.
- **Ver:** nas visões Biomas, Política e Mista, os nomes aparecem bem
  discretos (maiúsculas em itálico, com um contorno pontilhado), cada nível
  na sua faixa de zoom: continentes de longe, regiões no meio, sub-regiões de
  perto. **Mostrar regiões**, nos três pontinhos, desliga isso. A visão
  **Regiões** (tecla 4) pinta o nível escolhido em tons pastel, como um
  mapa-múndi, e põe só os nomes desse nível.
- **Ficha:** área, **Está em** (o nível de cima, com %, contando a partir de
  5% da área), as regiões de dentro, os países (com "parcial" quando o país
  não cabe inteiro), as águas e os pontos. Na ficha do país, uma linha mostra
  as regiões dele.

**Estradas** são só ilustrativas: um tracejado vermelho fino, que aparece a
partir de 3x o mapa inteiro, sempre no recorte do país, e sempre enquanto se
desenha ou com uma estrada selecionada.

- **Traçar:** ferramenta **Estrada** (tecla T). Cada clique põe um vértice;
  Enter ou duplo clique termina, Backspace tira o último, Esc cancela. As
  pontas grudam num ponto do mapa a até 10 px.
- **Editar:** clicar perto da linha seleciona; arrastar move um vértice,
  Alt+clique na linha cria outro, Delete apaga a estrada. Com a ferramenta
  **Cortar**, um clique divide a estrada em dois trechos, cada um com nome e
  descrição.
- **Ficha:** comprimento em km (pela esfera), os pontos que ela liga e os
  países que atravessa.

Regiões e estradas entram nas menções (`@`). O globo ainda não as mostra.

### Projeção: equirretangular e Mercator

Todo mapa é **guardado em equirretangular**: cada linha do PNG é uma
latitude, de polo a polo, e o globo, as áreas e as ferramentas contam com
isso. Mas um mapa-mundi desenhado "plano" costuma estar, na prática, em
**Mercator**, e lido como equirretangular a terra encostada no topo e no
fundo vira cunha no polo.

- **Na criação a partir de imagem**, escolha a projeção da imagem. Em
  Mercator, as linhas são levadas para a latitude certa e a imagem passa a
  cobrir só até a latitude que a proporção dela permite (4096×1878 cobre
  ±63,4°; uma 2:1 cobre ±66,5°). O resto vira **calota polar**, de gelo
  (material novo) ou de mar. O mapa sai 2:1.
- **Num corpo existente**, a engrenagem tem **Converter de Mercator...**, com
  dois globos de prévia (antes e depois, vistos do polo ou do equador), a
  escolha do material das calotas e o resultado: **criar uma cópia** (o
  padrão, que não mexe no original) ou **substituir este**. Países, biomas,
  pontos e posições de nome acompanham. Precisa estar tudo salvo antes.
- A conversão marca o corpo (`source_projection = 'mercator'`) e não pode
  ser feita duas vezes, porque espremeria o desenho de novo.
- A conta fica em `packages/shared/src/projection.ts`: só as linhas mudam
  de lugar (a longitude é a mesma nas duas projeções), e a escala no
  equador é igual.

### Prévias do atlas

A prévia de cada corpo tem cara de planeta: o chão com as texturas, os
biomas por cima e as **fronteiras como linha**, sem pintar os países nem
escrever nomes, qualquer que seja a visão em uso no editor. O Salvar manda
a prévia nova; o servidor desenha a mesma coisa quando um corpo nasce ou é
convertido, e `npm run thumbnails` refaz a de todos a partir do que está
gravado (sem mexer em dados nem revisões).

Enquanto você edita, o rascunho do navegador também guarda uma prévia, e o
atlas mostra **a edição em andamento** (com o selo "não salvo") até o
Salvar. O mesmo vale para os vizinhos no globo: uma lua editada e ainda não
salva aparece como está no rascunho no céu do planeta.

### Guias de latitude

No menu ⋮, **Guias de latitude** marca o equador e as latitudes 30°, 60° e
75°, e escurece as faixas polares. O mapa é equirretangular: cada linha vira
um círculo de latitude, e perto dos polos o desenho é espremido na
horizontal por 1/cos(lat) quando vai para a esfera (2× a 60°, 3,9× a 75°).
Cada linha mostra esse fator. É ali que terra desenhada "plana" vira cunha
no globo.

### O mapa dá a volta

Como no planeta, a borda direita do mapa encosta na esquerda: o mapa se
repete de lado, como um carrossel, e dá para arrastar sem fim na horizontal.
Assim qualquer longitude pode ficar no centro, como no mapa-múndi
centrado no Pacífico. Um país partido pela emenda (Brazera, por exemplo)
aparece inteiro: a emenda não é fronteira, então não ganha traço, nem na
seleção nem no país levantado pelo hover. O pincel e o laço que passam da
emenda pintam dos dois lados. Selecionar um país enquadra a cópia mais
perto dele, medindo-o pela menor faixa que o cobre dando a volta. Na
vertical nada muda: em cima e embaixo ficam os polos.

### Visões

`1` Biomas (a visão padrão, no mapa e no globo), `2` Política, `3` Mista (o
bioma em hachura sobre a cor do país).
Na ficha de um território, o botão de olho abre o **recorte**, em dois
jeitos (a escolha fica lembrada): **Isolado**, só o território, solto sobre
o xadrez, como sai no PNG; e **Mapeado**, o território grande, com as
cores da visão escolhida, num pedaço do mapa que enche a tela. Em volta, os países vizinhos aparecem em cinza (só as
fronteiras, sem a cor deles); na visão Biomas ou Mista, os biomas vizinhos
viram tons de cinza (o tom sai do brilho da cor, sem dizer o tipo). As
águas que banham o território ficam com a cor delas; as outras, apagadas.
No rodapé, a mesma barra de biomas da ficha, com a legenda. A exportação em
PNG e SVG leva só o território, sem o entorno. Um território que passa pela emenda lateral do mapa
(metade colada na borda esquerda, metade na direita) aparece junto no
recorte, como no globo: o mapa é "girado" para começar no maior vão vazio
entre os pedaços. Isso só acontece quando o desenho fica bem mais estreito
(até 3/4 da largura). Um território espalhado pelo mundo todo continua com
a cara do mapa.

### Globo e sistema

O botão de globo mostra o corpo como esfera, e em volta dele o **sistema**:
num planeta, as luas dele; numa lua, o planeta-mãe e as luas irmãs. As luas
orbitam no plano do equador do planeta. Na metade da órbita voltada para a
câmera, a lua passa **na frente** do planeta (e encobre os pontos dele); na
outra metade, por trás. O planeta-mãe visto de uma lua fica sempre ao fundo,
para não tampar a lua em foco. Com **Editar** ligado, as luas **param** (e
ficam atrás): ninguém passa na frente de onde se pinta, e o globo só é
redesenhado quando algo muda (giro, zoom, pincel, tinta), sem gastar
processamento parado. Clicar num vizinho abre o globo dele, e assim
dá para passear pelo sistema. O botão **Sistema** esconde os vizinhos, e
**Fronteiras** liga e desliga as fronteiras e a costa na esfera (ligadas por
padrão, como no mapa plano).

A pele da esfera sai do desenho vetorial do mapa, ampliado até ~16 Mpx.
Costa e fronteiras não são pintadas nela: os contornos vetoriais são levados
para a esfera e riscados direto na tela a cada quadro, com espessura fixa.
Por isso continuam finos e lisos em qualquer zoom.

**A esfera é desenhada pela placa de vídeo** (WebGL2). Ela gira a 60 quadros
por segundo e em resolução cheia, com mipmaps, então a pele não cintila
quando o mapa inteiro cabe em poucos pixels. O giro anda no próprio laço de
desenho, sem passar pelo React. Os contornos têm níveis de detalhe pelo zoom
(de longe, um ponto a cada 2, 4, 8... pixels do mapa), e os pedaços que estão
inteiros atrás do globo são pulados sem conta. Sem WebGL2, ou se a placa
cair, volta a conta na CPU de antes, sem nuvens.

**Nuvens**: todo corpo com água (mais de ~0,5% de líquido) ganha nuvens no
globo. Elas vêm **ligadas ao ver** e **desligadas ao editar**, porque
escondem o que se pinta; o botão **Nuvens** troca, e trocar de modo volta ao
padrão do modo. São inventadas, mas seguem regras:

- **onde:** mais nuvem onde há água por perto (a água do mapa, borrada por
  centenas de km), mas a terra também tem a dela;
- **por latitude:** convergência do equador cheia, desertos dos ~25° limpos,
  tempestades dos ~55°, ar polar seco;
- **como andam:** com os ventos de cada faixa (alísios para oeste, ventos de
  oeste nas latitudes médias, polares de leste) e ao contrário num corpo
  retrógrado. Duas camadas de ruído se revezam, então elas mudam de forma
  sem nunca esticar demais;
- **detalhes:** fazem sombra no chão, ficam mais densas perto da borda do
  disco, e de perto ganham um detalhe miúdo calculado na hora;
- **no céu também:** os vizinhos (as luas vistas do planeta, o planeta e as
  luas irmãs vistos de uma lua) são desenhados pela placa com as nuvens
  **deles**, tiradas da água de cada um (do rascunho, se houver). O botão
  Nuvens aparece se o corpo em foco ou algum vizinho à vista tiver água.

O ruído das nuvens é gerado uma vez, na própria placa, uma faixa por quadro,
e elas entram suavemente quando ficam prontas. Nada disso é salvo: as nuvens
são só da visualização.

#### Editar no globo

Com **Editar** ligado (o mesmo botão do mapa, na barra de cima), dá para
pintar direto na esfera. O painel lateral fica sempre ao lado do globo, e a
doca de ferramentas aparece por cima dele. Valem os mesmos atalhos do mapa,
além de mais dois gestos: o **botão direito** ou **Espaço + arrastar** giram
o globo, e a roda do mouse aproxima.

- **Pincel** (`B`): um disco na esfera, do mesmo tamanho de chão que o pincel
  cobre no equador do mapa plano. O contorno dele aparece projetado na
  esfera, e perto da borda vira elipse. O traço segue o grande círculo, o
  caminho que a mão fez na esfera. Perto do polo, uma pincelada reta no globo
  vira no plano uma faixa larga e curva.
- **Laço** (`L`): a volta é desenhada na tela, e pinta exatamente o chão que
  aparece dentro dela, só na face visível. Visto de cima do polo, um laço
  redondo em volta dele vira a calota polar inteira: no plano, uma faixa de
  ponta a ponta no topo do mapa.
- **Balde** (`G`): um clique sem arrastar enche a região debaixo do mouse,
  dando a volta no antimeridiano e pelos polos, como no plano.
- **Apagar** (`E`), **Sobrepor / Preservar** (`P`), o estêncil por fase e o
  `Ctrl+Z` funcionam igual ao plano. O globo pinta nos mesmos arrays do
  editor, com o mesmo diário de desfazer, então rascunho, medidas e Salvar
  não mudam.

Enquanto se edita, a pele da esfera é o raster do mapa, recomposto só no
pedaço que a tinta tocou, para a pincelada aparecer na hora. Costa e
fronteiras somem durante o traço e voltam assim que os contornos são
retraçados. Ao sair do modo de edição, a pele vetorial volta.

O sistema tem **uma disposição só**, medida em raios do planeta. Trocar de
foco só muda o centro da câmera e o zoom. Por isso, se a lua aparece com um
quinto do tamanho do planeta na vista do planeta, na vista da lua o planeta
aparece cinco vezes maior que ela, e na mesma proporção de distância: grande
e no fundo do céu. A roda do mouse afasta a câmera para ver o sistema
inteiro. Vista de uma lua, a órbita anda mais devagar.

A escala real não cabe na tela (a Lua vista da Terra ficaria a 60 raios de
distância). Por isso os tamanhos aparentes são comprimidos: um corpo maior
continua maior, e um satélite minúsculo ainda aparece como um ponto. Por
padrão, o sistema é **compacto**: todo mundo pertinho, em fila, na ordem do
atlas (da lua mais perto para a mais longe).

Quando alguma lua tem **distância** escolhida (ver *Rotação e órbita*),
aparece o botão **Distâncias reais**. Ele abre, por cima do globo, um
esquema plano do sistema visto de cima e **em escala**: o planeta no meio, a
órbita de cada lua como um círculo, cada corpo do seu tamanho (ou um ponto,
se for pequeno demais), com a distância e o mês ao lado, o limite de Roche
tracejado e uma régua em km. Clicar num corpo vai até ele. As luas sem
distância são listadas embaixo. No globo, cada lua com distância anda no
seu mês.

**Nomes dos países no globo:** no enquadramento normal o globo fica sem
nomes. Aproximando (o raio do globo passa de 0,45 do lado menor da tela),
eles surgem aos poucos, com a mesma diagramação do mapa plano: o tamanho da
letra sai do tamanho do país **na tela agora** (a área encolhe com a
latitude e perto da borda do disco), país pequeno demais fica sem nome,
nenhum nome pisa em outro nem num ponto, e perto da borda o nome some. O
país selecionado sempre tem nome. O botão **Nomes** do mapa vale também no
globo.

**Regra dos vizinhos:** quem não está em foco aparece sempre na **visão de
biomas** (o chão com as texturas e os biomas por cima, sem países), qualquer
que seja a visão escolhida no editor. A política é só do corpo em foco. A
textura de cada vizinho é montada das camadas do servidor, com a mesma
receita do editor, e fica em cache por revisão.

### Inclinação do eixo

Na engrenagem do corpo, **Inclinação do eixo** vai de 0° a 180° (há atalhos
para Terra, Saturno e Urano). No globo, a esfera tomba, o giro passa a ser
em volta do eixo inclinado, os anéis tombam junto com o equador, e as órbitas
das luas seguem a inclinação do planeta. O arrasto é lido no referencial do
corpo, para a superfície continuar seguindo o mouse.

### Sentido da rotação

Logo abaixo, **Rotação** escolhe entre **Normal** (anti-horária vista do polo
norte, como a Terra: a superfície anda da esquerda para a direita) e
**Retrógrada** (ao contrário, como Vênus). A prévia mostra o sentido com uma
seta em volta do polo, e o giro automático do globo segue a escolha.

### Rotação e órbita

Ainda na engrenagem, a seção **Rotação** (num planeta) ou **Rotação e órbita**
(numa lua) controla o tempo:

- **Duração do dia**, em horas (de 0,5 h a 100.000 h), com atalhos para Terra,
  Marte, Júpiter e Vênus. Planeta sem escolha tem 24 h.
- Numa lua, **Travada pela maré** (o padrão: mostra sempre a mesma face ao
  planeta, como a Lua, e o dia e a noite duram o mês) ou **Gira livre**, com
  o dia que se escolher.
- Numa lua, a **distância** do centro do planeta, em km, digitada ou num
  controle deslizante logarítmico. Vazia, o globo escolhe. Os atalhos põem a
  lua **beirando Roche**, num **mês de 24 h** ou **longe da maré** (a
  distância a partir da qual ela ainda giraria livre hoje).

Com a distância, a seção faz as contas ao vivo (`packages/shared/src/orbits.ts`):

| Linha | Conta |
|---|---|
| Mês | 3ª lei de Kepler |
| Dia | travada: o mês; livre: avisa se a maré já a teria travado |
| Roche | limite de lua rígida (1,26) e fluida (2,44): dentro, ela vira anel |
| Travamento | Gladman et al. (1996), rigidez de rocha, sistema de 4,5 bilhões de anos; cresce com a distância à sexta potência |
| Maré | massa / distância³, em vezes a da Lua na Terra |
| No céu | diâmetro aparente de um visto do outro, em graus e em Luas cheias |

O app não guarda massa: ela sai do tamanho do corpo, com uma densidade suposta pelo
tamanho (gigante gasoso 1,3 g/cm³; rochoso grande 5; lua 3,3). As contas são
de ordem de grandeza. Uma lua perto do planeta quase sempre está travada: o
que lhe dá dia e noite é o mês curto, não o giro próprio.

No globo, **uma hora do mundo dura ~0,65 s**: um dia de 24 h dá uma volta a
cada ~16 s, e cada corpo gira na proporção do seu dia (entre 0,1x e 8x, para
não parar nem virar borrão). Cada lua com distância anda no seu mês, na
mesma escala (entre 6 s e 4 min por volta). A lua travada gira junto com a
órbita: vista do planeta, mostra sempre a mesma face; vista dela, o planeta
fica parado no mesmo ponto do céu.

No atlas, as luas de cada planeta vêm **da mais perto para a mais longe**; as
sem distância vêm depois, pelo nome. O cartão da lua mostra a distância.

### Anéis

Na engrenagem do corpo, ligue **Anéis** e ajuste onde começam e terminam (o
diâmetro do anel em múltiplos do diâmetro do corpo, com o valor em km), a opacidade e as duas cores. **Sortear faixas** troca o
desenho das faixas e falhas sem mudar as cores. O gigante gasoso já nasce
com anéis. No globo, a metade de trás do anel passa atrás do planeta, e o
anel inclina junto quando você arrasta para cima ou para baixo.

### Nomes no mapa

- **Onde:** o nome de um país vai para o ponto mais "fundo" dele, o centro
  do maior círculo que cabe dentro, e não para o centro de massa. O centro de
  massa cai no mar em países em C e na emenda em países que cruzam o mapa.
- **Tamanho:** a letra cresce devagar com o país. Dobrar o tamanho na tela
  soma uns 3px, de 10 a 18px. Um império fica só um pouco maior que um país
  médio.
- **Encaixe:**
  - um nome longo quebra em duas linhas, ou encolhe, para caber na largura
    do país;
  - em país grande com folga, as letras se espaçam, como num atlas.
- **Colisões:**
  - nenhum nome pisa em outro;
  - o maior tem a vez, e o menor desvia para cima ou para baixo, ou some
    até o zoom abrir espaço;
  - nenhum nome sai pela borda do mapa.
- **Pontos:** o nome de um ponto vai à direita do alfinete; ocupado, à
  esquerda; sem lugar, só o alfinete fica. A capital tem a vez antes da
  ruína.
- **Hover:** passar o mouse por um país o levanta de leve, com sombra, e o
  cursor vira a mãozinha de clique (o país já selecionado não levanta). A
  seleção contorna o país por dentro,
  numa versão escura da cor dele.
- **Mares:** um mar se escolhe pelo **nome** (o texto em itálico): passar o
  mouse nele o acende e mostra a mãozinha, e clicar o seleciona. Clicar na
  água fora do nome não abre o oceano inteiro, só desmarca. Com os nomes
  escondidos, vale a água. Mar também não tem traço de fronteira (a costa
  e os países vizinhos já desenham o contorno); a borda dele só aparece
  selecionado.
- **Cor dos mares:** todo mar tem a cor da água do mapa, sem escolha
  (nada de oceano vermelho, nem mar manchado de azuis diferentes). O que
  separa um mar do outro é o nome. Mares gravados com outra cor já aparecem
  na cor da água e são gravados assim no próximo salvar; mudar a cor do
  material da água muda todos os mares junto.
- **Zoom no selecionado:** selecionar um país ou bioma (no mapa ou na
  lista) leva a vista até ele, animado: centralizado e com o zoom do
  tamanho dele (o país ocupa uns 60% da tela). Clicar no mar só desmarca;
  clicar ou rolar o mapa no meio do caminho interrompe a animação.

### Hidrografia automática (experimental)

Com **Detectar hidrografia ao salvar** ligado (aba Águas, editando; fica
lembrado neste navegador), o editor descobre pela forma o que é cada água.
A detecção varre o mapa inteiro (~0,5 s), então não roda a cada pincelada:
roda **ao salvar**, antes de gravar, ou quando se pede (**detectar agora**,
ao lado do interruptor). Entrar em edição não muda nada.

- **Água isolada vira hidrografia sozinha:** toda água cercada de terra que
  ainda não tem mar (fora o oceano mundial) é catalogada num passo só
  (Ctrl+Z desfaz). O lago que cresceu leva a água nova, e lagos automáticos
  que se juntaram viram um só.
- **Rios que deságuam no mar também.** Um canal fino e comprido saindo do
  oceano (até ~7 px de largura, 25 px de curso e 12 vezes mais comprido que
  largo, com uma boca só) vira **Rio** sozinho, e leva a água nova quando
  cresce. Reentrâncias da costa e passagens entre ilhas (água dos dois
  lados) ficam de fora.
- **Cada mar ganha um tipo:** oceano, mar aberto, mar interior, mar
  fechado, golfo, baía, enseada, estreito, fiorde, laguna, lago, lagoa ou
  rio. A conta usa a área (relativa ao tamanho do planeta), as **bocas**
  (por onde o mar encosta em outra água), a largura média e o alongamento;
  a ficha mostra o porquê (ex.: "16 mil km² · 1 boca de 232 km").
- **Nome inventado:** tipo + um nome de fantasia ("Baía de Tairror"). Se o
  tipo muda (abrir um canal até o mar faz o lago virar laguna), só o
  prefixo troca. Recortar o oceano com **Nova água** também dá tipo e nome.
- **A mão manda:** escolher o tipo na ficha congela o tipo (**redetectar**
  volta ao automático); editar o nome congela o nome (**nome automático**
  inventa outro). Os mares que já existiam ganham tipo, mas mantêm o nome.

**De longe, os miúdos somem:** abaixo de 60% de zoom, rios, lagoas e
enseadas não são desenhados nem nomeados (a água deles continua no chão);
assim o mapa inteiro não paga um contorno por fiapo. Chegando perto, ou
selecionando o próprio corpo d'água ou o país em volta, eles aparecem.

Recortar o oceano mundial em oceanos e mares continua com quem desenha;
delta, estuário, pântano e afins não são formas de água pintada e ficam
de fora.

### Relevo, clima e biomas sugeridos

O botão **Relevo** (barra de cima, editando; atalho `R`) troca o painel da
direita pelo painel de relevo. Nele você **marca o que é cada região**, com
o laço, o pincel ou o balde de sempre, e o editor gera a altitude sozinho.
Classes de terra só pintam terra e classes de mar só pintam água. O que
não for marcado fica **automático**: a terra sobe devagar da costa para o
interior, e o mar desce em plataforma, talude e planície abissal.

| Terra | Altitude e forma |
| --- | --- |
| Terras baixas | 0–100 m, côncava, mal drenada (vira pântano/várzea) |
| Planície | 0–200 m, plana |
| Colinas | ondulado suave, 50–150 m de desnível |
| Morros e serras baixas | picos de 300 a 1.000 m |
| Planalto / chapada | 400–1.200 m, topo plano com escarpa |
| Altiplano | 2.500–4.500 m, plano |
| Montanhas | picos de 1.500 a 3.500 m |
| Cordilheira | picos de 3.500 m até o teto do painel, mais altos no eixo |
| Vulcão | cone com cratera |
| Vale / cânion | traço que rebaixa o terreno |

| Mar | Profundidade |
| --- | --- |
| Plataforma continental | −20 a −200 m |
| Planície abissal | −4.000 a −5.500 m |
| Dorsal oceânica | crista até ~−1.500 m, com fenda no eixo |
| Fossa | −7.000 a −11.000 m |
| Montes submarinos | cones que sobem até ~−300 m e nunca furam a superfície |

**Gerar altitude** roda num worker, fora da tela, e leva ~4 s no
Valenzia (4096×2048). **Sortear outro** troca a semente: com a mesma
semente e as mesmas marcas, o mapa sai sempre igual. O gerador alterna
trechos calmos (com passos e gargantas) e trechos de picos, dá a cada
cordilheira alguns cumes bem mais altos, e cava vales com erosão
(opcional). As regras duras são: terra ≥ +1 m, mar ≤ −1 m, e paredão na
costa só em montanha e cordilheira. Os controles deslizantes ajustam o pico das
cordilheiras, o quanto o relevo é acidentado, a altura dos continentes, a
temperatura e a chuva do planeta.
Repintar o terreno ou as marcas depois avisa que é preciso **gerar de novo**.

**Clima.** A conta roda em ¼ da resolução:

- **Temperatura:** depende da latitude e da inclinação do eixo, e cai
  6,5 °C por km de altitude.
- **Vento:** segue as faixas de latitude (alísios, ventos de oeste,
  polares), invertidas se a rotação for retrógrada.
- **Chuva:** a umidade que o vento carrega do mar chove na subida da serra
  (barlavento) e falta atrás dela (sotavento, a sombra de chuva). A ZCIT,
  as altas subtropicais e as frentes de latitude média também pesam.
- **Drenagem:** um priority-flood acha os rios grandes e as bacias sem
  saída.

As vistas **Marcas, Altitude** (com curvas de nível a cada 500 m),
**Temperatura, Chuva, Vento e Biomas** mostram cada camada. Passar o mouse
dá a leitura do ponto, por exemplo "Cordilheira · 3.045 m · 7 °C ·
870 mm/ano · barlavento · Campo de altitude".

**Biomas sugeridos.** A lista de biomas agora tem grupos: tropical,
temperado, frio, montanha, úmido, árido e especial. A sugestão escolhe o
bioma de cada pixel nesta ordem:

1. gelo;
2. andares de altitude: linha das árvores pela latitude, nival, páramo,
   campo de altitude, tundra alpina, floresta nebular a barlavento;
3. vulcão;
4. costa: mangue, restinga;
5. alagados: pântano, várzea, turfeira;
6. rios no seco: mata ciliar, oásis, salar;
7. matriz de Whittaker (temperatura × chuva).

Depois um filtro tira o confete. **Aplicar biomas** pinta cada mancha como
um bioma **automático** (selo "auto", nome inventado tipo "Savana de
Tairror"), mas só onde não há bioma ou onde o bioma era automático. A
mancha é **cortada na fronteira**: cada área automática fica num país só, e
a contagem da prévia já conta assim. Pedacinhos que o corte deixa pequenos
demais entram na área vizinha do mesmo país. **O que
foi pintado à mão nunca é tocado.** Reaplicar troca os automáticos de
antes, e tudo vai num passo só do Ctrl+Z. Editar um bioma automático o
torna manual.

**Fora do modo Relevo:**

- **Sombrear relevo** (menu "Mais opções") dá sombra às encostas nas vistas normais.
- Passar o mouse, **no mapa e no globo**, em qualquer vista e mesmo sem
  editar, mostra o dono, o bioma, a altitude e o clima do lugar:
  "Calaveria · Estepe de Brutestona · 1.097 m · 14 °C · 220 mm/ano". O
  clima não é guardado: ele é calculado ao abrir o corpo (uns 2 a 3 s, sem
  travar a tela). Até ficar pronto, só aparece a altitude.
- A ficha de um **ponto** ganha uma linha de clima, por exemplo "Planalto a
  1.100 m, a sotavento: frio e seco (12 °C, 600 mm/ano)". É o caso da
  cidade no planalto atrás da serra.

Ao salvar, a altitude e as marcas vão para o banco como camadas extras
(`relief` e `elevation`, opcionais; mapas antigos continuam abrindo), junto
com os ajustes do painel. **O clima não é gravado**: ele é refeito a partir
da altitude quando você precisa dele.

### Pontos

O país de um ponto **não é um campo**: ele é lido da pintura na coordenada
do ponto. Repintar uma fronteira já troca o dono da cidade. A capital é o
ponto do tipo Capital que estiver dentro do país, e um país pode ter várias.

## Salvar

Enquanto você trabalha, tudo vive em memória no navegador. Há dois lugares de
gravação:

| Onde | Quando | O que vai |
| --- | --- | --- |
| **Rascunho** (IndexedDB do navegador, um por mapa) | sozinho, 4 s depois de cada alteração | fichas, as três camadas e, se houver, marcas de relevo e altitude |
| **Banco** (Postgres, via API) | **Salvar** (menu ou `Ctrl+S`) | tudo numa transação só, mais a miniatura do atlas |

Cada Salvar envia a `revision` que o editor leu. Se alguém salvou o mesmo
mapa em outro lugar nesse meio-tempo, a API recusa com 409, e o editor
oferece **sobrescrever** ou **descartar e recarregar**. O rascunho guarda a
revisão de origem: se estiver atrasado em relação ao banco, o editor
pergunta antes de restaurá-lo, em vez de atropelar a versão salva.

**Exportar** baixa `world.json` e as três camadas em PNG. **Importar** lê um
`world.json` e troca as fichas, mas não as camadas.

## Estrutura

```
apps/api/src/
  app.ts                  Fastify: multipart, erros, rotas
  bodies/routes.ts        as rotas /api/bodies e /api/terrain/preview
  bodies/repo.ts          leitura, criacao, Salvar transacional, regras de lua
  db/schema.ts            o schema do Drizzle (migracoes em apps/api/drizzle/)
  terrain/extract.ts      imagem -> terra e mar (o antigo prepare:map)
  terrain/codec.ts        camadas <-> PNG (R + G*256)
  terrain/thumbnail.ts    miniatura de um corpo recem-criado
  scripts/                migrate e import-legacy

apps/web/src/
  AppShell.tsx, nav.tsx   menu lateral dos setores (adicione os novos em nav.tsx)
  pages/                  inicio, atlas, novo corpo, editor de mapa
  hooks/useBody.ts        carrega um corpo e as camadas da API
  lib/layers.ts           motor de pintura: estencil por fase, pincel, balde, laco, desfazer
  lib/rings.ts            aneis: faixas sorteadas e as duas metades
  lib/trace.ts            camadas -> contornos vetoriais
  lib/vectorPaint.ts      desenho vetorial (canvas e SVG)
  lib/globe.ts            projecao na esfera
  lib/store.ts            codec PNG no navegador, rascunho, miniatura
  lib/api.ts              cliente da API
  components/             MapView, Sidebar, Toolbar, ToolDock, dialogos...

packages/shared/src/
  domain.ts               tipos do mundo e constantes de fase
  schemas.ts              validacao zod (so a API importa: @valenzia/shared/schemas)
  templates.ts            os modelos de planeta em branco
  area.ts                 area real por pixel, formatacao de km2
  texture.ts              texturas procedurais (ruido, faixas, crateras), usadas no editor e nas miniaturas
```

### Por que a pintura não trava

Repintar milhões de pixels a cada movimento do mouse seria inviável. Cada
traço devolve o retângulo que realmente mudou, e só esse pedaço da textura é
recalculado. Quando a mão para, as camadas viram contornos (`trace.ts`) e o
mapa passa a ser desenhado em vetor, com fronteira e costa afiadas em
qualquer zoom, sobre o chão já pintado com as texturas. Durante o traço,
vale a textura raster, que acompanha a mão em tempo real.
