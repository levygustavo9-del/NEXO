/* ==========================================================================
   NEXO — navigation.js
   Responsabilidade: gerenciar a troca entre as seções da aplicação sem
   recarregar a página (comportamento SPA) e controlar o menu lateral
   em telas menores (tablets e celulares).
   ========================================================================== */

/* Lista de seções válidas para evitar erros caso alguém digite um hash inválido */
const SECOES_VALIDAS = [
  'visao-geral',
  'contratos',
  'clientes',
  'pendentes',
  'biblioteca',
  'arquivo',
  'configuracoes'
];

/**
 * abrirMenuMobile()
 * 1. O que faz: abre a gaveta lateral (sidebar) em telas pequenas e trava a rolagem do fundo.
 * 2. Quando é executada: ao clicar no botão de menu (hambúrguer) no cabeçalho mobile.
 * 3. Quais dados recebe: nenhum.
 * 4. O que modifica: adiciona classes CSS .is-open / .menu-open e atualiza aria-expanded.
 */
function abrirMenuMobile() {
  const sidebar = document.getElementById('sidebar');
  const overlay = document.getElementById('sidebar-overlay');
  const btnAbrir = document.getElementById('btn-abrir-menu');

  sidebar?.classList.add('is-open');
  overlay?.classList.add('is-open');
  document.body.classList.add('menu-open');
  btnAbrir?.setAttribute('aria-expanded', 'true');
}

/**
 * fecharMenuMobile()
 * 1. O que faz: fecha a gaveta lateral no celular/tablet e libera a rolagem do fundo.
 * 2. Quando é executada: ao clicar no "X", no fundo escuro ou em qualquer item de navegação.
 * 3. Quais dados recebe: nenhum.
 * 4. O que modifica: remove classes CSS .is-open / .menu-open e atualiza aria-expanded.
 */
function fecharMenuMobile() {
  const sidebar = document.getElementById('sidebar');
  const overlay = document.getElementById('sidebar-overlay');
  const btnAbrir = document.getElementById('btn-abrir-menu');

  sidebar?.classList.remove('is-open');
  overlay?.classList.remove('is-open');
  document.body.classList.remove('menu-open');
  btnAbrir?.setAttribute('aria-expanded', 'false');
}

/**
 * navegarPara(nomeSecao)
 * 1. O que faz: troca a seção visível no <main>, atualiza o item ativo da sidebar
 *    e sincroniza o endereço (#hash) na barra do navegador.
 * 2. Quando é executada: ao clicar na sidebar, em links internos ("Ver todos"),
 *    nos KPIs, ou quando o navegador volta/avança no histórico.
 * 3. Quais dados recebe: nomeSecao (string, ex.: "contratos", "clientes").
 * 4. O que modifica: alterna a classe .is-active nas seções e nos links, fecha o menu mobile
 *    e rola a página suavemente para o topo.
 */
function navegarPara(nomeSecao) {
  // Se a seção pedida não existir na lista, voltamos com segurança para "visao-geral"
  const secaoAlvo = SECOES_VALIDAS.includes(nomeSecao) ? nomeSecao : 'visao-geral';

  // 1) Esconde todas as seções e exibe apenas a seção escolhida
  const todasSecoes = document.querySelectorAll('.page-view');
  todasSecoes.forEach((secao) => {
    const ativa = secao.dataset.section === secaoAlvo;
    secao.classList.toggle('is-active', ativa);
  });

  // 2) Atualiza o destaque visual e a acessibilidade (aria-current) dos links da sidebar
  const linksSidebar = document.querySelectorAll('.sidebar .nav-item[data-page]');
  linksSidebar.forEach((link) => {
    const ativo = link.dataset.page === secaoAlvo;
    link.classList.toggle('is-active', ativo);
    if (ativo) {
      link.setAttribute('aria-current', 'page');
    } else {
      link.removeAttribute('aria-current');
    }
  });

  // 3) Atualiza o hash da URL (ex.: index.html#contratos) sem recarregar a página
  if (window.location.hash !== `#${secaoAlvo}`) {
    window.history.replaceState(null, '', `#${secaoAlvo}`);
  }

  // 4) Fecha o menu no celular e volta ao topo da janela
  fecharMenuMobile();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

/**
 * inicializarNavegacao()
 * 1. O que faz: conecta os eventos de clique da sidebar, dos atalhos internos
 *    (data-goto), do menu mobile e do evento hashchange.
 * 2. Quando é executada: uma vez, durante a inicialização do app.js.
 * 3. Quais dados recebe: nenhum.
 * 4. O que modifica: registra ouvintes de evento (event listeners) e abre a seção inicial.
 */
function inicializarNavegacao() {
  // Evento de clique nos links da sidebar e na marca NEXO
  const linksPagina = document.querySelectorAll('[data-page]');
  linksPagina.forEach((link) => {
    link.addEventListener('click', (evento) => {
      // Impede o comportamento padrão de "pular" âncora e deixa nossa função controlar
      evento.preventDefault();
      navegarPara(link.dataset.page);
    });
  });

  // Evento de clique nos botões de abertura/fechamento do menu mobile
  document.getElementById('btn-abrir-menu')?.addEventListener('click', abrirMenuMobile);
  document.getElementById('btn-fechar-menu')?.addEventListener('click', fecharMenuMobile);
  document.getElementById('sidebar-overlay')?.addEventListener('click', fecharMenuMobile);

  // Permite usar os botões Voltar/Avançar do navegador entre seções
  window.addEventListener('hashchange', () => {
    const secaoDaUrl = window.location.hash.replace('#', '');
    navegarPara(secaoDaUrl);
  });

  // Verifica se a página já foi aberta com um hash (ex.: #pendentes)
  const secaoInicial = window.location.hash.replace('#', '') || 'visao-geral';
  navegarPara(secaoInicial);
}
