# Registro de incidentes

Erros reais que agentes cometeram neste repositório e a mudança de harness que impede a repetição.
Cada entrada diz o que aconteceu, por que aconteceu, o que mudou e em que commit essa mudança está.

---

## 1. `tsc` acusou erro em `@prisma/client` depois do `npm ci`

**O que aconteceu.** Depois de instalar as dependências da API com `npm ci`, `npx tsc --noEmit`
falhou com erro de tipo no Prisma Client ("Prisma Client did not initialize yet"). O agente perdeu
uma rodada inteira procurando o que tinha quebrado no código — não havia nada quebrado.

**Por que aconteceu.** O Prisma gera o Client num script de instalação, e o npm moderno não roda
install scripts de dependências por padrão. O passo a passo antigo do README também não mandava gerar
o Client: quem seguia a documentação ao pé da letra ficava com erro de tipo no primeiro comando.

**O que mudou.** O comando de subida instala as dependências e roda `npx prisma generate`
explicitamente, e só termina quando a API responde em `/api/health`. Não existe mais um caminho de
subida em que o Client não esteja gerado.

**Commit:** `58386bc` (scripts de subida e derrubada).

---

## 2. O kit de gates se recusou a rodar com o repositório sujo

**O que aconteceu.** `bash kit-gates/verificar.sh . "..."` abortou pedindo `git status` limpo. Havia
um arquivo não rastreado na raiz, `desafio` — uma cópia avulsa do enunciado que o agente tinha
deixado ali. Sem isso, o kit recusa rodar: ele precisa poder plantar violações e desfazê-las com
segurança.

**Por que aconteceu.** O `.gitignore` original cobria só `node_modules`, `.env` e `dist`. Qualquer
artefato local — `.env` do Vite, logs, PIDs, portas alocadas, a pasta de anexos — aparecia como
sujeira e derrubava tanto o kit quanto a própria conferência do agente.

**O que mudou.** O `.gitignore` cobre o estado local de cada cópia (`.dev/`, `.env.local`, `*.log`,
`*.pid`) e os arquivos avulsos de desenvolvimento. A regra prática é: o que o comando de subida
gera, o Git ignora.

**Commit:** `b76a15e` (base do ambiente por cópia).

---

## 3. O hook de pre-commit bloqueava todo commit durante a refatoração

**O que aconteceu.** Com o hook ativo e o código legado ainda violando G4, G5 e G10, todo commit era
reprovado — inclusive commits que só mexiam no próprio harness. O agente tinha duas saídas ruins:
commitar com `--no-verify` sem registrar por quê, ou não commitar.

**Por que aconteceu.** O hook rodava a verificação inteira, no repositório inteiro, a cada commit. Num
repositório legado, isso transforma o hook num bloqueio geral no primeiro dia.

**O que mudou.** O comando de gates ganhou o modo `--rapido` (só tipos e lint, na ordem de dez
segundos), que é o que o hook roda; a verificação completa continua sendo `npm run gates`. E o
`AGENTS.md` registra, na seção "Antes de abrir um PR", que `--no-verify` é saída consciente para
commit de harness durante uma migração — nunca um acidente silencioso, e o motivo vai na descrição do
PR. Os commits deste harness que passaram por cima do hook o fizeram de propósito e estão
identificados na descrição do merge request.

**Commit:** `5c6c928` (comando de gates, regras próprias e hook).

---

## 4. `git worktree add ../copia-b <branch>` é recusado

**O que aconteceu.** Ao criar a segunda cópia, o agente rodou `git worktree add ../copia-b
harness/ambiente` e o Git recusou: "harness/ambiente is already used by worktree at ...". Ele perdeu
tempo até achar o contorno (`--detach` no mesmo commit), que não é o que o avaliador espera.

**Por que aconteceu.** Uma branch só pode estar checada numa worktree por vez. O comando certo não
cita branch: o Git cria uma branch nova a partir do `HEAD` atual.

**O que mudou.** O `README.md` e o `AGENTS.md` trazem o comando exato da segunda cópia
(`git worktree add ../copia-b`), que é o mesmo caminho que a subida por cópia espera. O antigo
"passo a passo em três terminais" saiu da documentação.

**Commit:** `3c932e8` (o `AGENTS.md` e o `CLAUDE.md`); o `README.md` saiu em `a070e15`.

---

## 5. `declare global { namespace Express }` barrado pelo lint no merge

**O que aconteceu.** Para tipar `req.user` sem `any`, um dos agentes aumentou o tipo global do Express
com `declare global { namespace Express { interface Request { user: CurrentUser } } }` — o padrão que
mais se vê por aí. Os testes passavam, o `tsc` passava, e o gate G2 barrou o merge na hora: a regra
`@typescript-eslint/no-namespace` acusa namespace em `declare global`.

**Por que aconteceu.** O código legado não tinha lint nenhum, então o agente escreveu no padrão que
conhecia sem ter como saber que aquele harness o rejeita. Foi exatamente para isso que o gate existe.

**O que mudou.** O tipo do Express passou a ser aumentado no próprio módulo
(`declare module 'express-serve-static-core'`), que é equivalente em runtime e passa no lint — sem
comentário de supressão e sem desligar a regra. O gate pegou o problema antes do commit, que é o
comportamento desejado.

**Commit:** `8ed47ad` (zerar as violações restantes depois do merge).

---

## 6. Identidade de processo tirada do relógio não identificava processo

**O que aconteceu.** A primeira versão da subida provava que um pidfile era desta cópia comparando o
PID com a data/hora de início do processo (`ps -o lstart=`). A ideia era que, se o PID fosse
reciclado, o início mudaria e o pidfile deixaria de casar. Um revisor mostrou que não: o `lstart` tem
resolução de **um segundo** (e o `starttime` de `/proc`, resolução de um tick), então dois processos
diferentes nascidos no mesmo segundo recebem a mesma marca. Com a marca coincidindo, um pidfile
obsoleto apontava para processo alheio e o `down` o matava.

**Por que aconteceu.** Relógio é a fonte de identidade mais óbvia e a pior: a resolução é do sistema,
não do problema, e nenhum teste do harness forçava a colisão — os casos usavam uma identidade
deliberadamente diferente da real, que é o cenário fácil.

**O que mudou.** A identidade passou a vir da própria construção: cada serviço agora é lançado com o
marcador da cópia na linha de comando (`BALCAO_COPIA=<slug>`, visível no `ps -o command=`), e o
pidfile só é considerado desta cópia se o processo vivo carregar esse marcador — o `lstart` virou
conferência secundária. O slug é único por cópia e não depende de relógio, então o caso de dois
processos no mesmo segundo deixou de existir. O `scripts/testes-pidfile.sh` ganhou o caso (d), que
grava a identidade de início **verdadeira** de um processo alheio para provar que é o marcador, e não
o relógio, que decide.

**Segundo tropeço, no mesmo dia.** A primeira versão do marcador usava
`sh -c "BALCAO_COPIA=<slug> npm run start"`. O `dash` mantém o marcador no argv, mas o `bash` faz
`exec` do último comando e o argv passa a ser o do `npm` — o marcador sumia, e a proteção dependia de
qual shell é o `/bin/sh` do sistema. O `scripts/servico.sh` resolve: ele sobe o comando como filho e
espera, sem `exec`, então o argv do processo é sempre
`servico.sh BALCAO_COPIA=<slug> npm run start`. O caso (b) do teste pegou exatamente isso.

**Commit:** `704b68d` (identidade por marcador da cópia).

## 7. Proteção aplicada num caminho e esquecida no vizinho

**O que aconteceu.** O marcador da cópia entrou no `down.sh` (que derruba) e no `start_bg` (que decide
"já está no ar"), mas não na decisão de **portas** do `up.sh`, que continuava chamando
`pidfile_pertence_a_copia` sem o marcador. Com um servidor alheio na porta e um pidfile gravando a
identidade de início verdadeira dele, o `up` concluía "portas reaproveitadas", não subia a API (que
morria em `EADDRINUSE`) e ainda assim saía com sucesso — o `/api/health` era respondido pelo servidor
alheio.

**Por que aconteceu.** A correção foi feita onde o sintoma apareceu (matar processo errado), não onde a
mesma pergunta era feita de novo ("este pidfile é meu?"). Três lugares faziam a pergunta, dois foram
atualizados — e o teste cobria exatamente os dois atualizados.

**O que mudou.** A pergunta virou função (`portas_reaproveitaveis`, em `scripts/lib.sh`), chamada com o
marcador: um lugar só responde se a porta é desta cópia, e quem perguntar depois passa por ele. O `up`
também confere o pidfile da API logo após subir, para não anunciar sucesso com a API morta. O
`scripts/testes-pidfile.sh` ganhou o caso (e), que planta um servidor alheio na porta e prova que o `up`
aloca portas novas — e o caso pegou dois defeitos do próprio teste no caminho: o `$!` de uma função em
segundo plano é o do subshell (o node ficava órfão segurando a porta) e a porta não é liberada na hora.

**Lição.** Quando a mesma pergunta aparece em mais de um caminho, ela vira função antes da correção —
senão o próximo caminho repete o defeito e o teste que cobre o caminho antigo não avisa.

**Commit:** `bb3560a` (decisão de portas do `up` com o marcador).

## 8. Marcar o nome do container não bastava: o acesso vinha por caminho composto

**O que aconteceu.** A G5 passou a marcar o nome ligado a um literal que contém o alvo (`const e =
[process]`) e a reconhecer `e[0].env`. Com o alvo **aninhado** — `const w = { nested: [process] }` — o
nome estava marcado, mas a leitura chegava por `w.nested[0].env`: vinha por propriedade antes do elemento,
e a checagem só olhava um identificador solto. Passava.

**Por que aconteceu.** A checagem perguntava "o nó é exatamente esta variável?" em vez de "de onde parte
esta leitura?". Cada forma nova pedia mais uma condição, e as condições cresciam em número enquanto a
cobertura não crescia junto.

**O que mudou.** O literal é varrido em qualquer profundidade (container dentro de container) e o acesso é
reconhecido pela **raiz** da cadeia (`w.nested[0]` → `w`). O caso é conservador de propósito: se o literal
contém o alvo em algum lugar, ler `.env` a partir dele conta como acesso ao ambiente. Fixture versionada
`gates/violacoes-escopo/G5-container-aninhado/`.

**Nota (posterior):** a escolha conservadora desta correção acusava o `.env` de uma propriedade **irmã** do
alvo no mesmo literal — ver o incidente 10, que passou a seguir o caminho em vez da raiz.

**Commit:** `bdeb591` (G5 segue o caminho composto até a raiz do container).

## 9. Ocupação de porta conferida numa família de endereço só

**O que aconteceu.** `port_is_free` tentava bind só em `127.0.0.1`, enquanto o `wait_for_http` já testava
`127.0.0.1` e `::1`. Como a API sobe com `app.listen(porta)` — bind em `::`, todas as interfaces —, um
listener só em IPv6 na porta persistida não era visto como ocupação: o `up` dizia "portas reaproveitadas",
não subia a API (que morria em `EADDRINUSE`) e o `/api/health` era respondido pelo servidor alheio, com
exit 0.

**Por que aconteceu.** As duas checagens olhavam o mesmo endereço com lentes diferentes: uma família na
ocupação, duas na saúde. A diferença não vinha de requisito nenhum — vinha de onde cada linha foi escrita.

**O que mudou.** `port_is_free` testa as duas famílias (EADDRINUSE em qualquer uma já conta como ocupada;
família indisponível segue para a próxima), e o `up` confere o pidfile da API **depois** do health check —
quem respondeu aquele endereço pode não ser a nossa API. O caso (e) de `scripts/testes-pidfile.sh` ganhou a
variante IPv6, com listener só em `::1`.

**Commit:** `4a3d8b6` (ocupação de porta nas duas famílias e API viva após o health).

## 10. Regra conservadora acusava o `.env` de uma propriedade irmã

**O que aconteceu.** Para pegar o container aninhado (incidente 8), a G5 passou a marcar o **nome** do
literal que contém o alvo em qualquer profundidade e a tratar qualquer leitura a partir dele como acesso ao
ambiente. Um revisor mostrou o outro lado: `const wrapped = { fonte: process, config: { env: 'modo-local' } }`
fazia `wrapped.config.env` ser acusado — e ali não há `process.env` nenhum, é o `.env` de outro objeto. Na
mesma rodada, três formas locais continuavam passando: propriedade abreviada (`{ fonte }`), spread
(`{ ...{ nested: [process] } }`) e função que devolve um container (`() => ({ nested: [process] })`).

**Por que aconteceu.** A regra perguntava "o literal contém o alvo?" e a resposta não diz **onde**. Sem o
caminho, toda leitura a partir da raiz virava suspeita: o que sobrava em falso negativo (formas que a
varredura não percorria) aparecia como falso positivo (leituras que não chegam ao alvo). Um teste que só
planta violação não vê isso — ele nunca confere que o gate deixou de acusar o que não é violação.

**O que mudou.** O fecho guarda o **caminho** de cada alvo dentro do literal (`.nested[0]`, `.fonte`) e a
acusação só sai quando a cadeia lida chega **exatamente** no alvo: `wrapped.fonte.env` é barrado,
`wrapped.config.env` não é. O percurso do literal cobre propriedade abreviada e spread, e o retorno de
função é percorrido como qualquer valor — o que fechou também `function pega() { return process }` e o
parâmetro com valor padrão (`x = process`), que o fecho não enxergava por não tratar essas formas de ligação.
`gates/verificar-escopo.sh` passou a exigir que **toda** violação plantada do caso saia com o ID (antes só a
citada no manifesto) e a conferir um **controle negativo** em `controle/`: o mesmo container do caso, lido
pela propriedade irmã, que o gate não pode acusar.

**Lição.** Toda regra que acusa precisa de um caso que ela **não** pode acusar — o par positivo/negativo é o
que separa "peguei o alvo" de "peguei qualquer coisa parecida".

**Commit:** `4e8af17` (G5 segue o caminho dentro do container e para de acusar `.env` irmão).

---

## 11. Dois tetos fixos e o fecho por arquivo: a G5 escapava (e acusava) por conta do escopo

**O que aconteceu.** A G5 já seguia o caminho do alvo dentro do container (incidentes 8 e 10), mas com dois
tetos fixos — profundidade 8 no percurso do literal e 25 rodadas no fecho — e com o fecho de nomes resolvido
**por arquivo**. Uma revalidação independente achou os três pontos: `{ n: { n: … { n: [process] } } }` com
nove níveis passava batido; uma cadeia de 30 funções declaradas em ordem reversa parava antes do fim, **sem
avisar** que ainda havia mudança pendente; e `const runtime = process` no arquivo fazia
`read(runtime: { env: string }) { return runtime.env }` ser acusado — ali o `runtime` é o parâmetro, não o
alias.

**Por que aconteceu.** Os dois tetos eram números escolhidos para conter a recursão, e nenhum dos dois estava
declarado como limite: o comentário da função prometia "qualquer profundidade". O fecho, por sua vez,
perguntava pelo **nome** em um mapa do arquivo inteiro, sem saber em que escopo a ligação foi escrita: um nome
declarado duas vezes (alias fora, parâmetro dentro) virava uma resposta só, a mais permissiva. A regra errava
nos dois sentidos pelo mesmo motivo — não guardava o contexto do que estava analisando.

**O que mudou.** O fecho passou a ser **por escopo léxico**: a análise monta a árvore de escopos do arquivo
(função, bloco, raiz), resolve cada nome no escopo mais interno que o declara e classifica cada ligação contra
o alvo — parâmetro e `var` no escopo de função, alias de fora visível para dentro, sombreamento valendo também
na leitura; **atribuição** escreve na variável do escopo em que ela vive (`a30 = a29` dentro de um bloco muda o
`a30` de fora, e a leitura depois do bloco enxerga o valor) e mais de uma escrita no mesmo nome vale como
união. Os dois tetos saíram: o percurso do literal é estrutural (sem teto de profundidade) e o teto de
**caminho** é derivado do arquivo (nº de literais + nº de ligações + 8), folgado para qualquer composição
escrita à mão; o fecho repete até parar de crescer, com teto de rodadas proporcional ao tamanho do arquivo e
**AVISO** quando é atingido. Casos versionados, cada um com controle negativo: `G5-aninhamento-profundo`,
`G5-cadeia-longa` e `G5-sombreamento`.

**Lição.** Limite de análise ou é derivado do próprio arquivo, ou é declarado como limite — e teto de rodada
que para em silêncio é pior que teto nenhum, porque o resultado sai incompleto com cara de completo.

**Commits:** `c5d6e75` (fecho por escopo e tetos derivados do arquivo) e `acc6a42` (atribuição escreve na
variável do escopo em que ela vive).
