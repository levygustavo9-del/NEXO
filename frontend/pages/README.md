# Pasta `pages/`

Esta pasta está reservada para futuras páginas ou fragmentos HTML modulares (por exemplo, um visualizador/editor completo de contrato ou telas de autenticação).

## Por que as seções iniciais estão dentro de `index.html`?

Nesta primeira etapa, o projeto usa apenas **HTML, CSS e JavaScript puro**, sem build tools ou backend.
Se carregássemos arquivos separados com `fetch('pages/...')`, abrir o `index.html` diretamente pelo explorador de arquivos (`file://`) causaria erro de **CORS** no navegador.

Mantendo as 6 seções no `index.html` e alternando sua visibilidade com `navigation.js`:
- Funciona abrindo o arquivo direto no navegador **ou** usando um servidor local (como o Live Server).
- A navegação acontece instantaneamente, sem recarregamentos.
- Fica simples para quem está aprendendo acompanhar toda a estrutura da página.
