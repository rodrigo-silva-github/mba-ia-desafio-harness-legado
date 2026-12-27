/**
 * Configuração do dependency-cruiser usada pelos gates do Balcão (G4, G6, G7, G8, G9).
 *
 * Ponto central: `tsPreCompilationDeps: true`. Sem essa opção o dependency-cruiser
 * descarta os `import type`, que somem na compilação — e é exatamente por aí que
 * G6 e G8 falham hoje. Com ela, o grafo inclui o que o TypeScript apaga.
 *
 * Cada regra `forbidden` leva o ID do gate no nome para que o agregador
 * (scripts/gates/run.mjs) consiga transformar a violação na linha `G<id> <arquivo>`.
 */
module.exports = {
  forbidden: [
    {
      name: 'G4-http-nao-fala-com-o-banco',
      comment:
        'api/src/http (rotas, middlewares, app) não pode importar @prisma/client nem módulos de api/src/repositories. Rota é transporte, não acesso a dados.',
      severity: 'error',
      from: { path: '^api/src/http/' },
      to: { path: 'node_modules/(@prisma/client|\\.prisma/client)/|^api/src/repositories/' },
    },
    {
      name: 'G6-services-sem-express-multer-http',
      comment:
        'api/src/services não pode importar express, multer nem api/src/http, inclusive imports só de tipo. Serviço não conhece transporte.',
      severity: 'error',
      from: { path: '^api/src/services/' },
      to: { path: 'node_modules/(@types/)?(express|multer)/|^api/src/http/' },
    },
    {
      name: 'G7-openai-so-em-integrations',
      comment: 'O pacote openai só pode ser importado em api/src/integrations.',
      severity: 'error',
      from: { path: '^api/src/', pathNot: '^api/src/integrations/' },
      to: { path: 'node_modules/(@types/)?openai/' },
    },
    {
      name: 'G8-web-nao-importa-api',
      comment:
        'Nada em web/ importa arquivos de api/, inclusive imports só de tipo. O front fala com a API por HTTP, não importando o código dela.',
      severity: 'error',
      from: { path: '^web/' },
      to: { path: '^api/' },
    },
    {
      name: 'G9-sem-import-circular',
      comment: 'Nenhum import circular em api/src nem em web/src.',
      severity: 'error',
      from: { path: '^(api|web)/src/' },
      to: { circular: true },
    },
  ],
  options: {
    // `doNotFollow` para não descer dentro de node_modules/dist/coverage: só interessa
    // a aresta direta (ex.: services -> express). NÃO usar `exclude`: o exclude apaga
    // também os módulos de node_modules e, com eles, as arestas — e aí G6/G7 passariam
    // em branco. A varredura cobre a RAIZ de cada projeto (`api/` e `web/`), para que
    // nada fora de `src/` escape; kit-gates/ e gates/ nunca entram, e node_modules/
    // dist/coverage não são percorridos.
    doNotFollow: { path: 'node_modules|/dist/|/coverage/|\\.dev/' },
    tsPreCompilationDeps: true,
    combinedDependencies: false,
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default', 'types'],
      extensions: ['.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs', '.d.ts'],
    },
    reporterOptions: {
      dot: { collapsePattern: 'node_modules/(@[^/]+/[^/]+|[^/]+)' },
    },
  },
}
