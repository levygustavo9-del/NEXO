/* ==========================================================================
   NEXO — app.js
   Responsabilidade: orquestrar toda a interface do NEXO:
   - Dashboard, Contratos, Clientes, Pendentes, Biblioteca, Arquivo e Config.
   - Assistente em 3 etapas para importar o PDF e identificar o cliente.
   - Editor único de documentos acessível pela Biblioteca e pelos detalhes.
   - Fluxo simulado de assinaturas (1º Admin -> 2º Cliente -> Concluído).
   - Histórico de eventos, envio simulado (WhatsApp/E-mail) e evidências.
   ========================================================================== */

/* Estado principal da aplicação (Supabase quando autenticado; fallback local) */
let usuarioAtual = null;
const modoSupabaseAtivo = () => typeof nexoAuth !== 'undefined' && Boolean(window.supabase?.createClient);
let estado = modoSupabaseAtivo() ? criarEstadoVazio() : carregarEstado();

/* Limpa URLs blob em memória ao trocar de conta ou sair */
function limparCachePdfsSessao() {
  if (typeof repositorioPdfMemoria !== 'undefined') {
    repositorioPdfMemoria.forEach((item) => {
      if (item?.url) URL.revokeObjectURL(item.url);
    });
    repositorioPdfMemoria.clear();
  }
}

/* ==========================================================================
   0. AUTENTICAÇÃO REAL (SUPABASE AUTH) E SINCRONIZAÇÃO DO WORKSPACE
   ========================================================================== */

const AUTH_COPY = {
  login: {
    titulo: 'Entrar no NEXO',
    subtitulo: 'Acesse sua conta privada para gerenciar contratos e PDFs.'
  },
  cadastro: {
    titulo: 'Criar conta no NEXO',
    subtitulo: 'Seus contratos e PDFs ficam isolados e protegidos por usuário.'
  },
  recuperar: {
    titulo: 'Recuperar senha',
    subtitulo: 'Enviaremos um link seguro para você redefinir sua senha.'
  },
  'nova-senha': {
    titulo: 'Definir nova senha',
    subtitulo: 'Escolha uma nova senha para continuar acessando sua conta.'
  }
};

function definirFeedbackAuth(mensagem = '', tipo = '') {
  const el = document.getElementById('auth-feedback');
  if (!el) return;
  if (!mensagem) {
    el.hidden = true;
    el.textContent = '';
    el.className = 'auth-feedback';
    return;
  }
  el.hidden = false;
  el.textContent = mensagem;
  el.className = `auth-feedback${tipo ? ` auth-feedback--${tipo}` : ''}`;
}

function exibirTelaAuth(modo = 'login', mensagem = '', tipoMensagem = '') {
  const authScreen = document.getElementById('auth-screen');
  const appShell = document.getElementById('app-shell');
  if (authScreen) authScreen.hidden = false;
  if (appShell) appShell.hidden = true;

  const copy = AUTH_COPY[modo] || AUTH_COPY.login;
  const titleEl = document.getElementById('auth-title');
  const subEl = document.getElementById('auth-subtitle');
  if (titleEl) titleEl.textContent = copy.titulo;
  if (subEl) subEl.textContent = copy.subtitulo;

  const formas = {
    login: 'form-auth-login',
    cadastro: 'form-auth-cadastro',
    recuperar: 'form-auth-recuperar',
    'nova-senha': 'form-auth-nova-senha'
  };
  Object.entries(formas).forEach(([chave, id]) => {
    const form = document.getElementById(id);
    if (form) form.hidden = chave !== modo;
  });

  definirFeedbackAuth(mensagem, tipoMensagem);
}

function exibirWorkspaceAutenticado() {
  const authScreen = document.getElementById('auth-screen');
  const appShell = document.getElementById('app-shell');
  if (authScreen) authScreen.hidden = true;
  if (appShell) appShell.hidden = false;
}

async function sincronizarWorkspaceSupabase(user) {
  if (!user) return;
  const dados = await nexoDb.carregarWorkspace(user);
  estado = dados;
  renderizarTudo();
}

function configurarEventosAuth() {
  document.querySelectorAll('[data-auth-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      exibirTelaAuth(btn.dataset.authMode || 'login');
    });
  });

  document.getElementById('form-auth-login')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = document.getElementById('btn-auth-login');
    const email = document.getElementById('login-email').value.trim();
    const senha = document.getElementById('login-senha').value;
    if (!email || !senha) {
      definirFeedbackAuth('Informe e-mail e senha.', 'error');
      return;
    }
    btn.disabled = true;
    btn.textContent = 'Entrando...';
    definirFeedbackAuth();
    try {
      await nexoAuth.entrar({ email, senha });
      e.target.reset();
    } catch (erro) {
      definirFeedbackAuth(erro.message || 'Não foi possível entrar.', 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Entrar';
    }
  });

  document.getElementById('form-auth-cadastro')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = document.getElementById('btn-auth-cadastro');
    const nome = document.getElementById('cad-nome').value.trim();
    const email = document.getElementById('cad-email').value.trim();
    const senha = document.getElementById('cad-senha').value;
    if (!nome || !email || senha.length < 6) {
      definirFeedbackAuth('Preencha nome, e-mail válido e senha com ao menos 6 caracteres.', 'error');
      return;
    }
    btn.disabled = true;
    btn.textContent = 'Criando conta...';
    definirFeedbackAuth();
    try {
      const res = await nexoAuth.cadastrar({ nome, email, senha });
      e.target.reset();
      if (res?.session) {
        mostrarToast('Conta criada com sucesso!', 'success');
      } else {
        exibirTelaAuth('login', 'Conta criada! Confira seu e-mail para confirmar o cadastro e depois entre.', 'success');
      }
    } catch (erro) {
      definirFeedbackAuth(erro.message || 'Não foi possível criar a conta.', 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Criar conta';
    }
  });

  document.getElementById('form-auth-recuperar')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = document.getElementById('btn-auth-recuperar');
    const email = document.getElementById('rec-email').value.trim();
    if (!email) {
      definirFeedbackAuth('Informe o e-mail da conta.', 'error');
      return;
    }
    btn.disabled = true;
    btn.textContent = 'Enviando...';
    try {
      await nexoAuth.solicitarRecuperacaoSenha(email);
      definirFeedbackAuth('Se o e-mail existir, enviamos um link de recuperação.', 'success');
    } catch (erro) {
      definirFeedbackAuth(erro.message || 'Falha ao enviar recuperação.', 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Enviar link de recuperação';
    }
  });

  document.getElementById('form-auth-nova-senha')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = document.getElementById('btn-auth-nova-senha');
    const novaSenha = document.getElementById('nova-senha').value;
    if (novaSenha.length < 6) {
      definirFeedbackAuth('A nova senha deve ter no mínimo 6 caracteres.', 'error');
      return;
    }
    btn.disabled = true;
    btn.textContent = 'Salvando...';
    try {
      await nexoAuth.atualizarSenha(novaSenha);
      e.target.reset();
      exibirWorkspaceAutenticado();
      mostrarToast('Senha atualizada com sucesso!', 'success');
    } catch (erro) {
      definirFeedbackAuth(erro.message || 'Não foi possível atualizar a senha.', 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Salvar nova senha';
    }
  });

  document.getElementById('btn-logout')?.addEventListener('click', async () => {
    try {
      await nexoAuth.sair();
      usuarioAtual = null;
      limparCachePdfsSessao();
      estado = criarEstadoVazio();
      fecharTodosModais();
      exibirTelaAuth('login', 'Você saiu da sua conta.', 'success');
    } catch (erro) {
      mostrarToast(`Erro ao sair: ${erro.message}`, 'error');
    }
  });

  document.getElementById('btn-recarregar-workspace')?.addEventListener('click', async () => {
    if (!usuarioAtual) return;
    try {
      await sincronizarWorkspaceSupabase(usuarioAtual);
      mostrarToast('Dados sincronizados com o servidor.', 'success');
    } catch (erro) {
      mostrarToast(`Erro ao sincronizar: ${erro.message}`, 'error');
    }
  });
}

/* Filtros ativos nas seções de listagem */
const filtros = {
  buscaContratos: '',
  statusContratos: 'todos',
  clienteIdFiltro: null,
  buscaClientes: '',
  pendentes: 'todas',
  bibliotecaCategoria: 'original',
  buscaBiblioteca: ''
};

/* Estado temporário do modal de detalhes */
let detalheAtual = {
  contratoId: null,
  aba: 'resumo',
  paginaPdf: 1,
  documentoPdfJs: null,
  tipoDocumentoPdf: ''
};

/* Estado temporário do modal de envio WhatsApp / E-mail */
let envioAtual = {
  contratoId: null,
  canal: 'whatsapp'
};

/* Estado temporário do modal de evidências */
let evidenciaAtualContratoId = null;

/* Estado temporário do cadastro e da sessão única de edição do documento */
let wizard = criarEstadoInicialWizard();

/**
 * criarEstadoInicialWizard()
 * 1. O que faz: devolve um objeto limpo para reiniciar o fluxo de importação.
 * 2. Quando é executada: ao abrir o botão "Novo contrato".
 * 3. Quais dados recebe: nenhum.
 * 4. O que retorna: objeto com todos os campos do wizard zerados.
 */
function criarEstadoInicialWizard() {
  return {
    etapa: 1,
    arquivoBlob: null,
    arquivoUrl: null,
    nomeArquivo: '',
    tamanhoBytes: 0,
    paginas: 1,
    sha256: '',
    titulo: '',
    observacoes: '',
    modoCliente: 'existente',
    clienteId: estado.clientes[0]?.id || '',
    camposContrato: {},
    novoCliente: {
      nome: '',
      empresa: '',
      email: '',
      whatsapp: '',
      cpfCnpj: '',
      cargo: ''
    },
    paginaAtual: 1,
    zoom: 1,
    modoAjuste: 'width',
    observerMiniaturas: null,
    contratoEditandoId: null,
    posicoes: [],
    textosPdf: [],
    ferramentaEditor: 'select',
    elementoSelecionadoId: null,
    gestoEditor: null,
    documentoPdfJs: null,
    tarefaRenderPdf: null,
    pdfModificadoBlob: null,
    pdfModificadoSalvo: false,
    idRascunhoPdf: `rascunho-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    provedor: estado.preferencias.provedorPadrao || 'nexo_propria',
    canaisEnvio: ['whatsapp', 'email']
  };
}

/* ==========================================================================
   1. FUNÇÕES UTILITÁRIAS (SEGURANÇA, DATAS, PDF E TOAST)
   ========================================================================== */

/**
 * escaparHTML(texto)
 * 1. O que faz: evita injeção de HTML/script ao renderizar dados do usuário.
 * 2. Quando é executada: sempre que montamos HTML via template strings.
 * 3. Quais dados recebe: texto (qualquer valor).
 * 4. O que retorna: string segura para innerHTML.
 */
function escaparHTML(texto) {
  const mapa = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  return String(texto ?? '').replace(/[&<>"']/g, (ch) => mapa[ch]);
}

/**
 * formatarDataHora(isoString)
 * 1. O que faz: formata uma data/hora ISO para padrão brasileiro (DD/MM/AAAA às HH:MM).
 * 2. Quando é executada: em tabelas, cards pendentes e histórico de eventos.
 * 3. Quais dados recebe: isoString (string ISO).
 * 4. O que retorna: string formatada.
 */
function formatarDataHora(isoString) {
  if (!isoString) return '—';
  const data = new Date(isoString);
  if (Number.isNaN(data.getTime())) return isoString;
  const dia = String(data.getDate()).padStart(2, '0');
  const mes = String(data.getMonth() + 1).padStart(2, '0');
  const ano = data.getFullYear();
  const hora = String(data.getHours()).padStart(2, '0');
  const min = String(data.getMinutes()).padStart(2, '0');
  return `${dia}/${mes}/${ano} às ${hora}:${min}`;
}

/**
 * formatarDataCurta(isoString)
 * 1. O que faz: formata apenas a data (DD/MM/AAAA).
 * 2. Quando é executada: nas tabelas e Biblioteca.
 * 3. Quais dados recebe: isoString (string ISO).
 * 4. O que retorna: string DD/MM/AAAA.
 */
function formatarDataCurta(isoString) {
  if (!isoString) return '—';
  const data = new Date(isoString);
  if (Number.isNaN(data.getTime())) return isoString;
  const dia = String(data.getDate()).padStart(2, '0');
  const mes = String(data.getMonth() + 1).padStart(2, '0');
  const ano = data.getFullYear();
  return `${dia}/${mes}/${ano}`;
}

/**
 * obterClientePorId(clienteId)
 * 1. O que faz: localiza um cliente pelo ID no estado atual.
 * 2. Quando é executada: em tabelas, modais e Biblioteca.
 * 3. Quais dados recebe: clienteId (string).
 * 4. O que retorna: objeto cliente ou null.
 */
function obterClientePorId(clienteId) {
  return estado.clientes.find((c) => c.id === clienteId) || null;
}

/**
 * obterIniciais(nome)
 * 1. O que faz: extrai até 2 iniciais para o avatar.
 * 2. Quando é executada: na sidebar e nos cards de Clientes.
 * 3. Quais dados recebe: nome (string).
 * 4. O que retorna: iniciais em maiúsculas.
 */
function obterIniciais(nome) {
  const partes = String(nome || '').trim().split(/\s+/).filter(Boolean);
  if (!partes.length) return 'N';
  if (partes.length === 1) return partes[0][0].toUpperCase();
  return (partes[0][0] + partes[1][0]).toUpperCase();
}

/**
 * gerarProximoCodigo()
 * 1. O que faz: cria o próximo código sequencial do ano (ex.: NX-2026-009).
 * 2. Quando é executada: ao finalizar o wizard "Novo contrato".
 * 3. Quais dados recebe: nenhum.
 * 4. O que retorna: string do código.
 */
function gerarProximoCodigo() {
  const ano = new Date().getFullYear();
  const maior = estado.contratos.reduce((acc, ctr) => {
    const num = parseInt(String(ctr.codigo || '').split('-')[2], 10);
    return Number.isNaN(num) ? acc : Math.max(acc, num);
  }, 0);
  return `NX-${ano}-${String(maior + 1).padStart(3, '0')}`;
}

/**
 * obterLabelAreaAssinatura(areaId)
 * 1. O que faz: converte o ID da área de assinatura em texto legível.
 * 2. Quando é executada: na Etapa 3, Etapa 4 e nos detalhes do contrato.
 * 3. Quais dados recebe: areaId (string).
 * 4. O que retorna: string legível.
 */
function obterLabelAreaAssinatura(areaId) {
  const item = AREAS_ASSINATURA.find((a) => a.id === areaId);
  return item ? item.label : areaId;
}

/**
 * renderizarBadgeStatus(status)
 * 1. O que faz: devolve a tag HTML da badge de status do contrato.
 * 2. Quando é executada: nas tabelas, cards pendentes e detalhes.
 * 3. Quais dados recebe: status (chave em STATUS_CONFIG).
 * 4. O que retorna: string HTML.
 */
function renderizarBadgeStatus(status) {
  const cfg = STATUS_CONFIG[status] || { label: 'Indefinido', badgeClass: 'badge--neutral' };
  return `<span class="badge ${cfg.badgeClass}">${cfg.label}</span>`;
}

/**
 * obterOuGerarUrlPdf(contrato, tipo)
 * 1. O que faz: devolve a URL blob de um PDF real (se enviado nesta sessão)
 *    ou gera sob demanda um PDF demonstrativo válido para visualização/download.
 * 2. Quando é executada: ao exibir o PDF nos detalhes ou baixar na Biblioteca.
 * 3. Quais dados recebe: contrato (objeto) e tipo ("original" ou "final").
 * 4. O que retorna: { url, blob, nome, ehDemo }.
 */
async function obterOuGerarUrlPdf(contrato, tipo = 'original') {
  const chave = `${contrato.id}:${tipo}`;
  const existente = obterPdfEmMemoria(chave);
  if (existente) {
    return { ...existente, ehDemo: false };
  }

  // Se o documento estiver no Storage privado do Supabase, baixa com a sessão atual
  const docMeta = contrato.documento?.[tipo];
  if (usuarioAtual && docMeta?.storagePath) {
    const blob = await nexoStorage.baixarArquivo(docMeta.storagePath);
    const nome = docMeta.nome || `${contrato.codigo}_${tipo}.pdf`;
    const url = salvarPdfEmMemoria(chave, blob, nome);
    return { blob, url, nome, ehDemo: false };
  }

  const precisaBuscarPersistido = tipo === 'modified'
    || (tipo === 'original' && contrato.documento?.original?.origem === 'upload');
  const persistido = precisaBuscarPersistido ? await obterPdfPersistente(chave) : null;
  if (persistido) {
    const url = salvarPdfEmMemoria(chave, persistido.blob, persistido.nome);
    return { blob: persistido.blob, url, nome: persistido.nome, ehDemo: false };
  }

  if (tipo === 'modified') {
    throw new Error('A cópia modificada deste contrato não foi encontrada no armazenamento local.');
  }

  const cliente = obterClientePorId(contrato.clienteId);
  const nomeBase = tipo === 'final'
    ? (contrato.documento?.final?.nome || `${contrato.codigo}_assinado_simulado.pdf`)
    : (contrato.documento?.original?.nome || `${contrato.codigo}_original.pdf`);

  const statusCfg = STATUS_CONFIG[contrato.status] || { label: contrato.status };
  const adminStatus = STATUS_SIGNATARIO_CONFIG[contrato.signatarios?.admin?.status]?.label || 'Pendente';
  const clienteStatus = STATUS_SIGNATARIO_CONFIG[contrato.signatarios?.cliente?.status]?.label || 'Pendente';

  const blob = gerarPdfDemonstrativoBlob({
    titulo: contrato.titulo,
    codigo: contrato.codigo,
    clienteNome: cliente ? `${cliente.nome}${cliente.empresa ? ` (${cliente.empresa})` : ''}` : 'Cliente',
    adminNome: contrato.signatarios?.admin?.nome || estado.perfil.nome,
    totalPaginas: contrato.documento?.original?.paginas || 2,
    versao: tipo === 'final' ? 'PDF Final Assinado (Simulado)' : 'PDF Original (Demonstrativo)',
    statusLabel: statusCfg.label,
    resumo: contrato.observacoes || 'Documento de demonstração do fluxo do NEXO.',
    adminAssinadoLabel: adminStatus,
    clienteAssinadoLabel: clienteStatus
  });

  const url = salvarPdfEmMemoria(chave, blob, nomeBase);
  return { blob, url, nome: nomeBase, ehDemo: true };
}

/**
 * registrarEvento(contrato, tipo, descricao)
 * 1. O que faz: adiciona uma entrada cronológica no histórico do contrato e
 *    atualiza o campo ultimaAtualizacao.
 * 2. Quando é executada: em qualquer ação relevante (criação, assinatura, envio, recusa, cancelamento).
 * 3. Quais dados recebe: contrato (objeto), tipo (string) e descricao (string).
 * 4. O que modifica: contrato.eventos e contrato.ultimaAtualizacao.
 */
function registrarEvento(contrato, tipo, descricao) {
  const agora = new Date().toISOString();
  if (!Array.isArray(contrato.eventos)) contrato.eventos = [];
  contrato.eventos.push({
    id: `ev-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    tipo,
    descricao,
    dataHora: agora
  });
  contrato.ultimaAtualizacao = agora;
}

/**
 * mostrarToast(mensagem, tipo)
 * 1. O que faz: mostra um aviso rápido e discreto no canto inferior direito.
 * 2. Quando é executada: após ações ou feedbacks ao usuário.
 * 3. Quais dados recebe: mensagem (string) e tipo ("info" ou "success").
 * 4. O que modifica: adiciona e remove um elemento em #toast-container.
 */
function mostrarToast(mensagem, tipo = 'info') {
  const container = document.getElementById('toast-container');
  if (!container) return;

  const toast = document.createElement('div');
  toast.className = `toast toast--${tipo}`;
  toast.setAttribute('role', 'status');
  toast.textContent = mensagem;
  container.appendChild(toast);

  window.setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateY(8px)';
    toast.style.transition = 'opacity 200ms ease, transform 200ms ease';
    window.setTimeout(() => toast.remove(), 220);
  }, 3600);
}

/* ==========================================================================
   2. CABEÇALHO, PREFERÊNCIAS, INDICADORES E TABELAS
   ========================================================================== */

function renderizarCabecalhoEPerfil() {
  const hora = new Date().getHours();
  let saudacao = 'Boa noite';
  if (hora < 12) saudacao = 'Bom dia';
  else if (hora < 18) saudacao = 'Boa tarde';

  const primeiroNome = (estado.perfil.nome || 'Admin').trim().split(' ')[0];
  const titulo = document.getElementById('titulo-visao-geral');
  if (titulo) titulo.textContent = `${saudacao}, ${primeiroNome}`;

  const dataFmt = new Intl.DateTimeFormat('pt-BR', {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric'
  }).format(new Date());
  const dataEl = document.getElementById('data-atual');
  if (dataEl) {
    dataEl.textContent = `${dataFmt.charAt(0).toUpperCase() + dataFmt.slice(1)} • ${usuarioAtual ? 'Supabase conectado' : 'Ambiente local simulado'}`;
  }

  const sidebarNome = document.getElementById('sidebar-user-name');
  const sidebarAvatar = document.getElementById('sidebar-avatar');
  if (sidebarNome) sidebarNome.textContent = estado.perfil.nome;
  if (sidebarAvatar) sidebarAvatar.textContent = obterIniciais(estado.perfil.nome);

  const campos = {
    'config-nome': estado.perfil.nome,
    'config-email': estado.perfil.email,
    'config-whatsapp': estado.perfil.whatsapp,
    'config-documento': estado.perfil.documento
  };
  Object.entries(campos).forEach(([id, val]) => {
    const el = document.getElementById(id);
    if (el) el.value = val || '';
  });

  const selectProv = document.getElementById('select-provedor-padrao');
  if (selectProv) selectProv.value = estado.preferencias.provedorPadrao || 'nexo_propria';
}

function aplicarPreferencias() {
  document.body.classList.toggle('tabela-compacta', Boolean(estado.preferencias.tabelaCompacta));
  const toggleCompacta = document.getElementById('toggle-tabela-compacta');
  if (toggleCompacta) toggleCompacta.checked = Boolean(estado.preferencias.tabelaCompacta);
}

/**
 * renderizarIndicadores()
 * 1. O que faz: calcula os totais dos contratos ativos e monta os 4 KPIs
 *    principais do dashboard + atualiza o badge da sidebar em Pendentes.
 * 2. Quando é executada: dentro de renderizarTudo().
 * 3. Quais dados recebe: nenhum.
 * 4. O que modifica: #kpi-grid e #badge-pendentes.
 */
function renderizarIndicadores() {
  const ativos = estado.contratos.filter((c) => !c.arquivado);
  const total = ativos.length;
  const agAdmin = ativos.filter((c) => c.status === 'aguardando_admin').length;
  const agCliente = ativos.filter((c) => c.status === 'aguardando_cliente').length;
  const concluidos = ativos.filter((c) => c.status === 'concluido').length;

  const badge = document.getElementById('badge-pendentes');
  const totalPendentes = agAdmin + agCliente;
  if (badge) {
    badge.textContent = String(totalPendentes);
    badge.classList.toggle('is-zero', totalPendentes === 0);
  }

  const grid = document.getElementById('kpi-grid');
  if (!grid) return;

  const cards = [
    {
      label: 'Total de contratos',
      valor: total,
      hint: 'PDFs ativos no workspace',
      iconClass: 'kpi-card__icon--accent',
      icon: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/>',
      destino: 'contratos',
      filtroStatus: 'todos'
    },
    {
      label: 'Aguardando minha assinatura',
      valor: agAdmin,
      hint: 'Você assina primeiro',
      iconClass: 'kpi-card__icon--accent',
      icon: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
      destino: 'pendentes',
      pendingFilter: 'aguardando_admin'
    },
    {
      label: 'Aguardando cliente',
      valor: agCliente,
      hint: 'Links prontos para retorno',
      iconClass: 'kpi-card__icon--warning',
      icon: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
      destino: 'pendentes',
      pendingFilter: 'aguardando_cliente'
    },
    {
      label: 'Concluídos',
      valor: concluidos,
      hint: 'Com PDF final e evidências',
      iconClass: 'kpi-card__icon--success',
      icon: '<circle cx="12" cy="12" r="9"/><path d="m9 12 2 2 4-4"/>',
      destino: 'contratos',
      filtroStatus: 'concluido'
    }
  ];

  grid.innerHTML = cards.map((card) => `
    <button
      type="button"
      class="kpi-card"
      data-kpi-destino="${card.destino}"
      ${card.filtroStatus ? `data-kpi-status="${card.filtroStatus}"` : ''}
      ${card.pendingFilter ? `data-kpi-pending="${card.pendingFilter}"` : ''}
    >
      <div class="kpi-card__top">
        <span class="kpi-card__label">${card.label}</span>
        <span class="kpi-card__icon ${card.iconClass}" aria-hidden="true">
          <svg viewBox="0 0 24 24">${card.icon}</svg>
        </span>
      </div>
      <div class="kpi-card__value">${card.valor}</div>
      <div class="kpi-card__hint">${card.hint}</div>
    </button>
  `).join('');
}

function classeDotSignatario(status) {
  if (status === 'assinado') return 'signer-dot--ok';
  if (status === 'pendente') return 'signer-dot--admin';
  if (status === 'aguardando_cliente') return 'signer-dot--wait';
  if (status === 'recusado') return 'signer-dot--err';
  return '';
}

function renderizarResumoSignatarios(contrato) {
  const adm = contrato.signatarios?.admin;
  const cli = contrato.signatarios?.cliente;
  const admLabel = STATUS_SIGNATARIO_CONFIG[adm?.status]?.label || 'Pendente';
  const cliLabel = STATUS_SIGNATARIO_CONFIG[cli?.status]?.label || 'Pendente';
  return `
    <div class="signer-mini-group">
      <span class="signer-mini"><span class="signer-dot ${classeDotSignatario(adm?.status)}"></span>1º Admin: ${escaparHTML(admLabel)}</span>
      <span class="signer-mini"><span class="signer-dot ${classeDotSignatario(cli?.status)}"></span>2º Cliente: ${escaparHTML(cliLabel)}</span>
    </div>
  `;
}

function renderizarTabelaRecentes() {
  const tbody = document.getElementById('tabela-recentes-body');
  if (!tbody) return;

  const recentes = estado.contratos
    .filter((c) => !c.arquivado)
    .sort((a, b) => (b.ultimaAtualizacao || '').localeCompare(a.ultimaAtualizacao || ''))
    .slice(0, 5);

  if (!recentes.length) {
    tbody.innerHTML = `<tr><td colspan="5"><div class="empty-state"><p class="empty-state__title">Nenhum contrato ainda</p><p class="empty-state__text">Clique em "Novo contrato" para importar seu primeiro PDF.</p></div></td></tr>`;
    return;
  }

  tbody.innerHTML = recentes.map((ctr) => {
    const cli = obterClientePorId(ctr.clienteId);
    const nomeCli = cli ? (cli.empresa || cli.nome) : (ctr.signatarios?.cliente?.nome || 'Cliente');
    return `
      <tr>
        <td>
          <div class="contract-cell">
            <span class="contract-cell__title">${escaparHTML(ctr.titulo)}</span>
            <span class="contract-cell__code">${escaparHTML(ctr.codigo)} • ${escaparHTML(ctr.documento?.original?.nome || 'documento.pdf')}</span>
          </div>
        </td>
        <td>${escaparHTML(nomeCli)}</td>
        <td class="cell-date">${formatarDataHora(ctr.ultimaAtualizacao)}</td>
        <td>${renderizarBadgeStatus(ctr.status)}</td>
        <td class="td-action">
          <button type="button" class="btn btn--ghost btn--sm" data-view-contract="${ctr.id}">Visualizar</button>
        </td>
      </tr>
    `;
  }).join('');
}

function renderizarTabelaContratos() {
  const tbody = document.getElementById('tabela-contratos-body');
  const resumo = document.getElementById('contratos-resumo');
  const banner = document.getElementById('banner-filtro-cliente');
  const bannerTexto = document.getElementById('banner-filtro-texto');
  if (!tbody) return;

  const termo = filtros.buscaContratos.trim().toLowerCase();

  if (banner && bannerTexto) {
    if (filtros.clienteIdFiltro) {
      const cli = obterClientePorId(filtros.clienteIdFiltro);
      banner.hidden = false;
      bannerTexto.innerHTML = `Exibindo apenas contratos de <strong>${escaparHTML(cli ? (cli.empresa || cli.nome) : 'cliente')}</strong>.`;
    } else {
      banner.hidden = true;
    }
  }

  const filtrados = estado.contratos
    .filter((c) => !c.arquivado)
    .filter((c) => {
      if (filtros.statusContratos !== 'todos' && c.status !== filtros.statusContratos) return false;
      if (filtros.clienteIdFiltro && c.clienteId !== filtros.clienteIdFiltro) return false;
      if (termo) {
        const cli = obterClientePorId(c.clienteId);
        const alvo = `${c.titulo} ${c.codigo} ${c.documento?.original?.nome || ''} ${cli?.nome || ''} ${cli?.empresa || ''}`.toLowerCase();
        return alvo.includes(termo);
      }
      return true;
    })
    .sort((a, b) => (b.enviadoEm || '').localeCompare(a.enviadoEm || ''));

  if (resumo) {
    resumo.textContent = `${filtrados.length} ${filtrados.length === 1 ? 'contrato encontrado' : 'contratos encontrados'}.`;
  }

  document.querySelectorAll('#filtros-status .filter-pill').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.status === filtros.statusContratos);
  });

  if (!filtrados.length) {
    tbody.innerHTML = `<tr><td colspan="6"><div class="empty-state"><p class="empty-state__title">Nenhum contrato corresponde aos filtros</p><p class="empty-state__text">Ajuste a busca ou limpe o filtro de status.</p></div></td></tr>`;
    return;
  }

  tbody.innerHTML = filtrados.map((ctr) => {
    const cli = obterClientePorId(ctr.clienteId);
    return `
      <tr>
        <td>
          <div class="contract-cell">
            <span class="contract-cell__title">${escaparHTML(ctr.titulo)}</span>
            <span class="contract-cell__code">${escaparHTML(ctr.codigo)} • ${escaparHTML(ctr.documento?.original?.nome || 'documento.pdf')}</span>
          </div>
        </td>
        <td>${escaparHTML(cli ? (cli.empresa || cli.nome) : 'Cliente')}</td>
        <td class="cell-date">${formatarDataCurta(ctr.enviadoEm)}</td>
        <td>${renderizarResumoSignatarios(ctr)}</td>
        <td>${renderizarBadgeStatus(ctr.status)}</td>
        <td class="td-action">
          <button type="button" class="btn btn--ghost btn--sm" data-view-contract="${ctr.id}">Visualizar</button>
        </td>
      </tr>
    `;
  }).join('');
}

function renderizarClientes() {
  const grid = document.getElementById('grid-clientes');
  if (!grid) return;

  const termo = filtros.buscaClientes.trim().toLowerCase();
  const lista = estado.clientes.filter((c) => {
    if (!termo) return true;
    return `${c.nome} ${c.empresa || ''} ${c.email} ${c.whatsapp || ''} ${c.cpfCnpj || ''}`.toLowerCase().includes(termo);
  });

  if (!lista.length) {
    grid.innerHTML = `<div class="panel" style="grid-column: 1 / -1;"><div class="empty-state"><p class="empty-state__title">Nenhum cliente encontrado</p><p class="empty-state__text">Ajuste a busca ou cadastre um novo signatário.</p></div></div>`;
    return;
  }

  grid.innerHTML = lista.map((cli) => {
    const qtd = estado.contratos.filter((c) => !c.arquivado && c.clienteId === cli.id).length;
    const titulo = cli.empresa || cli.nome;
    return `
      <article class="client-card">
        <div class="client-card__head">
          <div class="client-card__avatar" aria-hidden="true">${escaparHTML(obterIniciais(titulo))}</div>
          <div>
            <h3 class="client-card__company">${escaparHTML(titulo)}</h3>
            <p class="client-card__segment">${escaparHTML(cli.cargo || cli.segmento || 'Signatário')}</p>
          </div>
        </div>
        <div class="client-card__details">
          <div class="client-card__row">
            <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 20a8 8 0 0 1 16 0"/></svg>
            <span>${escaparHTML(cli.nome)}</span>
          </div>
          <div class="client-card__row">
            <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/></svg>
            <span>${escaparHTML(cli.email)}</span>
          </div>
          <div class="client-card__row">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.12.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.58 2.81.7A2 2 0 0 1 22 16.92z"/></svg>
            <span>${escaparHTML(cli.whatsapp || 'WhatsApp não informado')}</span>
          </div>
        </div>
        <div class="client-card__footer">
          <span class="client-card__count">${qtd} ${qtd === 1 ? 'contrato' : 'contratos'}</span>
          <button type="button" class="link-btn" data-filter-client="${cli.id}">
            <span>Ver contratos</span>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 5l7 7-7 7"/></svg>
          </button>
        </div>
      </article>
    `;
  }).join('');
}

function renderizarPendentes() {
  const container = document.getElementById('lista-pendentes');
  if (!container) return;

  document.querySelectorAll('#filtros-pendentes .filter-pill').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.pendingFilter === filtros.pendentes);
  });

  const pendentes = estado.contratos
    .filter((c) => !c.arquivado && (c.status === 'aguardando_admin' || c.status === 'aguardando_cliente'))
    .filter((c) => filtros.pendentes === 'todas' || c.status === filtros.pendentes)
    .sort((a, b) => (b.ultimaAtualizacao || '').localeCompare(a.ultimaAtualizacao || ''));

  if (!pendentes.length) {
    container.innerHTML = `<div class="panel"><div class="empty-state"><p class="empty-state__title">Nenhuma assinatura pendente neste filtro</p><p class="empty-state__text">Importe um novo PDF ou alterne o filtro acima.</p></div></div>`;
    return;
  }

  container.innerHTML = pendentes.map((ctr) => {
    const cli = obterClientePorId(ctr.clienteId);
    const acaoPrincipal = ctr.status === 'aguardando_admin'
      ? `<button type="button" class="btn btn--primary btn--sm" data-sim-admin-sign="${ctr.id}">Assinar como admin (sim.)</button>`
      : `<button type="button" class="btn btn--secondary btn--sm" data-open-send="${ctr.id}">Reenviar link</button>
         <button type="button" class="btn btn--primary btn--sm" data-sim-client-sign="${ctr.id}">Simular assinatura do cliente</button>`;

    return `
      <article class="pending-card">
        <div class="pending-card__info">
          <h3 class="pending-card__title">${escaparHTML(ctr.titulo)}</h3>
          <div class="pending-card__meta">
            <span>${escaparHTML(ctr.codigo)}</span>
            <span>${escaparHTML(cli ? (cli.empresa || cli.nome) : 'Cliente')}</span>
            <span>Envio: ${formatarDataCurta(ctr.enviadoEm)}</span>
            <span>Atualizado: ${formatarDataHora(ctr.ultimaAtualizacao)}</span>
            ${renderizarBadgeStatus(ctr.status)}
          </div>
          ${renderizarResumoSignatarios(ctr)}
        </div>
        <div class="pending-card__actions">
          <button type="button" class="btn btn--ghost btn--sm" data-view-contract="${ctr.id}">Visualizar</button>
          ${acaoPrincipal}
        </div>
      </article>
    `;
  }).join('');
}

/**
 * renderizarBiblioteca()
 * 1. O que faz: exibe a Biblioteca de documentos separada em 3 categorias:
 *    PDF original, PDF final assinado e Evidências de assinatura.
 * 2. Quando é executada: em renderizarTudo(), na troca de aba e na busca.
 * 3. Quais dados recebe: nenhum.
 * 4. O que modifica: #library-stats e #tabela-biblioteca-body.
 */
function renderizarBiblioteca() {
  const statsEl = document.getElementById('library-stats');
  const tbody = document.getElementById('tabela-biblioteca-body');
  if (!statsEl || !tbody) return;

  const originais = estado.contratos.filter((c) => c.documento?.original);
  const modificados = estado.contratos.filter((c) => c.documento?.modified);
  const finais = estado.contratos.filter((c) => c.documento?.final);
  const evidencias = estado.contratos.filter((c) => c.documento?.evidencias);

  statsEl.innerHTML = [
    { key: 'original', label: 'PDF original', hint: 'Arquivos enviados por você', count: originais.length },
    { key: 'modified', label: 'PDF modificado', hint: 'Cópias editadas preservando o original', count: modificados.length },
    { key: 'final', label: 'PDF final assinado', hint: 'Versão concluída (simulada)', count: finais.length },
    { key: 'evidencias', label: 'Evidências de assinatura', hint: 'Relatórios do provedor (sim.)', count: evidencias.length }
  ].map((cat) => `
    <button type="button" class="lib-stat-card ${filtros.bibliotecaCategoria === cat.key ? 'is-active' : ''}" data-doc-category="${cat.key}">
      <div>
        <span class="lib-stat-card__label">${cat.label}</span>
        <span class="lib-stat-card__hint">${cat.hint}</span>
      </div>
      <span class="lib-stat-card__num">${cat.count}</span>
    </button>
  `).join('');

  document.querySelectorAll('#filtros-biblioteca .filter-pill').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.docCategory === filtros.bibliotecaCategoria);
  });

  const termo = filtros.buscaBiblioteca.trim().toLowerCase();
  const base = filtros.bibliotecaCategoria === 'original'
    ? originais
    : filtros.bibliotecaCategoria === 'modified'
      ? modificados
      : filtros.bibliotecaCategoria === 'final'
      ? finais
      : evidencias;

  const lista = base.filter((ctr) => {
    if (!termo) return true;
    const cli = obterClientePorId(ctr.clienteId);
    const nomeArq = ctr.documento?.[filtros.bibliotecaCategoria]?.nome || '';
    return `${nomeArq} ${ctr.titulo} ${ctr.codigo} ${cli?.nome || ''} ${cli?.empresa || ''}`.toLowerCase().includes(termo);
  });

  if (!lista.length) {
    tbody.innerHTML = `<tr><td colspan="6"><div class="empty-state"><p class="empty-state__title">Nenhum documento nesta categoria</p><p class="empty-state__text">PDFs finais e evidências aparecem separados aqui após a conclusão dos contratos.</p></div></td></tr>`;
    return;
  }

  tbody.innerHTML = lista.map((ctr) => {
    const cli = obterClientePorId(ctr.clienteId);
    const doc = ctr.documento[filtros.bibliotecaCategoria];
    const origemLabel = filtros.bibliotecaCategoria === 'original'
      ? (doc.origem === 'upload' ? 'Upload do usuário' : 'Original (exemplo)')
      : filtros.bibliotecaCategoria === 'modified' ? 'Edição local'
        : 'Provedor (simulado)';
    const acoes = filtros.bibliotecaCategoria === 'evidencias'
      ? `<button type="button" class="btn btn--secondary btn--sm" data-view-evidence="${ctr.id}">Ver JSON</button>
         <button type="button" class="btn btn--ghost btn--sm" data-download-evidence="${ctr.id}">Baixar</button>`
      : `<button type="button" class="btn btn--ghost btn--sm" ${(ctr.status === 'rascunho' || ctr.status === 'aguardando_admin') && !ctr.signatarios?.admin?.assinadoEm && ctr.documento?.original?.origem === 'upload' ? `data-open-editor="${ctr.id}"` : `data-view-contract="${ctr.id}"`}>Abrir documento</button>
         <button type="button" class="btn btn--secondary btn--sm" data-download-pdf="${ctr.id}" data-pdf-type="${filtros.bibliotecaCategoria}">Baixar PDF</button>`;

    return `
      <tr>
        <td>
          <div class="contract-cell">
            <span class="contract-cell__title">${escaparHTML(doc.nome)}</span>
            <span class="contract-cell__code">${doc.tamanhoBytes ? formatarTamanhoArquivo(doc.tamanhoBytes) : 'Registro JSON'}${ctr.documento.original?.paginas && filtros.bibliotecaCategoria !== 'evidencias' ? ` • ${ctr.documento.original.paginas} pág.` : ''}</span>
          </div>
        </td>
        <td>${escaparHTML(ctr.titulo)}<br><span class="contract-cell__code">${escaparHTML(ctr.codigo)}</span></td>
        <td>${escaparHTML(cli ? (cli.empresa || cli.nome) : 'Cliente')}</td>
        <td class="cell-date">${formatarDataCurta(doc.criadoEm)}</td>
        <td><span class="badge badge--neutral">${origemLabel}</span></td>
        <td class="td-action"><div class="td-actions-group">${acoes}</div></td>
      </tr>
    `;
  }).join('');
}

function renderizarArquivo() {
  const tbody = document.getElementById('tabela-arquivo-body');
  if (!tbody) return;

  const arquivados = estado.contratos.filter((c) => c.arquivado);
  if (!arquivados.length) {
    tbody.innerHTML = `<tr><td colspan="5"><div class="empty-state"><p class="empty-state__title">Arquivo vazio</p><p class="empty-state__text">Contratos arquivados aparecem organizados aqui.</p></div></td></tr>`;
    return;
  }

  tbody.innerHTML = arquivados.map((ctr) => {
    const cli = obterClientePorId(ctr.clienteId);
    return `
      <tr>
        <td>
          <div class="contract-cell">
            <span class="contract-cell__title">${escaparHTML(ctr.titulo)}</span>
            <span class="contract-cell__code">${escaparHTML(ctr.codigo)} • ${escaparHTML(ctr.documento?.original?.nome || '')}</span>
          </div>
        </td>
        <td>${escaparHTML(cli ? (cli.empresa || cli.nome) : 'Cliente')}</td>
        <td class="cell-date">${formatarDataCurta(ctr.enviadoEm)}</td>
        <td>${renderizarBadgeStatus(ctr.status)}</td>
        <td class="td-action">
          <div class="td-actions-group">
            <button type="button" class="btn btn--ghost btn--sm" data-view-contract="${ctr.id}">Visualizar</button>
            <button type="button" class="btn btn--secondary btn--sm" data-restore-contract="${ctr.id}">Restaurar</button>
          </div>
        </td>
      </tr>
    `;
  }).join('');
}

function renderizarTudo() {
  renderizarCabecalhoEPerfil();
  aplicarPreferencias();
  renderizarIndicadores();
  renderizarTabelaRecentes();
  renderizarTabelaContratos();
  renderizarClientes();
  renderizarPendentes();
  renderizarBiblioteca();
  renderizarArquivo();
}

/* ==========================================================================
   3. WIZARD "NOVO CONTRATO" (4 ETAPAS)
   ========================================================================== */

function abrirModal(modalId) {
  const modal = document.getElementById(modalId);
  if (!modal) return;
  modal.hidden = false;
  document.body.classList.add('modal-open');
}

/**
 * montarIframePdf(containerId, url, titulo, alto)
 * 1. O que faz: cria um <iframe> dinamicamente dentro de um container para
 *    exibir o PDF e remove o antigo.
 *    (Destruir o <iframe> ao ocultar evita um bug de camada visual do leitor
 *    nativo de PDF em navegadores Chromium/Electron.)
 * 2. Quando é executada: ao mostrar a prévia na Etapa 1 e na Etapa 3.
 * 3. Quais dados recebe: containerId, url, titulo e alto (boolean).
 * 4. O que modifica: substitui o conteúdo de containerId.
 */
function montarIframePdf(containerId, url, titulo, alto = false) {
  const slot = document.getElementById(containerId);
  if (!slot) return;
  slot.innerHTML = '';
  if (!url) return;

  const iframe = document.createElement('iframe');
  iframe.className = alto ? 'pdf-iframe pdf-iframe--tall' : 'pdf-iframe';
  iframe.title = titulo || 'Pré-visualização do PDF';
  iframe.src = url;
  slot.appendChild(iframe);
}

/**
 * limparIframesPdf(escopo)
 * 1. O que faz: remove completamente os <iframe> de PDF de um container/modal
 *    para liberar a camada nativa do navegador ao fechar ou trocar de etapa.
 * 2. Quando é executada: ao fechar modais, trocar etapas do wizard ou remover PDF.
 * 3. Quais dados recebe: escopo (Element ou Document).
 * 4. O que modifica: esvazia slots e remove <iframe> com src blob:.
 */
function limparIframesPdf(escopo = document) {
  escopo.querySelectorAll('.pdf-iframe-slot').forEach((slot) => {
    slot.innerHTML = '';
  });
  escopo.querySelectorAll('iframe.pdf-iframe').forEach((iframe) => {
    iframe.src = 'about:blank';
    iframe.remove();
  });
}

function fecharModal(modalId) {
  const modal = document.getElementById(modalId);
  if (!modal) return;
  limparIframesPdf(modal);
  if ((modalId === 'modal-editor-documento' || modalId === 'modal-novo-contrato') && wizard.arquivoUrl) {
    URL.revokeObjectURL(wizard.arquivoUrl);
    wizard.arquivoUrl = null;
  }
  if (modalId === 'modal-editor-documento') {
    wizard.observerMiniaturas?.disconnect();
    wizard.documentoPdfJs?.cleanup();
    wizard.documentoPdfJs = null;
    wizard.tarefaRenderPdf?.cancel();
    wizard.tarefaRenderPdf = null;
  }
  modal.hidden = true;
  if (!document.querySelector('.modal-backdrop:not([hidden])')) {
    document.body.classList.remove('modal-open');
  }
}

function fecharTodosModais() {
  document.querySelectorAll('.modal-backdrop').forEach((m) => {
    limparIframesPdf(m);
    m.hidden = true;
  });
  if (wizard.arquivoUrl) URL.revokeObjectURL(wizard.arquivoUrl);
  wizard.arquivoUrl = null;
  wizard.observerMiniaturas?.disconnect();
  wizard.documentoPdfJs?.cleanup();
  wizard.documentoPdfJs = null;
  wizard.tarefaRenderPdf?.cancel();
  wizard.tarefaRenderPdf = null;
  document.body.classList.remove('modal-open');
}

function abrirWizardNovoContrato() {
  if (wizard.arquivoUrl) URL.revokeObjectURL(wizard.arquivoUrl);
  wizard = criarEstadoInicialWizard();

  document.getElementById('titulo-modal-wizard').textContent = 'Importar contrato PDF';
  document.getElementById('erro-wizard-pdf').textContent = '';
  document.getElementById('erro-wizard-titulo').textContent = '';
  document.getElementById('erro-wizard-cliente-select').textContent = '';
  document.getElementById('erro-wizard-cliente-novo').textContent = '';
  document.getElementById('input-arquivo-pdf').value = '';
  document.getElementById('wizard-titulo').value = '';
  document.getElementById('wizard-observacoes').value = '';
  document.getElementById('wizard-paginas').value = '1';
  document.getElementById('wizard-provedor').value = wizard.provedor;
  document.getElementById('wizard-canal-whatsapp').checked = true;
  document.getElementById('wizard-canal-email').checked = true;

  ['wiz-cli-nome', 'wiz-cli-empresa', 'wiz-cli-email', 'wiz-cli-whatsapp', 'wiz-cli-cpfcnpj', 'wiz-cli-cargo'].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.value = '';
  });

  atualizarUIWizardArquivo();
  popularSelectClientesWizard();
  alternarModoClienteWizard(estado.clientes.length ? 'existente' : 'novo');
  irParaEtapaWizard(1);
  abrirModal('modal-novo-contrato');
}

/**
 * processarUploadPdf(arquivo)
 * 1. O que faz: valida o arquivo PDF selecionado ou solto na dropzone, cria URL
 *    temporária para preview, estima páginas e calcula SHA-256 local.
 * 2. Quando é executada: eventos change (input file) e drop (arrastar e soltar).
 * 3. Quais dados recebe: arquivo (File).
 * 4. O que modifica: estado wizard e UI da Etapa 1.
 */
async function processarUploadPdf(arquivo) {
  const erroEl = document.getElementById('erro-wizard-pdf');
  erroEl.textContent = '';

  const validacao = validarArquivoPdf(arquivo);
  if (!validacao.valido) {
    erroEl.textContent = validacao.erro;
    return;
  }

  if (wizard.arquivoUrl) URL.revokeObjectURL(wizard.arquivoUrl);

  wizard.arquivoBlob = arquivo;
  wizard.arquivoUrl = URL.createObjectURL(arquivo);
  wizard.nomeArquivo = arquivo.name;
  wizard.tamanhoBytes = arquivo.size;
  wizard.sha256 = 'Calculando...';

  if (!wizard.titulo) {
    wizard.titulo = arquivo.name.replace(/\.pdf$/i, '').replace(/[-_]+/g, ' ').trim();
    document.getElementById('wizard-titulo').value = wizard.titulo;
  }

  wizard.paginas = await estimarPaginasPdf(arquivo);
  wizard.paginaAtual = 1;
  wizard.documentoPdfJs = null;
  wizard.posicoes = [];
  wizard.textosPdf = [];
  wizard.elementoSelecionadoId = null;
  wizard.pdfModificadoBlob = null;
  wizard.pdfModificadoSalvo = false;
  document.getElementById('wizard-paginas').value = String(wizard.paginas);

  atualizarUIWizardArquivo();

  const hash = await calcularHashSHA256(arquivo);
  wizard.sha256 = hash;
  const hashEl = document.getElementById('wizard-pdf-hash');
  if (hashEl) hashEl.textContent = `SHA-256: ${hash}`;
}

function atualizarUIWizardArquivo() {
  const dropzone = document.getElementById('pdf-dropzone');
  const loaded = document.getElementById('wizard-pdf-loaded');
  const temArquivo = Boolean(wizard.arquivoUrl);

  dropzone.hidden = temArquivo;
  loaded.hidden = !temArquivo;

  if (!temArquivo) {
    limparIframesPdf(document.getElementById('modal-novo-contrato'));
    return;
  }

  document.getElementById('wizard-pdf-nome').textContent = wizard.nomeArquivo;
  document.getElementById('wizard-pdf-meta').textContent =
    `${formatarTamanhoArquivo(wizard.tamanhoBytes)} • ${wizard.paginas} ${wizard.paginas === 1 ? 'página' : 'páginas'}`;
  document.getElementById('wizard-pdf-hash').textContent = `SHA-256: ${wizard.sha256}`;

  if (wizard.etapa === 1) {
    montarIframePdf('wizard-pdf-iframe-slot', `${wizard.arquivoUrl}#page=1`, 'Pré-visualização do contrato PDF selecionado');
  }
  document.getElementById('wizard-pdf-open-tab').href = wizard.arquivoUrl;
}

function popularSelectClientesWizard() {
  const select = document.getElementById('wizard-select-cliente');
  if (!select) return;
  if (!estado.clientes.length) {
    select.innerHTML = '<option value="">Nenhum cliente cadastrado</option>';
    renderizarResumoClienteWizard();
    return;
  }
  select.innerHTML = estado.clientes.map(
    (c) => `<option value="${c.id}">${escaparHTML(c.empresa ? `${c.empresa} (${c.nome})` : c.nome)}</option>`
  ).join('');
  if (wizard.clienteId && estado.clientes.some((c) => c.id === wizard.clienteId)) {
    select.value = wizard.clienteId;
  } else {
    wizard.clienteId = estado.clientes[0].id;
    select.value = wizard.clienteId;
  }
  renderizarResumoClienteWizard();
}

function renderizarResumoClienteWizard() {
  const box = document.getElementById('wizard-cliente-resumo');
  if (!box) return;
  const cli = obterClientePorId(wizard.clienteId);
  if (!cli) {
    box.innerHTML = '<p style="margin:0;color:var(--text-secondary);">Cadastre um novo cliente para continuar.</p>';
    return;
  }
  box.innerHTML = `
    <div class="detail-grid" style="margin-bottom:0;">
      <div class="detail-item"><span class="detail-item__label">Nome completo</span><div class="detail-item__value">${escaparHTML(cli.nome)}</div></div>
      <div class="detail-item"><span class="detail-item__label">Empresa</span><div class="detail-item__value">${escaparHTML(cli.empresa || '—')}</div></div>
      <div class="detail-item"><span class="detail-item__label">E-mail</span><div class="detail-item__value">${escaparHTML(cli.email)}</div></div>
      <div class="detail-item"><span class="detail-item__label">WhatsApp</span><div class="detail-item__value">${escaparHTML(cli.whatsapp || '—')}</div></div>
      <div class="detail-item"><span class="detail-item__label">CPF / CNPJ</span><div class="detail-item__value">${escaparHTML(cli.cpfCnpj || 'Não informado')}</div></div>
      <div class="detail-item"><span class="detail-item__label">Cargo</span><div class="detail-item__value">${escaparHTML(cli.cargo || '—')}</div></div>
    </div>
  `;
}

function alternarModoClienteWizard(modo) {
  wizard.modoCliente = modo;
  document.querySelectorAll('[data-client-mode]').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.clientMode === modo);
  });
  document.getElementById('wizard-cliente-existente').hidden = modo !== 'existente';
  document.getElementById('wizard-cliente-novo').hidden = modo !== 'novo';
  document.getElementById('erro-wizard-cliente-select').textContent = '';
  document.getElementById('erro-wizard-cliente-novo').textContent = '';
}

function obterClienteSelecionadoWizard() {
  if (wizard.modoCliente === 'novo') {
    return {
      nome: document.getElementById('wiz-cli-nome').value.trim(),
      empresa: document.getElementById('wiz-cli-empresa').value.trim(),
      email: document.getElementById('wiz-cli-email').value.trim(),
      whatsapp: document.getElementById('wiz-cli-whatsapp').value.trim(),
      cpfCnpj: document.getElementById('wiz-cli-cpfcnpj').value.trim(),
      cargo: document.getElementById('wiz-cli-cargo').value.trim()
    };
  }
  return obterClientePorId(wizard.clienteId);
}

function obterNomeSignatario(signatario) {
  if (signatario === 'admin') return estado.perfil.nome || 'Administrador';
  return obterClienteSelecionadoWizard()?.nome || 'Cliente';
}

function obterTextoCampoVariavel(chave) {
  const cliente = obterClienteSelecionadoWizard() || {};
  const campos = wizard.camposContrato || {};
  const valores = {
    cliente: campos.nomeContratante || cliente.nome || '',
    empresa: cliente.empresa || '',
    administrador: estado.perfil.nome || '',
    titulo: wizard.titulo || document.getElementById('wizard-titulo')?.value || '',
    codigo: 'Gerado ao criar o contrato',
    cpfCnpj: campos.cpfCnpj || cliente.cpfCnpj || '',
    prazo: campos.prazo || '',
    valor: campos.valor || '',
    data: campos.data || new Date().toLocaleDateString('pt-BR'),
    outrasInformacoes: campos.outrasInformacoes || ''
  };
  return valores[chave] || '';
}

function renderizarMarcadoresPdf() {
  const overlay = document.getElementById('prep-pdf-overlay');
  if (!overlay) return;
  overlay.replaceChildren();
  overlay.classList.toggle('is-signature-tool', wizard.ferramentaEditor === 'signature');
  overlay.classList.toggle('is-text-tool', wizard.ferramentaEditor === 'text');
  overlay.classList.toggle('is-field-tool', wizard.ferramentaEditor === 'field');

  const desenharMarcador = (item, tipo) => {
    if (Number(item.pagina) !== wizard.paginaAtual) return;
    const marcador = document.createElement('div');
    marcador.className = `pdf-editor-marker pdf-editor-marker--${tipo}${item.signatario === 'cliente' ? ' is-client' : ''}`;
    marcador.dataset.editorMarker = item.id;
    marcador.dataset.markerKind = tipo;
    marcador.style.left = `${item.x * 100}%`;
    marcador.style.top = `${item.y * 100}%`;
    marcador.style.width = `${item.largura * 100}%`;
    marcador.style.height = `${item.altura * 100}%`;
    if (tipo === 'signature') {
      marcador.textContent = `${item.signatario === 'admin' ? '1º' : '2º'} ${obterNomeSignatario(item.signatario)}`;
    } else {
      marcador.style.fontSize = `${Math.max(7, (Number(item.tamanhoFonte) || 12) * (wizard.escalaEditor || 1))}px`;
      const entradaTexto = document.createElement('textarea');
      entradaTexto.className = 'pdf-editor-text-input';
      entradaTexto.dataset.editorText = item.id;
      entradaTexto.setAttribute('aria-label', 'Texto incorporado ao PDF');
      entradaTexto.value = item.texto || '';
      entradaTexto.addEventListener('input', () => {
        item.texto = entradaTexto.value;
        if (item.campo) wizard.camposContrato[item.campo] = item.texto;
        wizard.pdfModificadoSalvo = false;
        const status = document.getElementById('editor-save-status');
        if (status) status.textContent = 'Há alterações ainda não salvas.';
        if (wizard.elementoSelecionadoId === item.id) {
          document.getElementById('editor-texto-conteudo').value = item.texto;
        }
      });
      marcador.appendChild(entradaTexto);
    }
    if (wizard.elementoSelecionadoId === item.id) {
      marcador.classList.add('is-selected');
      if (tipo === 'text') {
        const mover = document.createElement('span');
        mover.className = 'pdf-editor-move-handle';
        mover.setAttribute('aria-label', 'Mover texto');
        marcador.appendChild(mover);
      }
      const alca = document.createElement('span');
      alca.className = 'pdf-editor-resize-handle';
      alca.setAttribute('aria-label', 'Redimensionar elemento');
      marcador.appendChild(alca);
    }
    overlay.appendChild(marcador);
  };

  wizard.posicoes.forEach((item) => desenharMarcador(item, 'signature'));
  wizard.textosPdf.forEach((item) => desenharMarcador(item, 'text'));
  if (wizard.gestoEditor?.tipo === 'draw') {
    const gesto = wizard.gestoEditor;
    const rascunho = document.createElement('div');
    rascunho.className = 'pdf-editor-marker pdf-editor-marker--signature';
    rascunho.style.left = `${Math.min(gesto.inicio.x, gesto.atual.x) * 100}%`;
    rascunho.style.top = `${Math.min(gesto.inicio.y, gesto.atual.y) * 100}%`;
    rascunho.style.width = `${Math.abs(gesto.atual.x - gesto.inicio.x) * 100}%`;
    rascunho.style.height = `${Math.abs(gesto.atual.y - gesto.inicio.y) * 100}%`;
    rascunho.style.pointerEvents = 'none';
    overlay.appendChild(rascunho);
  }
}

function atualizarSelecaoEditor(redesenhar = true) {
  const item = wizard.textosPdf.find((texto) => texto.id === wizard.elementoSelecionadoId);
  const campoTexto = document.getElementById('editor-texto-conteudo');
  const tamanhoFonte = document.getElementById('editor-tamanho-fonte');
  const excluir = document.getElementById('btn-editor-excluir');
  if (campoTexto) {
    campoTexto.disabled = !item;
    campoTexto.value = item?.texto || '';
  }
  if (tamanhoFonte) {
    tamanhoFonte.disabled = !item;
    tamanhoFonte.value = String(item?.tamanhoFonte || 12);
  }
  if (excluir) excluir.disabled = !wizard.elementoSelecionadoId;
  if (redesenhar) renderizarMarcadoresPdf();
}

function atualizarControlesZoom(escala) {
  const info = document.getElementById('pdf-zoom-info');
  if (!info) return;
  info.textContent = wizard.modoAjuste === 'width'
    ? 'Ajustar largura'
    : wizard.modoAjuste === 'page' ? 'Ajustar página' : `${Math.round(escala * 100)}%`;
}

async function renderizarMiniaturaPdf(botao) {
  if (!wizard.documentoPdfJs || botao.dataset.ready === 'true') return;
  const numeroPagina = Number(botao.dataset.pdfPage);
  const canvas = botao.querySelector('canvas');
  if (!canvas) return;
  try {
    const pagina = await wizard.documentoPdfJs.getPage(numeroPagina);
    const base = pagina.getViewport({ scale: 1 });
    const escala = Math.min(72 / base.width, 94 / base.height);
    const viewport = pagina.getViewport({ scale: escala });
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    await pagina.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
    botao.dataset.ready = 'true';
  } catch (erro) {
    mostrarToast(`Não foi possível gerar a miniatura da página ${numeroPagina}: ${erro.message}`, 'error');
  }
}

function renderizarMiniaturasPdf() {
  const lista = document.getElementById('pdf-page-thumbnails');
  if (!lista || !wizard.documentoPdfJs) return;
  if (wizard.observerMiniaturas) wizard.observerMiniaturas.disconnect();
  lista.replaceChildren();
  for (let numero = 1; numero <= wizard.documentoPdfJs.numPages; numero += 1) {
    const botao = document.createElement('button');
    botao.type = 'button';
    botao.className = 'pdf-page-thumbnail';
    botao.dataset.pdfPage = String(numero);
    botao.setAttribute('aria-label', `Ir para a página ${numero}`);
    const canvas = document.createElement('canvas');
    const legenda = document.createElement('span');
    legenda.textContent = String(numero);
    botao.append(canvas, legenda);
    lista.appendChild(botao);
  }

  if ('IntersectionObserver' in window) {
    wizard.observerMiniaturas = new IntersectionObserver((entradas) => {
      entradas.forEach((entrada) => {
        if (entrada.isIntersecting) renderizarMiniaturaPdf(entrada.target);
      });
    }, { root: lista, rootMargin: '100px', threshold: 0.01 });
    lista.querySelectorAll('.pdf-page-thumbnail').forEach((botao) => wizard.observerMiniaturas.observe(botao));
  } else {
    lista.querySelectorAll('.pdf-page-thumbnail').forEach((botao) => renderizarMiniaturaPdf(botao));
  }
  atualizarMiniaturaAtiva();
}

function atualizarMiniaturaAtiva() {
  document.querySelectorAll('.pdf-page-thumbnail').forEach((botao) => {
    const ativo = Number(botao.dataset.pdfPage) === wizard.paginaAtual;
    botao.classList.toggle('is-active', ativo);
    if (ativo) botao.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  });
}

async function renderizarPaginaPdfEditor() {
  const canvas = document.getElementById('prep-pdf-canvas');
  const stage = document.getElementById('pdf-editor-stage');
  const paginaEl = document.getElementById('pdf-editor-page');
  const overlay = document.getElementById('prep-pdf-overlay');
  if (!canvas || !stage || !wizard.arquivoBlob || !window.pdfjsLib) return;
  if (wizard.tarefaRenderPdf) {
    wizard.tarefaRenderPdf.cancel();
    wizard.tarefaRenderPdf = null;
  }

  if (!wizard.documentoPdfJs) {
    const dados = await wizard.arquivoBlob.arrayBuffer();
    wizard.documentoPdfJs = await window.pdfjsLib.getDocument({ data: dados }).promise;
    wizard.paginas = wizard.documentoPdfJs.numPages;
    const campoPaginas = document.getElementById('wizard-paginas');
    if (campoPaginas) campoPaginas.value = String(wizard.paginas);
    const metadados = document.getElementById('wizard-pdf-meta');
    if (metadados) metadados.textContent =
      `${formatarTamanhoArquivo(wizard.tamanhoBytes)} • ${wizard.paginas} ${wizard.paginas === 1 ? 'página' : 'páginas'}`;
    renderizarMiniaturasPdf();
  }
  wizard.paginaAtual = Math.min(wizard.paginaAtual, wizard.documentoPdfJs.numPages);
  const pagina = await wizard.documentoPdfJs.getPage(wizard.paginaAtual);
  const viewportBase = pagina.getViewport({ scale: 1 });
  const escalaLargura = Math.max(0.1, (stage.clientWidth - 36) / viewportBase.width);
  const escalaPagina = Math.max(0.1, Math.min(escalaLargura, (stage.clientHeight - 36) / viewportBase.height));
  const escala = wizard.modoAjuste === 'width'
    ? escalaLargura
    : wizard.modoAjuste === 'page' ? escalaPagina : Math.max(0.25, Math.min(3, wizard.zoom));
  atualizarControlesZoom(escala);
  const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
  const viewport = pagina.getViewport({ scale: escala * pixelRatio });
  const dimensoesCss = pagina.getViewport({ scale: escala });

  paginaEl.style.width = `${dimensoesCss.width}px`;
  paginaEl.style.height = `${dimensoesCss.height}px`;
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  canvas.style.width = `${dimensoesCss.width}px`;
  canvas.style.height = `${dimensoesCss.height}px`;
  overlay.style.width = `${dimensoesCss.width}px`;
  overlay.style.height = `${dimensoesCss.height}px`;
  wizard.escalaEditor = escala;

  const tarefa = pagina.render({ canvasContext: canvas.getContext('2d'), viewport });
  wizard.tarefaRenderPdf = tarefa;
  try {
    await tarefa.promise;
  } catch (erro) {
    if (erro.name === 'RenderingCancelledException') return;
    throw erro;
  } finally {
    if (wizard.tarefaRenderPdf === tarefa) wizard.tarefaRenderPdf = null;
  }
  document.getElementById('prep-pagina-info').textContent =
    `Página ${wizard.paginaAtual} de ${wizard.documentoPdfJs.numPages}`;
  atualizarMiniaturaAtiva();
  renderizarMarcadoresPdf();
}

function atualizarListaPosicoes() {
  const lista = document.getElementById('prep-posicoes-lista');
  if (!lista) return;
  if (!wizard.posicoes.length) {
    lista.innerHTML = '<li class="position-item"><span>Desenhe as áreas diretamente na página do PDF.</span></li>';
    return;
  }
  lista.innerHTML = wizard.posicoes.map((pos) => `
    <li class="position-item">
      <button type="button" class="position-item__goto" data-goto-pos="${escaparHTML(pos.id)}">
        <strong>${pos.signatario === 'admin' ? '1º Administrador' : '2º Cliente'} — Pág. ${pos.pagina}</strong>
        <span>Área de assinatura preparada</span>
      </button>
      <button type="button" class="btn btn--ghost btn--sm" data-remove-pos="${escaparHTML(pos.id)}" aria-label="Remover área">Excluir</button>
    </li>
  `).join('');
}

async function renderizarEtapaPreparacao() {
  const cli = obterClienteSelecionadoWizard();
  const maxPag = Math.max(1, Number(wizard.paginas) || 1);
  if (wizard.paginaAtual > maxPag) wizard.paginaAtual = maxPag;

  const paginaInput = document.getElementById('prep-pos-pagina');
  if (paginaInput) paginaInput.value = String(wizard.paginaAtual);
  const linkPdf = document.getElementById('prep-pdf-open-tab');
  if (linkPdf && wizard.arquivoUrl) linkPdf.href = `${wizard.arquivoUrl}#page=${wizard.paginaAtual}`;
  document.getElementById('editor-documento-titulo').textContent = wizard.titulo || wizard.nomeArquivo;
  document.getElementById('btn-editor-abrir-pdf').disabled = !wizard.arquivoUrl;
  document.getElementById('btn-editor-abrir-pdf').onclick = () => {
    if (wizard.arquivoUrl) window.open(wizard.arquivoUrl, '_blank', 'noopener');
  };
  const campos = wizard.camposContrato || {};
  document.querySelectorAll('[data-contract-field]').forEach((input) => {
    const chave = input.dataset.contractField;
    input.value = chave === 'titulo' ? wizard.titulo : (campos[chave] || '');
  });
  document.getElementById('editor-documento-status').textContent = wizard.pdfModificadoBlob
    ? 'Cópia modificada recuperada do armazenamento local'
    : 'PDF original preservado';
  document.getElementById('prep-signatarios-lista').innerHTML = `
    <div class="signer-pill-card">
      <span class="signer-pill-card__order">1</span>
      <div><strong>${escaparHTML(estado.perfil.nome)}</strong><small>Administrador • Assina primeiro</small></div>
    </div>
    <div class="signer-pill-card">
      <span class="signer-pill-card__order">2</span>
      <div><strong>${escaparHTML(cli?.nome || 'Cliente')}</strong><small>Cliente • Link individual sem conta</small></div>
    </div>
  `;
  atualizarListaPosicoes();
  atualizarSelecaoEditor();
  try {
    await renderizarPaginaPdfEditor();
  } catch (erro) {
    mostrarToast(`Não foi possível renderizar a página do PDF: ${erro.message}`, 'error');
  }
}

function renderizarEtapaRevisao() {
  const cli = obterClienteSelecionadoWizard();
  const container = document.getElementById('wizard-revisao-conteudo');

  container.innerHTML = `
    <div class="review-grid">
      <div class="review-card">
        <h3 class="review-card__title">Documento PDF</h3>
        <p><strong>${escaparHTML(wizard.titulo)}</strong></p>
        <p>Arquivo: ${escaparHTML(wizard.nomeArquivo)}</p>
        <p>${formatarTamanhoArquivo(wizard.tamanhoBytes)} • ${wizard.paginas} ${wizard.paginas === 1 ? 'página' : 'páginas'}</p>
      </div>
      <div class="review-card">
        <h3 class="review-card__title">Cliente (2º Signatário)</h3>
        <p><strong>${escaparHTML(cli?.nome || '')}</strong>${cli?.empresa ? ` — ${escaparHTML(cli.empresa)}` : ''}</p>
        <p>${escaparHTML(cli?.email || '')}</p>
        <p>WhatsApp: ${escaparHTML(cli?.whatsapp || '—')}</p>
      </div>
    </div>

    <div class="order-flow">
      <div class="order-step">
        <span class="order-step__num">PASSO 1</span>
        <strong>${escaparHTML(estado.perfil.nome)}</strong>
        <small>Você assina primeiro como administrador.</small>
      </div>
      <div class="order-step">
        <span class="order-step__num">PASSO 2</span>
        <strong>${escaparHTML(cli?.nome || 'Cliente')}</strong>
        <small>Recebe link individual sem precisar criar conta.</small>
      </div>
      <div class="order-step">
        <span class="order-step__num">PASSO 3</span>
        <strong>Conclusão</strong>
        <small>PDF final assinado + evidências do provedor.</small>
      </div>
    </div>

    <div class="notice-bar notice-bar--compact">
      <p>Depois de criar o registro, a edição do PDF, as informações e as áreas de assinatura ficarão juntas no editor da Biblioteca de documentos.</p>
    </div>
  `;
}

function irParaEtapaWizard(etapa) {
  // Remove iframes PDF antes de alternar etapas para evitar overlay nativo preso
  limparIframesPdf(document.getElementById('modal-novo-contrato'));
  wizard.etapa = etapa;
  document.querySelectorAll('.wizard-pane').forEach((pane) => {
    pane.classList.toggle('is-active', Number(pane.dataset.wizardPane) === etapa);
  });
  document.querySelectorAll('.wizard-step').forEach((step) => {
    const num = Number(step.dataset.wizardStep);
    step.classList.toggle('is-active', num === etapa);
    step.classList.toggle('is-done', num < etapa);
  });

  document.getElementById('btn-wizard-voltar').hidden = etapa === 1;
  const btnAvancar = document.getElementById('btn-wizard-avancar');
  btnAvancar.textContent = etapa === 3
    ? wizard.contratoEditandoId ? 'Salvar preparação' : 'Iniciar processo (simulado)'
    : 'Continuar';

  if (etapa === 1 && wizard.arquivoUrl) {
    montarIframePdf('wizard-pdf-iframe-slot', `${wizard.arquivoUrl}#page=1`, 'Pré-visualização do contrato PDF selecionado');
  }
  if (etapa === 3) renderizarEtapaRevisao();
}

function validarEtapaAtualWizard() {
  if (wizard.etapa === 1) {
    const erroPdf = document.getElementById('erro-wizard-pdf');
    const erroTitulo = document.getElementById('erro-wizard-titulo');
    erroPdf.textContent = '';
    erroTitulo.textContent = '';

    if (!wizard.arquivoBlob) {
      erroPdf.textContent = 'Envie um arquivo PDF existente para avançar.';
      return false;
    }
    const titulo = document.getElementById('wizard-titulo').value.trim();
    if (titulo.length < 3) {
      erroTitulo.textContent = 'Informe um título com pelo menos 3 caracteres.';
      return false;
    }
    wizard.titulo = titulo;
    wizard.paginas = Math.max(1, parseInt(document.getElementById('wizard-paginas').value, 10) || 1);
    wizard.observacoes = document.getElementById('wizard-observacoes').value.trim();
    return true;
  }

  if (wizard.etapa === 2) {
    if (wizard.modoCliente === 'existente') {
      const erro = document.getElementById('erro-wizard-cliente-select');
      erro.textContent = '';
      if (!wizard.clienteId || !obterClientePorId(wizard.clienteId)) {
        erro.textContent = 'Selecione um cliente cadastrado ou mude para "Cadastrar novo cliente".';
        return false;
      }
      return true;
    }

    const erro = document.getElementById('erro-wizard-cliente-novo');
    erro.textContent = '';
    const dados = obterClienteSelecionadoWizard();
    if (!dados.nome || !dados.email || !dados.email.includes('@') || !dados.whatsapp) {
      erro.textContent = 'Preencha nome completo, e-mail válido e WhatsApp do signatário.';
      return false;
    }
    wizard.novoCliente = dados;
    return true;
  }

  return true;
}

async function salvarPreparacaoContratoExistente() {
  const contrato = estado.contratos.find((item) => item.id === wizard.contratoEditandoId);
  if (!contrato) throw new Error('O contrato que estava sendo editado não foi encontrado.');

  wizard.titulo = document.getElementById('editor-info-titulo').value.trim() || wizard.titulo;

  wizard.textosPdf.forEach((item) => {
    if (!item.campo) return;
    const textoAtualizado = item.campo === 'codigo' ? contrato.codigo : obterTextoCampoVariavel(item.campo);
    if (item.texto !== textoAtualizado) {
      item.texto = textoAtualizado;
      wizard.pdfModificadoSalvo = false;
    }
  });
  if (!wizard.pdfModificadoSalvo) {
    wizard.pdfModificadoBlob = await gerarPdfModificadoBlob(wizard.arquivoBlob, wizard.textosPdf, {
      ...wizard.camposContrato,
      titulo: wizard.titulo,
      codigo: contrato.codigo
    });
  }

  const nomeModificado = wizard.nomeArquivo.replace(/\.pdf$/i, '') + '_modificado.pdf';

  // Fluxo real: Supabase Storage + PostgreSQL
  if (usuarioAtual && contrato.ownerId) {
    if (!wizard.pdfModificadoBlob) {
      wizard.pdfModificadoBlob = await gerarPdfModificadoBlob(wizard.arquivoBlob, wizard.textosPdf, {
        ...wizard.camposContrato,
        titulo: wizard.titulo,
        codigo: contrato.codigo
      });
    }
    await nexoDb.salvarPreparacao({
      ownerId: usuarioAtual.id,
      contrato,
      modifiedBlob: wizard.pdfModificadoBlob,
      nomeModificado,
      posicoes: wizard.posicoes,
      textos: wizard.textosPdf
    });
    if (wizard.titulo !== contrato.titulo || (wizard.camposContrato.outrasInformacoes || '') !== (contrato.observacoes || '')) {
      await nexoDb.atualizarContrato(contrato.id, {
        titulo: wizard.titulo,
        observacoes: wizard.camposContrato.outrasInformacoes || contrato.observacoes || ''
      });
    }
    salvarPdfEmMemoria(`${contrato.id}:modified`, wizard.pdfModificadoBlob, nomeModificado);
    await sincronizarWorkspaceSupabase(usuarioAtual);
    document.getElementById('editor-documento-titulo').textContent = wizard.titulo;
    document.getElementById('editor-save-status').textContent =
      `Salvo no Supabase Storage em ${formatarDataHora(new Date().toISOString())}. O PDF original continua preservado.`;
    mostrarToast(`Documento ${contrato.codigo} salvo na nuvem.`, 'success');
    return;
  }

  // Fallback local (sem sessão Supabase)
  const contratoAnterior = JSON.parse(JSON.stringify(contrato));
  const pdfAnterior = contrato.documento?.modified
    ? await obterPdfPersistente(`${contrato.id}:modified`)
    : null;

  contrato.titulo = wizard.titulo;
  contrato.camposContrato = { ...wizard.camposContrato };
  contrato.observacoes = wizard.camposContrato.outrasInformacoes || contrato.observacoes || '';
  if (wizard.pdfModificadoBlob) {
    await salvarPdfPersistente(`${contrato.id}:modified`, wizard.pdfModificadoBlob, nomeModificado);
    salvarPdfEmMemoria(`${contrato.id}:modified`, wizard.pdfModificadoBlob, nomeModificado);
    contrato.documento.modified = {
      nome: nomeModificado,
      tamanhoBytes: wizard.pdfModificadoBlob.size,
      paginas: wizard.paginas,
      criadoEm: new Date().toISOString(),
      origem: 'editor-local'
    };
  }

  contrato.posicoesAssinatura = JSON.parse(JSON.stringify(wizard.posicoes));
  contrato.textosPdf = JSON.parse(JSON.stringify(wizard.textosPdf));
  registrarEvento(contrato, 'preparacao', 'Documento e áreas de assinatura atualizados localmente.');
  if (!salvarEstado(estado)) {
    Object.assign(contrato, contratoAnterior);
    if (pdfAnterior) {
      await salvarPdfPersistente(`${contrato.id}:modified`, pdfAnterior.blob, pdfAnterior.nome);
      salvarPdfEmMemoria(`${contrato.id}:modified`, pdfAnterior.blob, pdfAnterior.nome);
    } else {
      await removerPdfPersistente(`${contrato.id}:modified`);
      removerPdfEmMemoria(`${contrato.id}:modified`);
    }
    throw new Error('Os dados da preparação não foram gravados; as alterações anteriores foram restauradas.');
  }
  renderizarTudo();
  document.getElementById('editor-documento-titulo').textContent = contrato.titulo;
  document.getElementById('editor-save-status').textContent =
    `Salvo no IndexedDB e nos dados locais em ${formatarDataHora(contrato.ultimaAtualizacao)}. O PDF original continua preservado.`;
  mostrarToast(`Documento ${contrato.codigo} salvo.`, 'success');
}

async function concluirWizardNovoContrato() {
  if (wizard.contratoEditandoId) {
    await salvarPreparacaoContratoExistente();
    return;
  }

  const provedorId = document.getElementById('wizard-provedor').value || 'nexo_propria';
  const canais = [];
  if (document.getElementById('wizard-canal-whatsapp').checked) canais.push('whatsapp');
  if (document.getElementById('wizard-canal-email').checked) canais.push('email');

  // Fluxo real: Supabase (cliente + código sequencial + Storage privado + signatários)
  if (usuarioAtual) {
    let cliente;
    if (wizard.modoCliente === 'novo') {
      cliente = await nexoDb.criarCliente(usuarioAtual.id, wizard.novoCliente);
    } else {
      cliente = obterClientePorId(wizard.clienteId);
    }
    if (!cliente) throw new Error('O cliente selecionado não está mais disponível.');

    const codigo = await nexoDb.proximoCodigoContrato();
    const idContrato = await nexoDb.criarContratoCompleto({
      ownerId: usuarioAtual.id,
      codigo,
      titulo: wizard.titulo,
      cliente,
      adminPerfil: estado.perfil,
      provedor: provedorId,
      observacoes: wizard.observacoes,
      canais,
      arquivoBlob: wizard.arquivoBlob,
      nomeArquivo: wizard.nomeArquivo,
      tamanhoBytes: wizard.tamanhoBytes,
      paginas: wizard.paginas,
      sha256: wizard.sha256
    });

    salvarPdfEmMemoria(`${idContrato}:original`, wizard.arquivoBlob, wizard.nomeArquivo);
    await sincronizarWorkspaceSupabase(usuarioAtual);
    fecharModal('modal-novo-contrato');
    mostrarToast(`Contrato ${codigo} salvo no Supabase como rascunho.`, 'success');
    await abrirEditorDocumento(idContrato);
    return;
  }

  // Fallback local (sem sessão Supabase)
  let cliente;
  if (wizard.modoCliente === 'novo') {
    cliente = {
      id: `cli-${Date.now()}`,
      ...wizard.novoCliente,
      segmento: wizard.novoCliente.cargo || 'Cliente'
    };
  } else {
    cliente = obterClientePorId(wizard.clienteId);
  }
  if (!cliente) throw new Error('O cliente selecionado não está mais disponível.');

  const agora = new Date().toISOString();
  const idContrato = `ctr-${Date.now()}`;
  const codigo = gerarProximoCodigo();
  const envelope = criarEnvelopeSimulado({ id: idContrato, codigo }, provedorId);
  wizard.camposContrato = {
    nomeContratante: wizard.camposContrato.nomeContratante || cliente.nome || '',
    cpfCnpj: wizard.camposContrato.cpfCnpj || cliente.cpfCnpj || '',
    empresa: cliente.empresa || '',
    administrador: 'NEXO',
    prazo: wizard.camposContrato.prazo || '',
    valor: wizard.camposContrato.valor || '',
    data: wizard.camposContrato.data || new Date().toLocaleDateString('pt-BR'),
    outrasInformacoes: wizard.camposContrato.outrasInformacoes || ''
  };
  await salvarPdfPersistente(`${idContrato}:original`, wizard.arquivoBlob, wizard.nomeArquivo);
  if (wizard.modoCliente === 'novo') estado.clientes.unshift(cliente);

  const novoContrato = {
    id: idContrato,
    codigo,
    titulo: wizard.titulo,
    clienteId: cliente.id,
    provedor: provedorId,
    status: 'aguardando_admin',
    arquivado: false,
    enviadoEm: agora,
    ultimaAtualizacao: agora,
    observacoes: wizard.observacoes,
    canaisEnvio: canais,
    documento: {
      original: {
        nome: wizard.nomeArquivo,
        tamanhoBytes: wizard.tamanhoBytes,
        paginas: wizard.paginas,
        sha256: wizard.sha256,
        origem: 'upload',
        criadoEm: agora
      },
      modified: null,
      final: null,
      evidencias: null
    },
    signatarios: {
      admin: {
        nome: estado.perfil.nome,
        email: estado.perfil.email,
        ordem: 1,
        status: 'pendente',
        assinadoEm: null
      },
      cliente: {
        nome: cliente.nome,
        email: cliente.email,
        whatsapp: cliente.whatsapp,
        cpfCnpj: cliente.cpfCnpj || '',
        ordem: 2,
        status: 'aguardando_ordem',
        assinadoEm: null
      }
    },
    posicoesAssinatura: [],
    textosPdf: [],
    camposContrato: wizard.camposContrato,
    envelope,
    eventos: [
      {
        id: `ev-${Date.now()}-1`,
        tipo: 'upload',
        descricao: `PDF original "${wizard.nomeArquivo}" (${formatarTamanhoArquivo(wizard.tamanhoBytes)}) importado.`,
        dataHora: agora
      },
      {
        id: `ev-${Date.now()}-2`,
        tipo: 'envelope',
        descricao: `Processo preparado para ${envelope.provedorNome} (simulação). Aguardando 1ª assinatura do administrador.`,
        dataHora: agora
      }
    ]
  };

  // Guarda o Blob PDF real em memória nesta sessão (vinculado a este contrato)
  salvarPdfEmMemoria(`${idContrato}:original`, wizard.arquivoBlob, wizard.nomeArquivo);

  estado.contratos.unshift(novoContrato);
  if (!salvarEstado(estado)) {
    estado.contratos = estado.contratos.filter((item) => item.id !== idContrato);
    if (wizard.modoCliente === 'novo') estado.clientes = estado.clientes.filter((item) => item.id !== cliente.id);
    try {
      await Promise.all([
        removerPdfPersistente(`${idContrato}:original`),
        removerPdfPersistente(`${idContrato}:modified`)
      ]);
    } catch (erro) {
      mostrarToast(`Não foi possível limpar os arquivos do contrato incompleto: ${erro.message}`, 'error');
    }
    throw new Error('Os dados do contrato não foram gravados no armazenamento local.');
  }
  renderizarTudo();
  fecharModal('modal-novo-contrato');
  mostrarToast(`Contrato ${codigo} criado. Aguardando sua assinatura (simulação).`, 'success');
  await abrirEditorDocumento(idContrato);
}

async function abrirEditorDocumento(contratoId) {
  const contrato = estado.contratos.find((item) => item.id === contratoId);
  const podeEditarStatus = contrato && (contrato.status === 'rascunho' || contrato.status === 'aguardando_admin');
  if (!contrato || !podeEditarStatus || contrato.signatarios?.admin?.assinadoEm) {
    mostrarToast('A edição fica disponível antes da primeira assinatura administrativa.', 'info');
    return;
  }

  try {
    let original = obterPdfEmMemoria(`${contratoId}:original`);
    if (!original && usuarioAtual && contrato.documento?.original?.storagePath) {
      const blob = await nexoStorage.baixarArquivo(contrato.documento.original.storagePath);
      const nome = contrato.documento.original.nome || 'documento.pdf';
      salvarPdfEmMemoria(`${contratoId}:original`, blob, nome);
      original = { blob, nome };
    }
    if (!original) original = await obterPdfPersistente(`${contratoId}:original`);
    if (!original) throw new Error('O PDF original não foi encontrado no armazenamento.');

    let modificacao = null;
    if (contrato.documento?.modified) {
      modificacao = obterPdfEmMemoria(`${contratoId}:modified`);
      if (!modificacao && usuarioAtual && contrato.documento.modified.storagePath) {
        const blob = await nexoStorage.baixarArquivo(contrato.documento.modified.storagePath);
        const nome = contrato.documento.modified.nome || 'modificado.pdf';
        salvarPdfEmMemoria(`${contratoId}:modified`, blob, nome);
        modificacao = { blob, nome };
      }
      if (!modificacao) modificacao = await obterPdfPersistente(`${contratoId}:modified`);
    }

    if (wizard.arquivoUrl) URL.revokeObjectURL(wizard.arquivoUrl);
    wizard = criarEstadoInicialWizard();
    wizard.contratoEditandoId = contratoId;
    wizard.arquivoBlob = original.blob;
    wizard.arquivoUrl = URL.createObjectURL(original.blob);
    wizard.nomeArquivo = original.nome;
    wizard.tamanhoBytes = original.blob.size;
    wizard.paginas = contrato.documento?.original?.paginas || 1;
    wizard.sha256 = contrato.documento?.original?.sha256 || '';
    wizard.titulo = contrato.titulo;
    wizard.observacoes = contrato.observacoes || '';
    wizard.clienteId = contrato.clienteId;
    const cliente = obterClientePorId(contrato.clienteId) || {};
    wizard.camposContrato = {
      nomeContratante: contrato.camposContrato?.nomeContratante || cliente.nome || '',
      cpfCnpj: contrato.camposContrato?.cpfCnpj || cliente.cpfCnpj || '',
      empresa: contrato.camposContrato?.empresa || cliente.empresa || '',
      administrador: contrato.camposContrato?.administrador || 'NEXO',
      prazo: contrato.camposContrato?.prazo || '',
      valor: contrato.camposContrato?.valor || '',
      data: contrato.camposContrato?.data || new Date().toLocaleDateString('pt-BR'),
      outrasInformacoes: contrato.camposContrato?.outrasInformacoes || ''
    };
    wizard.posicoes = JSON.parse(JSON.stringify(contrato.posicoesAssinatura || []));
    wizard.textosPdf = JSON.parse(JSON.stringify(contrato.textosPdf || []));
    wizard.pdfModificadoBlob = modificacao?.blob || null;
    wizard.pdfModificadoSalvo = Boolean(modificacao);

    wizard.zoom = 1;
    wizard.modoAjuste = 'width';
    const editorStatus = document.getElementById('editor-save-status');
    editorStatus.textContent = modificacao
      ? 'PDF modificado recuperado do IndexedDB. O original permanece preservado.'
      : 'O PDF original foi recuperado do IndexedDB. As alterações serão salvas em uma cópia.';
    fecharModal('modal-visualizar-contrato');
    abrirModal('modal-editor-documento');
    await renderizarEtapaPreparacao();
  } catch (erro) {
    mostrarToast(`Não foi possível abrir o documento: ${erro.message}`, 'error');
  }
}

/* ==========================================================================
   4. DETALHES DO CONTRATO (ABAS: RESUMO & PDF | HISTÓRICO | DOCUMENTOS)
   ========================================================================== */

function abrirDetalhesContrato(contratoId, aba = 'resumo') {
  const ctr = estado.contratos.find((c) => c.id === contratoId);
  if (!ctr) return;

  detalheAtual = { contratoId, aba, paginaPdf: 1, documentoPdfJs: null, tipoDocumentoPdf: '' };
  document.getElementById('detalhe-codigo').textContent =
    `${ctr.codigo} • Modalidade: ${(PROVEDORES_DISPONIVEIS[ctr.modalidade || ctr.provedor]?.nome || 'Assinatura Própria NEXO')}`;
  document.getElementById('detalhe-titulo').textContent = ctr.titulo;

  document.querySelectorAll('#detalhe-tabs .modal-tab').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.detailTab === aba);
  });

  renderizarConteudoDetalhes(ctr);
  abrirModal('modal-visualizar-contrato');
}

async function renderizarPaginaPdfDetalhe(blob, contrato, tipoDocumento, incluirTextos = true) {
  const canvas = document.getElementById('det-pdf-canvas');
  const wrapper = document.getElementById('det-pdf-page');
  const overlay = document.getElementById('det-pdf-overlay');
  if (!canvas || !wrapper || !overlay || !window.pdfjsLib) return;

  if (!detalheAtual.documentoPdfJs || detalheAtual.tipoDocumentoPdf !== tipoDocumento) {
    detalheAtual.documentoPdfJs = await window.pdfjsLib.getDocument({ data: await blob.arrayBuffer() }).promise;
    detalheAtual.tipoDocumentoPdf = tipoDocumento;
  }
  const totalPaginas = detalheAtual.documentoPdfJs.numPages;
  detalheAtual.paginaPdf = Math.min(detalheAtual.paginaPdf, totalPaginas);
  const pagina = await detalheAtual.documentoPdfJs.getPage(detalheAtual.paginaPdf);
  const base = pagina.getViewport({ scale: 1 });
  const stage = wrapper.parentElement;
  const escala = Math.max(0.1, Math.min(760, stage.clientWidth - 28) / base.width);
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  const cssViewport = pagina.getViewport({ scale: escala });
  const viewport = pagina.getViewport({ scale: escala * ratio });

  wrapper.style.width = `${cssViewport.width}px`;
  wrapper.style.height = `${cssViewport.height}px`;
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  canvas.style.width = `${cssViewport.width}px`;
  canvas.style.height = `${cssViewport.height}px`;
  overlay.style.width = `${cssViewport.width}px`;
  overlay.style.height = `${cssViewport.height}px`;

  await pagina.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
  overlay.replaceChildren();

  (contrato.posicoesAssinatura || []).filter((pos) =>
    Number(pos.pagina) === detalheAtual.paginaPdf
    && [pos.x, pos.y, pos.largura, pos.altura].every((valor) => Number.isFinite(Number(valor)))
  ).forEach((pos) => {
    const marcador = document.createElement('div');
    marcador.className = `pdf-editor-marker pdf-editor-marker--signature pdf-readonly-marker${pos.signatario === 'cliente' ? ' is-client' : ''}`;
    marcador.style.left = `${pos.x * 100}%`;
    marcador.style.top = `${pos.y * 100}%`;
    marcador.style.width = `${pos.largura * 100}%`;
    marcador.style.height = `${pos.altura * 100}%`;
    marcador.textContent = `${pos.signatario === 'admin' ? '1º' : '2º'} ${pos.signatario === 'admin' ? contrato.signatarios?.admin?.nome : contrato.signatarios?.cliente?.nome}`;
    overlay.appendChild(marcador);
  });
  (incluirTextos ? contrato.textosPdf || [] : []).filter((item) => Number(item.pagina) === detalheAtual.paginaPdf).forEach((item) => {
    const marcador = document.createElement('div');
    marcador.className = 'pdf-editor-marker pdf-editor-marker--text pdf-readonly-marker';
    marcador.style.left = `${item.x * 100}%`;
    marcador.style.top = `${item.y * 100}%`;
    marcador.style.width = `${item.largura * 100}%`;
    marcador.style.height = `${item.altura * 100}%`;
    marcador.style.fontSize = `${Math.max(7, (Number(item.tamanhoFonte) || 12) * escala)}px`;
    marcador.textContent = item.texto || '';
    overlay.appendChild(marcador);
  });
  const info = document.getElementById('det-pagina-info');
  if (info) info.textContent = `Página ${detalheAtual.paginaPdf} de ${totalPaginas}`;
}

async function renderizarConteudoDetalhes(ctr) {
  const container = document.getElementById('detalhe-conteudo');
  limparIframesPdf(container);
  const cli = obterClientePorId(ctr.clienteId);

  if (detalheAtual.aba === 'historico') {
    const eventos = [...(ctr.eventos || [])].reverse();
    container.innerHTML = `
      <ul class="timeline">
        ${eventos.map((ev) => `
          <li class="timeline__item">
            <span class="timeline__time">${formatarDataHora(ev.dataHora)}</span>
            <p class="timeline__desc">${escaparHTML(ev.descricao)}</p>
          </li>
        `).join('')}
      </ul>
    `;
    return;
  }

  if (detalheAtual.aba === 'documentos') {
    const orig = ctr.documento?.original;
    const fin = ctr.documento?.final;
    const ev = ctr.documento?.evidencias;
    const podeEditar = (ctr.status === 'rascunho' || ctr.status === 'aguardando_admin')
      && !ctr.signatarios?.admin?.assinadoEm
      && ctr.documento?.original?.origem === 'upload';

    container.innerHTML = `
      <div class="doc-sections">
        <div class="doc-slot">
          <div>
            <span class="doc-slot__tag">PDF Original</span>
            <p class="doc-slot__name">${escaparHTML(orig?.nome || 'documento.pdf')}</p>
            <p class="doc-slot__meta">${formatarTamanhoArquivo(orig?.tamanhoBytes || 0)} • ${orig?.paginas || 1} pág. • Enviado em ${formatarDataHora(orig?.criadoEm)}</p>
          </div>
          <div class="doc-slot__actions">
            ${podeEditar ? `<button type="button" class="btn btn--primary btn--sm" data-open-editor="${ctr.id}">Abrir editor</button>` : ''}
            <button type="button" class="btn btn--secondary btn--sm" data-download-pdf="${ctr.id}" data-pdf-type="original">Baixar original</button>
          </div>
        </div>

        <div class="doc-slot">
          <div>
            <span class="doc-slot__tag">PDF Modificado</span>
            ${ctr.documento?.modified
              ? `<p class="doc-slot__name">${escaparHTML(ctr.documento.modified.nome)}</p>
                 <p class="doc-slot__meta">Salvo em ${formatarDataHora(ctr.documento.modified.criadoEm)} • Textos incorporados; original preservado</p>`
              : `<p class="doc-slot__name">Nenhuma cópia modificada</p>
                 <p class="doc-slot__meta">O PDF original permanece inalterado.</p>`}
          </div>
          <div class="doc-slot__actions">
            ${ctr.documento?.modified
              ? `${podeEditar ? `<button type="button" class="btn btn--primary btn--sm" data-open-editor="${ctr.id}">Continuar edição</button>` : ''}
                 <button type="button" class="btn btn--secondary btn--sm" data-download-pdf="${ctr.id}" data-pdf-type="modified">Baixar modificado</button>`
              : '<span class="badge badge--neutral">Não editado</span>'}
          </div>
        </div>

        <div class="doc-slot">
          <div>
            <span class="doc-slot__tag">PDF Final Assinado</span>
            ${fin
              ? `<p class="doc-slot__name">${escaparHTML(fin.nome)}</p>
                 <p class="doc-slot__meta">Gerado em ${formatarDataHora(fin.criadoEm)} • Versão simulada (sem validade jurídica)</p>`
              : `<p class="doc-slot__name">Ainda não disponível</p>
                 <p class="doc-slot__meta">Será disponibilizado pelo provedor após a conclusão de todas as assinaturas.</p>`}
          </div>
          <div class="doc-slot__actions">
            ${fin ? `<button type="button" class="btn btn--primary btn--sm" data-download-pdf="${ctr.id}" data-pdf-type="final">Baixar PDF final</button>` : '<span class="badge badge--neutral">Aguardando conclusão</span>'}
          </div>
        </div>

        <div class="doc-slot">
          <div>
            <span class="doc-slot__tag">Evidências de Assinatura</span>
            ${ev
              ? `<p class="doc-slot__name">${escaparHTML(ev.nome)}</p>
                 <p class="doc-slot__meta">Gerado em ${formatarDataHora(ev.criadoEm)} • Trilha simulada para referência</p>`
              : `<p class="doc-slot__name">Aguardando encerramento</p>
                 <p class="doc-slot__meta">Relatório completo e registros do provedor ficam separados do PDF original.</p>`}
          </div>
          <div class="doc-slot__actions">
            ${ev ? `<button type="button" class="btn btn--secondary btn--sm" data-view-evidence="${ctr.id}">Ver JSON</button>
                    <button type="button" class="btn btn--ghost btn--sm" data-download-evidence="${ctr.id}">Baixar</button>` : '<span class="badge badge--neutral">Pendente</span>'}
          </div>
        </div>
      </div>
    `;
    return;
  }

  // Aba padrão: Resumo & PDF
  const tipoPreview = ctr.documento?.final ? 'final' : ctr.documento?.modified ? 'modified' : 'original';
  let pdfInfo;
  try {
    pdfInfo = await obterOuGerarUrlPdf(ctr, tipoPreview);
  } catch (erro) {
    container.innerHTML = `<p class="detail-note">Não foi possível recuperar o PDF: ${escaparHTML(erro.message)}</p>`;
    mostrarToast(`Erro ao recuperar o PDF: ${erro.message}`, 'error');
    return;
  }
  const totalPag = Math.max(1, ctr.documento?.original?.paginas || 1);
  const admCfg = STATUS_SIGNATARIO_CONFIG[ctr.signatarios?.admin?.status] || { label: 'Pendente', badgeClass: 'badge--neutral' };
  const cliCfg = STATUS_SIGNATARIO_CONFIG[ctr.signatarios?.cliente?.status] || { label: 'Pendente', badgeClass: 'badge--neutral' };

  const podeCancelar = ctr.status === 'rascunho' || ctr.status === 'aguardando_admin' || ctr.status === 'aguardando_cliente';
  const podeEditarPreparacao = (ctr.status === 'rascunho' || ctr.status === 'aguardando_admin')
    && !ctr.signatarios?.admin?.assinadoEm
    && ctr.documento?.original?.origem === 'upload';
  const acaoAvanco = usuarioAtual
    ? [
        (ctr.status === 'rascunho' || ctr.status === 'aguardando_assinatura' || ctr.status === 'parcialmente_assinado')
          ? `<button type="button" class="btn btn--primary btn--sm" data-send-nexo="${ctr.id}">${ctr.status === 'rascunho' ? 'Enviar para assinatura' : 'Gerar novo link / Reenviar'}</button>`
          : '',
        `<button type="button" class="btn btn--secondary btn--sm" data-import-external-pdf="${ctr.id}">Importar PDF GOV.BR / ICP-Brasil</button>`,
        `<button type="button" class="btn btn--secondary btn--sm" data-generate-evidence-pdf="${ctr.id}">Relatório de evidências (PDF)</button>`
      ].filter(Boolean).join('')
    : ctr.status === 'aguardando_admin'
      ? `<button type="button" class="btn btn--primary btn--sm" data-sim-admin-sign="${ctr.id}">Registrar minha assinatura (sim.)</button>`
      : ctr.status === 'aguardando_cliente'
        ? `<button type="button" class="btn btn--secondary btn--sm" data-open-send="${ctr.id}">Reenviar link</button>
           <button type="button" class="btn btn--primary btn--sm" data-sim-client-sign="${ctr.id}">Simular assinatura cliente</button>
           <button type="button" class="btn btn--ghost btn--sm" data-sim-refuse="${ctr.id}">Simular recusa</button>`
        : '';

  container.innerHTML = `
    <div class="detail-grid" style="grid-template-columns: repeat(3, minmax(0, 1fr));">
      <div class="detail-item">
        <span class="detail-item__label">Status atual</span>
        <div class="detail-item__value">${renderizarBadgeStatus(ctr.status)}</div>
      </div>
      <div class="detail-item">
        <span class="detail-item__label">Data de envio</span>
        <div class="detail-item__value">${formatarDataHora(ctr.enviadoEm)}</div>
      </div>
      <div class="detail-item">
        <span class="detail-item__label">Última atualização</span>
        <div class="detail-item__value">${formatarDataHora(ctr.ultimaAtualizacao)}</div>
      </div>
    </div>

    <div class="signers-detail-grid">
      <div class="signer-card">
        <div class="signer-card__top">
          <span class="signer-card__role">1º Signatário — Admin</span>
          <span class="badge ${admCfg.badgeClass}">${admCfg.label}</span>
        </div>
        <p class="signer-card__name">${escaparHTML(ctr.signatarios?.admin?.nome || estado.perfil.nome)}</p>
        <p class="signer-card__meta">${escaparHTML(ctr.signatarios?.admin?.email || '')}</p>
        ${ctr.signatarios?.admin?.assinadoEm ? `<p class="signer-card__meta">Assinado em: ${formatarDataHora(ctr.signatarios.admin.assinadoEm)}</p>` : ''}
      </div>
      <div class="signer-card">
        <div class="signer-card__top">
          <span class="signer-card__role">2º Signatário — Cliente</span>
          <span class="badge ${cliCfg.badgeClass}">${cliCfg.label}</span>
        </div>
        <p class="signer-card__name">${escaparHTML(ctr.signatarios?.cliente?.nome || cli?.nome || 'Cliente')}</p>
        <p class="signer-card__meta">${escaparHTML(cli?.email || '')} • ${escaparHTML(cli?.whatsapp || '')}</p>
        ${ctr.signatarios?.cliente?.assinadoEm ? `<p class="signer-card__meta">Assinado em: ${formatarDataHora(ctr.signatarios.cliente.assinadoEm)}</p>` : ''}
      </div>
    </div>

    <div class="pdf-preview-box">
      <div class="pdf-preview-box__bar">
        <div class="page-nav">
          <button type="button" class="btn btn--ghost btn--sm" id="btn-det-pag-ant" aria-label="Página anterior">‹</button>
          <span id="det-pagina-info">Página ${detalheAtual.paginaPdf} de ${totalPag}</span>
          <button type="button" class="btn btn--ghost btn--sm" id="btn-det-pag-prox" aria-label="Próxima página">›</button>
        </div>
        <a href="${pdfInfo.url}#page=${detalheAtual.paginaPdf}" target="_blank" rel="noopener noreferrer" class="link-btn">Abrir em nova aba</a>
      </div>
      <div class="detail-pdf-stage">
        <div class="pdf-editor-page" id="det-pdf-page">
          <canvas id="det-pdf-canvas" aria-label="Página do PDF do contrato"></canvas>
          <div class="pdf-editor-overlay pdf-readonly-overlay" id="det-pdf-overlay"></div>
        </div>
      </div>
    </div>

    <div class="detail-actions" style="margin-top:16px;">
      <div class="detail-actions__group">
        ${acaoAvanco}
        ${podeEditarPreparacao ? `<button type="button" class="btn btn--secondary btn--sm" data-open-editor="${ctr.id}">Editar documento e marcações</button>` : ''}
        <button type="button" class="btn btn--secondary btn--sm" data-download-pdf="${ctr.id}" data-pdf-type="${tipoPreview}">Baixar PDF</button>
      </div>
      <div class="detail-actions__group">
        ${podeCancelar ? `<button type="button" class="btn btn--danger btn--sm" data-cancel-process="${ctr.id}">Cancelar processo</button>` : ''}
        ${ctr.arquivado
          ? `<button type="button" class="btn btn--secondary btn--sm" data-restore-contract="${ctr.id}">Restaurar</button>`
          : `<button type="button" class="btn btn--ghost btn--sm" data-archive-contract="${ctr.id}">Arquivar</button>`}
        <button type="button" class="btn btn--ghost btn--sm" data-delete-contract="${ctr.id}">Excluir</button>
      </div>
    </div>

    <p class="detail-note">
      ${pdfInfo.ehDemo ? 'PDF demonstrativo gerado localmente.' : tipoPreview === 'modified' ? 'Exibindo a cópia modificada salva localmente.' : 'Exibindo o PDF original preservado.'} Textos incorporados são conteúdo do PDF; áreas de assinatura são referências para o provedor futuro.
    </p>
  `;
  renderizarPaginaPdfDetalhe(pdfInfo.blob, ctr, tipoPreview, tipoPreview !== 'modified').catch((erro) => {
    mostrarToast(`Não foi possível renderizar o PDF do contrato: ${erro.message}`, 'error');
  });
}

/* ==========================================================================
   5. AÇÕES SIMULADAS DO FLUXO DE ASSINATURA + ENVIO WHATSAPP/E-MAIL
   ========================================================================== */

function simularAssinaturaAdmin(contratoId) {
  const ctr = estado.contratos.find((c) => c.id === contratoId);
  if (!ctr || ctr.status !== 'aguardando_admin') return;

  const agora = new Date().toISOString();
  ctr.signatarios.admin.status = 'assinado';
  ctr.signatarios.admin.assinadoEm = agora;
  ctr.signatarios.cliente.status = 'aguardando_cliente';
  ctr.status = 'aguardando_cliente';
  registrarEvento(ctr, 'assinatura_admin', `${ctr.signatarios.admin.nome} registrou assinatura como administrador (simulação). Link individual liberado para o cliente.`);

  // Atualiza PDF demonstrativo em cache caso exista
  removerPdfEmMemoria(`${ctr.id}:final`);

  salvarEstado(estado);
  renderizarTudo();
  if (!document.getElementById('modal-visualizar-contrato').hidden && detalheAtual.contratoId === contratoId) {
    renderizarConteudoDetalhes(ctr);
  }
  mostrarToast('1ª assinatura registrada (simulada). Link do cliente liberado!', 'success');
}

function simularAssinaturaCliente(contratoId) {
  const ctr = estado.contratos.find((c) => c.id === contratoId);
  if (!ctr || ctr.status !== 'aguardando_cliente') return;

  const agora = new Date().toISOString();
  ctr.signatarios.cliente.status = 'assinado';
  ctr.signatarios.cliente.assinadoEm = agora;
  ctr.status = 'concluido';
  ctr.documento.final = {
    nome: `${ctr.codigo}_assinado_simulado.pdf`,
    tamanhoBytes: (ctr.documento.original?.tamanhoBytes || 200000) + 18400,
    criadoEm: agora,
    origem: 'simulado'
  };
  ctr.documento.evidencias = {
    nome: `${ctr.codigo}_evidencias_${ctr.provedor}_simulado.json`,
    criadoEm: agora,
    origem: 'simulado'
  };
  registrarEvento(ctr, 'assinatura_cliente', `${ctr.signatarios.cliente.nome} assinou pelo link individual sem conta (simulação).`);
  registrarEvento(ctr, 'concluido', 'Processo concluído. PDF final assinado e evidências separados na Biblioteca (simulação).');

  salvarEstado(estado);
  renderizarTudo();
  if (!document.getElementById('modal-visualizar-contrato').hidden && detalheAtual.contratoId === contratoId) {
    renderizarConteudoDetalhes(ctr);
  }
  mostrarToast(`Contrato ${ctr.codigo} concluído (simulação). PDF final disponível na Biblioteca!`, 'success');
}

function simularRecusaCliente(contratoId) {
  const ctr = estado.contratos.find((c) => c.id === contratoId);
  if (!ctr || ctr.status !== 'aguardando_cliente') return;

  const motivo = window.prompt('Motivo da recusa (opcional — simulação):', 'Cliente solicitou ajuste em uma cláusula.');
  if (motivo === null) return;

  ctr.signatarios.cliente.status = 'recusado';
  ctr.status = 'recusado';
  registrarEvento(ctr, 'recusado', `Assinatura recusada pelo cliente (simulação). ${motivo ? `Motivo: ${motivo}` : ''}`);

  salvarEstado(estado);
  renderizarTudo();
  if (!document.getElementById('modal-visualizar-contrato').hidden && detalheAtual.contratoId === contratoId) {
    renderizarConteudoDetalhes(ctr);
  }
  mostrarToast(`Contrato ${ctr.codigo} marcado como recusado (simulação).`, 'info');
}

function cancelarProcesso(contratoId) {
  const ctr = estado.contratos.find((c) => c.id === contratoId);
  if (!ctr) return;
  if (!window.confirm(`Deseja cancelar o processo de assinatura de "${ctr.titulo}"?`)) return;

  ctr.status = 'cancelado';
  if (ctr.signatarios.admin.status !== 'assinado') ctr.signatarios.admin.status = 'cancelado';
  if (ctr.signatarios.cliente.status !== 'assinado') ctr.signatarios.cliente.status = 'cancelado';
  registrarEvento(ctr, 'cancelado', 'Processo cancelado pelo administrador (simulação).');

  salvarEstado(estado);
  renderizarTudo();
  renderizarConteudoDetalhes(ctr);
  mostrarToast(`Processo ${ctr.codigo} cancelado.`, 'info');
}

function abrirModalEnvio(contratoId, canal = 'whatsapp') {
  const ctr = estado.contratos.find((c) => c.id === contratoId);
  if (!ctr) return;
  const cli = obterClientePorId(ctr.clienteId);
  envioAtual = { contratoId, canal };

  const msg = gerarMensagemEnvio(ctr, cli, canal);
  const el = document.getElementById('envio-conteudo');
  el.innerHTML = `
    <div class="segmented-control" style="width:100%;">
      <button type="button" class="segmented-btn ${canal === 'whatsapp' ? 'is-active' : ''}" data-send-channel="whatsapp">WhatsApp</button>
      <button type="button" class="segmented-btn ${canal === 'email' ? 'is-active' : ''}" data-send-channel="email">E-mail</button>
    </div>

    <div class="form-field">
      <label>Destinatário</label>
      <input type="text" readonly value="${escaparHTML(cli?.nome || '')} • ${escaparHTML(canal === 'whatsapp' ? (cli?.whatsapp || 'Sem WhatsApp') : (cli?.email || ''))}">
    </div>

    <div class="form-field">
      <label>Link individual (acesso sem criar conta — simulado)</label>
      <div class="copy-link-row">
        <input type="text" id="input-link-individual" readonly value="${escaparHTML(msg.link)}">
        <button type="button" class="btn btn--secondary btn--sm" id="btn-copiar-link">Copiar</button>
      </div>
    </div>

    <div class="form-field">
      <label>Prévia da mensagem</label>
      <textarea rows="5" readonly>${escaparHTML(msg.corpo)}</textarea>
    </div>

    <div class="notice-bar notice-bar--compact" style="margin-top:0;">
      <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 16v-4M12 8h.01"/></svg>
      <p>Envio <strong>simulado</strong>: nenhuma mensagem real será disparada agora. Ao confirmar, o evento fica registrado no histórico.</p>
    </div>

    <footer class="modal__footer">
      <button type="button" class="btn btn--secondary" data-close-modal="modal-enviar-link">Fechar</button>
      <button type="button" class="btn btn--primary" id="btn-confirmar-envio-simulado">
        Registrar envio por ${canal === 'whatsapp' ? 'WhatsApp' : 'E-mail'} (sim.)
      </button>
    </footer>
  `;
  abrirModal('modal-enviar-link');
}

function abrirModalEvidencias(contratoId) {
  const ctr = estado.contratos.find((c) => c.id === contratoId);
  if (!ctr) return;
  const cli = obterClientePorId(ctr.clienteId);
  evidenciaAtualContratoId = contratoId;

  const json = JSON.stringify(gerarEvidenciasSimuladas(ctr, cli, estado.perfil), null, 2);
  document.getElementById('evidencias-conteudo').innerHTML = `
    <div class="notice-bar" style="margin-bottom:14px;">
      <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 16v-4M12 8h.01"/></svg>
      <p>Evidências e trilha de auditoria registradas pelo próprio <strong>NEXO</strong> (SHA-256 no backend, histórico append-only). Use o botão <strong>Relatório de evidências (PDF)</strong> para gerar o arquivo oficial.</p>
    </div>
    <pre class="code-preview">${escaparHTML(json)}</pre>
    <footer class="modal__footer" style="margin-top:16px;">
      <button type="button" class="btn btn--secondary" data-close-modal="modal-evidencias">Fechar</button>
      <button type="button" class="btn btn--primary" data-download-evidence="${ctr.id}">Baixar JSON</button>
    </footer>
  `;
  abrirModal('modal-evidencias');
}

function baixarEvidenciasJson(contratoId) {
  const ctr = estado.contratos.find((c) => c.id === contratoId);
  if (!ctr) return;
  const cli = obterClientePorId(ctr.clienteId);
  const texto = JSON.stringify(gerarEvidenciasSimuladas(ctr, cli, estado.perfil), null, 2);
  const blob = new Blob([texto], { type: 'application/json;charset=utf-8' });
  baixarBlob(blob, ctr.documento?.evidencias?.nome || `${ctr.codigo}_evidencias_simulado.json`);
}

/* ==========================================================================
   6. EVENTOS GLOBAIS (DELEGAÇÃO)
   ========================================================================== */

function definirFerramentaEditor(ferramenta) {
  wizard.ferramentaEditor = ferramenta;
  document.getElementById('btn-marcar-assinatura')?.setAttribute('aria-pressed', String(ferramenta === 'signature'));
  document.getElementById('btn-editor-texto')?.setAttribute('aria-pressed', String(ferramenta === 'text'));
  document.getElementById('btn-editor-campo')?.setAttribute('aria-pressed', String(ferramenta === 'field'));
  renderizarMarcadoresPdf();
}

function adicionarTextoPdf(x, y, tipo) {
  const campo = tipo === 'field' ? document.getElementById('editor-campo-variavel').value : '';
  const texto = {
    id: `txt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    pagina: wizard.paginaAtual,
    x: Math.max(0, Math.min(0.82, x)),
    y: Math.max(0, Math.min(0.94, y)),
    largura: 0.18,
    altura: 0.045,
    tamanhoFonte: 12,
    campo,
    texto: campo ? obterTextoCampoVariavel(campo) : 'Clique para editar texto'
  };
  wizard.textosPdf.push(texto);
  wizard.elementoSelecionadoId = texto.id;
  wizard.pdfModificadoSalvo = false;
  definirFerramentaEditor('select');
  atualizarSelecaoEditor();
  const entrada = document.querySelector(`[data-editor-text="${texto.id}"]`);
  entrada?.focus();
}

function normalizarPontoEditor(evento, overlay) {
  const caixa = overlay.getBoundingClientRect();
  return {
    x: Math.max(0, Math.min(1, (evento.clientX - caixa.left) / caixa.width)),
    y: Math.max(0, Math.min(1, (evento.clientY - caixa.top) / caixa.height))
  };
}

function configurarEventos() {
  // Dropzone de PDF (arrastar, soltar e clique)
  const dropzone = document.getElementById('pdf-dropzone');
  const inputPdf = document.getElementById('input-arquivo-pdf');

  if (dropzone && inputPdf) {
    ['dragenter', 'dragover'].forEach((evt) => {
      dropzone.addEventListener(evt, (e) => {
        e.preventDefault();
        dropzone.classList.add('is-dragover');
      });
    });
    ['dragleave', 'drop'].forEach((evt) => {
      dropzone.addEventListener(evt, (e) => {
        e.preventDefault();
        dropzone.classList.remove('is-dragover');
      });
    });
    dropzone.addEventListener('drop', (e) => {
      const arquivo = e.dataTransfer?.files?.[0];
      if (arquivo) processarUploadPdf(arquivo);
    });
    dropzone.addEventListener('click', (e) => {
      if (e.target.closest('#btn-selecionar-pdf')) return;
      inputPdf.click();
    });
    inputPdf.addEventListener('change', (e) => {
      const arquivo = e.target.files?.[0];
      if (arquivo) processarUploadPdf(arquivo);
    });
  }

  document.getElementById('btn-selecionar-pdf')?.addEventListener('click', () => inputPdf?.click());
  document.getElementById('btn-substituir-pdf')?.addEventListener('click', () => inputPdf?.click());
  document.getElementById('btn-remover-pdf')?.addEventListener('click', () => {
    if (wizard.arquivoUrl) URL.revokeObjectURL(wizard.arquivoUrl);
    wizard.arquivoBlob = null;
    wizard.arquivoUrl = null;
    wizard.nomeArquivo = '';
    wizard.tamanhoBytes = 0;
    wizard.sha256 = '';
    if (inputPdf) inputPdf.value = '';
    atualizarUIWizardArquivo();
  });

  document.getElementById('wizard-paginas')?.addEventListener('change', (e) => {
    wizard.paginas = Math.max(1, parseInt(e.target.value, 10) || 1);
    document.getElementById('wizard-pdf-meta').textContent =
      `${formatarTamanhoArquivo(wizard.tamanhoBytes)} • ${wizard.paginas} ${wizard.paginas === 1 ? 'página' : 'páginas'}`;
  });

  document.getElementById('wizard-select-cliente')?.addEventListener('change', (e) => {
    wizard.clienteId = e.target.value;
    renderizarResumoClienteWizard();
  });

  document.getElementById('btn-wizard-voltar')?.addEventListener('click', () => {
    if (wizard.etapa > 1) irParaEtapaWizard(wizard.etapa - 1);
  });

  document.getElementById('btn-wizard-avancar')?.addEventListener('click', () => {
    if (!validarEtapaAtualWizard()) return;
    if (wizard.etapa < 3) {
      irParaEtapaWizard(wizard.etapa + 1);
    } else {
      concluirWizardNovoContrato().catch((erro) => {
        mostrarToast(`Não foi possível criar o contrato: ${erro.message}`, 'error');
      });
    }
  });

  document.getElementById('btn-prep-pag-ant')?.addEventListener('click', () => {
    if (wizard.paginaAtual > 1) {
      wizard.paginaAtual -= 1;
      renderizarEtapaPreparacao();
    }
  });

  document.getElementById('btn-prep-pag-prox')?.addEventListener('click', () => {
    if (wizard.paginaAtual < wizard.paginas) {
      wizard.paginaAtual += 1;
      renderizarEtapaPreparacao();
    }
  });
  document.getElementById('btn-pdf-zoom-menos')?.addEventListener('click', () => {
    wizard.zoom = Math.max(0.35, (wizard.zoom || 1) - 0.15);
    wizard.modoAjuste = 'manual';
    renderizarEtapaPreparacao();
  });
  document.getElementById('btn-pdf-zoom-mais')?.addEventListener('click', () => {
    wizard.zoom = Math.min(3, (wizard.zoom || 1) + 0.15);
    wizard.modoAjuste = 'manual';
    renderizarEtapaPreparacao();
  });
  document.getElementById('btn-pdf-fit-width')?.addEventListener('click', () => {
    wizard.modoAjuste = 'width';
    renderizarEtapaPreparacao();
  });
  document.getElementById('btn-pdf-fit-page')?.addEventListener('click', () => {
    wizard.modoAjuste = 'page';
    renderizarEtapaPreparacao();
  });

  document.getElementById('btn-marcar-assinatura')?.addEventListener('click', () => {
    const ativar = wizard.ferramentaEditor !== 'signature';
    definirFerramentaEditor(ativar ? 'signature' : 'select');
    mostrarToast(ativar ? 'Arraste sobre a página para marcar a área de assinatura.' : 'Ferramenta de marcação desativada.', 'info');
  });
  document.getElementById('btn-editor-texto')?.addEventListener('click', () => {
    definirFerramentaEditor('text');
    mostrarToast('Clique na página para inserir um texto editável.', 'info');
  });
  document.getElementById('btn-editor-campo')?.addEventListener('click', () => {
    definirFerramentaEditor('field');
    mostrarToast('Clique na página para posicionar o campo variável selecionado.', 'info');
  });
  document.getElementById('btn-salvar-pdf-modificado')?.addEventListener('click', () => {
    salvarPreparacaoContratoExistente().catch((erro) => {
      document.getElementById('editor-save-status').textContent = `Erro ao salvar: ${erro.message}`;
      mostrarToast(`Não foi possível salvar as alterações: ${erro.message}`, 'error');
    });
  });

  const editorTexto = document.getElementById('editor-texto-conteudo');
  editorTexto?.addEventListener('input', () => {
    const item = wizard.textosPdf.find((texto) => texto.id === wizard.elementoSelecionadoId);
    if (!item) return;
    item.texto = editorTexto.value;
    if (item.campo) wizard.camposContrato[item.campo] = item.texto;
    wizard.pdfModificadoSalvo = false;
    const status = document.getElementById('editor-save-status');
    status.textContent = 'Há alterações de texto ainda não salvas.';
    const entrada = document.querySelector(`[data-editor-text="${item.id}"]`);
    if (entrada) entrada.value = item.texto;
  });
  document.getElementById('editor-tamanho-fonte')?.addEventListener('input', (evento) => {
    const item = wizard.textosPdf.find((texto) => texto.id === wizard.elementoSelecionadoId);
    if (!item) return;
    item.tamanhoFonte = Math.max(6, Math.min(72, Number(evento.target.value) || 12));
    wizard.pdfModificadoSalvo = false;
    document.getElementById('editor-save-status').textContent = 'Há alterações de texto ainda não salvas.';
    renderizarMarcadoresPdf();
  });
  document.querySelectorAll('[data-contract-field]').forEach((input) => {
    input.addEventListener('input', () => {
      const chave = input.dataset.contractField;
      if (chave === 'titulo') {
        wizard.titulo = input.value;
        document.getElementById('editor-documento-titulo').textContent = input.value || wizard.nomeArquivo;
      } else {
        wizard.camposContrato[chave] = input.value;
      }
      wizard.textosPdf.filter((texto) => texto.campo === (chave === 'nomeContratante' ? 'cliente' : chave))
        .forEach((texto) => {
          texto.texto = chave === 'titulo' ? input.value : wizard.camposContrato[chave];
          const entrada = document.querySelector(`[data-editor-text="${texto.id}"]`);
          if (entrada) entrada.value = texto.texto;
        });
      wizard.pdfModificadoSalvo = false;
      document.getElementById('editor-save-status').textContent = 'Há alterações ainda não salvas.';
    });
  });
  document.getElementById('btn-editor-excluir')?.addEventListener('click', () => {
    wizard.posicoes = wizard.posicoes.filter((item) => item.id !== wizard.elementoSelecionadoId);
    wizard.textosPdf = wizard.textosPdf.filter((item) => item.id !== wizard.elementoSelecionadoId);
    wizard.elementoSelecionadoId = null;
    wizard.pdfModificadoSalvo = false;
    atualizarSelecaoEditor();
    atualizarListaPosicoes();
  });

  const overlayEditor = document.getElementById('prep-pdf-overlay');
  overlayEditor?.addEventListener('pointerdown', (evento) => {
    const ponto = normalizarPontoEditor(evento, overlayEditor);
    if (evento.target.matches('.pdf-editor-text-input')) {
      wizard.elementoSelecionadoId = evento.target.dataset.editorText;
      atualizarSelecaoEditor(false);
      return;
    }
    const marcador = evento.target.closest('[data-editor-marker]');
    if (marcador) {
      const id = marcador.dataset.editorMarker;
      const tipo = marcador.dataset.markerKind;
      wizard.elementoSelecionadoId = id;
      const colecao = tipo === 'signature' ? wizard.posicoes : wizard.textosPdf;
      const item = colecao.find((valor) => valor.id === id);
      if (!item) return;
      if (evento.target.classList.contains('pdf-editor-resize-handle')) {
        wizard.gestoEditor = { tipo: 'resize', colecao, item, inicio: ponto, largura: item.largura, altura: item.altura };
        overlayEditor.setPointerCapture(evento.pointerId);
      } else if (wizard.ferramentaEditor === 'select'
        && (tipo === 'signature' || evento.target.classList.contains('pdf-editor-move-handle'))) {
        wizard.gestoEditor = { tipo: 'move', colecao, item, inicio: ponto, x: item.x, y: item.y };
        overlayEditor.setPointerCapture(evento.pointerId);
      }
      atualizarSelecaoEditor();
      evento.preventDefault();
      return;
    }

    if (wizard.ferramentaEditor === 'signature') {
      wizard.gestoEditor = { tipo: 'draw', inicio: ponto, atual: ponto };
      overlayEditor.setPointerCapture(evento.pointerId);
      renderizarMarcadoresPdf();
      evento.preventDefault();
      return;
    }
    if (wizard.ferramentaEditor === 'text' || wizard.ferramentaEditor === 'field') {
      adicionarTextoPdf(ponto.x, ponto.y, wizard.ferramentaEditor);
      evento.preventDefault();
      return;
    }
    wizard.elementoSelecionadoId = null;
    atualizarSelecaoEditor();
  });

  overlayEditor?.addEventListener('pointermove', (evento) => {
    const gesto = wizard.gestoEditor;
    if (!gesto) return;
    const ponto = normalizarPontoEditor(evento, overlayEditor);
    if (gesto.tipo === 'draw') {
      gesto.atual = ponto;
    } else if (gesto.tipo === 'move') {
      gesto.item.x = Math.max(0, Math.min(1 - gesto.item.largura, gesto.x + ponto.x - gesto.inicio.x));
      gesto.item.y = Math.max(0, Math.min(1 - gesto.item.altura, gesto.y + ponto.y - gesto.inicio.y));
    } else if (gesto.tipo === 'resize') {
      gesto.item.largura = Math.max(0.04, Math.min(1 - gesto.item.x, gesto.largura + ponto.x - gesto.inicio.x));
      gesto.item.altura = Math.max(0.025, Math.min(1 - gesto.item.y, gesto.altura + ponto.y - gesto.inicio.y));
    }
    renderizarMarcadoresPdf();
    evento.preventDefault();
  });

  const finalizarGestoEditor = (evento) => {
    const gesto = wizard.gestoEditor;
    if (!gesto) return;
    if (gesto.tipo === 'draw') {
      const x = Math.min(gesto.inicio.x, gesto.atual.x);
      const y = Math.min(gesto.inicio.y, gesto.atual.y);
      const largura = Math.abs(gesto.atual.x - gesto.inicio.x);
      const altura = Math.abs(gesto.atual.y - gesto.inicio.y);
      if (largura >= 0.025 && altura >= 0.02) {
        const area = {
          id: `pos-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          signatario: document.getElementById('prep-pos-signatario').value,
          pagina: wizard.paginaAtual,
          x, y, largura, altura
        };
        wizard.posicoes.push(area);
        wizard.elementoSelecionadoId = area.id;
        atualizarListaPosicoes();
      }
    } else {
      wizard.pdfModificadoSalvo = false;
    }
    wizard.gestoEditor = null;
    try {
      if (overlayEditor.hasPointerCapture(evento.pointerId)) overlayEditor.releasePointerCapture(evento.pointerId);
    } catch (erro) {
      console.warn('Não foi possível liberar a captura do ponteiro do editor.', erro);
    }
    atualizarSelecaoEditor();
  };
  overlayEditor?.addEventListener('pointerup', finalizarGestoEditor);
  overlayEditor?.addEventListener('pointercancel', finalizarGestoEditor);

  window.addEventListener('resize', () => {
    if (!document.getElementById('modal-editor-documento').hidden) {
      renderizarPaginaPdfEditor().catch((erro) => mostrarToast(`Não foi possível ajustar o PDF: ${erro.message}`, 'error'));
    }
  });

  // Delegação global de cliques
  document.addEventListener('click', async (evento) => {
    const alvo = evento.target;

    if (alvo.classList?.contains('modal-backdrop')) {
      fecharModal(alvo.id);
      return;
    }
    const btnFechar = alvo.closest('[data-close-modal]');
    if (btnFechar) { fecharModal(btnFechar.dataset.closeModal); return; }

    if (alvo.closest('[data-action="novo-contrato"]')) { abrirWizardNovoContrato(); return; }
    if (alvo.closest('[data-action="novo-cliente"]')) {
      ['erro-cliente-nome', 'erro-cliente-email', 'erro-cliente-whatsapp'].forEach((id) => {
        document.getElementById(id).textContent = '';
      });
      abrirModal('modal-novo-cliente');
      return;
    }

    const btnGoto = alvo.closest('[data-goto]');
    if (btnGoto) { navegarPara(btnGoto.dataset.goto); return; }

    const btnKpi = alvo.closest('[data-kpi-destino]');
    if (btnKpi) {
      if (btnKpi.dataset.kpiStatus) {
        filtros.statusContratos = btnKpi.dataset.kpiStatus;
        filtros.clienteIdFiltro = null;
        renderizarTabelaContratos();
      }
      if (btnKpi.dataset.kpiPending) {
        filtros.pendentes = btnKpi.dataset.kpiPending;
        renderizarPendentes();
      }
      navegarPara(btnKpi.dataset.kpiDestino);
      return;
    }

    const btnMode = alvo.closest('[data-client-mode]');
    if (btnMode) { alternarModoClienteWizard(btnMode.dataset.clientMode); return; }

    const btnStep = alvo.closest('[data-wizard-step]');
    if (btnStep) {
      const targetStep = Number(btnStep.dataset.wizardStep);
      if (targetStep < wizard.etapa) irParaEtapaWizard(targetStep);
      return;
    }

    const btnRemovePos = alvo.closest('[data-remove-pos]');
    if (btnRemovePos) {
      wizard.posicoes = wizard.posicoes.filter((p) => p.id !== btnRemovePos.dataset.removePos);
      if (wizard.elementoSelecionadoId === btnRemovePos.dataset.removePos) wizard.elementoSelecionadoId = null;
      atualizarListaPosicoes();
      renderizarEtapaPreparacao();
      return;
    }

    const btnGotoPos = alvo.closest('[data-goto-pos]');
    if (btnGotoPos) {
      const posicao = wizard.posicoes.find((item) => item.id === btnGotoPos.dataset.gotoPos);
      if (posicao) {
        wizard.paginaAtual = posicao.pagina;
        wizard.elementoSelecionadoId = posicao.id;
        renderizarEtapaPreparacao();
      }
      return;
    }

    const btnVer = alvo.closest('[data-view-contract]');
    if (btnVer) { abrirDetalhesContrato(btnVer.dataset.viewContract, 'resumo'); return; }

    const btnOpenEditor = alvo.closest('[data-open-editor]');
    if (btnOpenEditor) {
      await abrirEditorDocumento(btnOpenEditor.dataset.openEditor);
      return;
    }

    const btnMiniatura = alvo.closest('[data-pdf-page]');
    if (btnMiniatura) {
      wizard.paginaAtual = Number(btnMiniatura.dataset.pdfPage);
      renderizarEtapaPreparacao();
      return;
    }

    if (alvo.closest('[data-save-and-view-contract]') && wizard.contratoEditandoId) {
      try {
        await salvarPreparacaoContratoExistente();
        const contratoId = wizard.contratoEditandoId;
        fecharModal('modal-editor-documento');
        abrirDetalhesContrato(contratoId, 'resumo');
      } catch (erro) {
        mostrarToast(`Não foi possível salvar as alterações: ${erro.message}`, 'error');
      }
      return;
    }

    const btnDetTab = alvo.closest('[data-detail-tab]');
    if (btnDetTab && detalheAtual.contratoId) {
      detalheAtual.aba = btnDetTab.dataset.detailTab;
      const ctr = estado.contratos.find((c) => c.id === detalheAtual.contratoId);
      document.querySelectorAll('#detalhe-tabs .modal-tab').forEach((t) => {
        t.classList.toggle('is-active', t.dataset.detailTab === detalheAtual.aba);
      });
      if (ctr) renderizarConteudoDetalhes(ctr);
      return;
    }

    if (alvo.closest('#btn-det-pag-ant') && detalheAtual.paginaPdf > 1) {
      detalheAtual.paginaPdf -= 1;
      const ctr = estado.contratos.find((c) => c.id === detalheAtual.contratoId);
      if (ctr) renderizarConteudoDetalhes(ctr);
      return;
    }
    if (alvo.closest('#btn-det-pag-prox')) {
      const ctr = estado.contratos.find((c) => c.id === detalheAtual.contratoId);
      const maxPag = ctr?.documento?.original?.paginas || 1;
      if (ctr && detalheAtual.paginaPdf < maxPag) {
        detalheAtual.paginaPdf += 1;
        renderizarConteudoDetalhes(ctr);
      }
      return;
    }

    const btnAdmSign = alvo.closest('[data-sim-admin-sign]');
    if (btnAdmSign) { simularAssinaturaAdmin(btnAdmSign.dataset.simAdminSign); return; }

    const btnCliSign = alvo.closest('[data-sim-client-sign]');
    if (btnCliSign) { simularAssinaturaCliente(btnCliSign.dataset.simClientSign); return; }

    const btnRefuse = alvo.closest('[data-sim-refuse]');
    if (btnRefuse) { simularRecusaCliente(btnRefuse.dataset.simRefuse); return; }

    const btnCancel = alvo.closest('[data-cancel-process]');
    if (btnCancel) { cancelarProcesso(btnCancel.dataset.cancelProcess); return; }

    const btnOpenSend = alvo.closest('[data-open-send]');
    if (btnOpenSend) { abrirModalEnvio(btnOpenSend.dataset.openSend, 'whatsapp'); return; }

    const btnSendCh = alvo.closest('[data-send-channel]');
    if (btnSendCh && envioAtual.contratoId) {
      abrirModalEnvio(envioAtual.contratoId, btnSendCh.dataset.sendChannel);
      return;
    }

    if (alvo.closest('#btn-copiar-link')) {
      const input = document.getElementById('input-link-individual');
      if (input) {
        navigator.clipboard?.writeText(input.value).catch(() => {});
        mostrarToast('Link demonstrativo copiado!', 'success');
      }
      return;
    }

    const btnSendNexo = alvo.closest('[data-send-nexo]');
    if (btnSendNexo) {
      const id = btnSendNexo.dataset.sendNexo;
      const ctr = estado.contratos.find((c) => c.id === id);
      btnSendNexo.disabled = true;
      const textoOriginal = btnSendNexo.textContent;
      btnSendNexo.textContent = 'Gerando link...';
      try {
        const res = await nexoSigning.criarSolicitacoes(id, ctr?.modalidade || 'nexo_propria', 15);
        await sincronizarWorkspaceSupabase(usuarioAtual);
        const atualizado = estado.contratos.find((c) => c.id === id);
        if (atualizado && !document.getElementById('modal-visualizar-contrato').hidden && detalheAtual.contratoId === id) {
          renderizarConteudoDetalhes(atualizado);
        }
        const linksHtml = (res.links || []).map((l) => `
          <div class="form-field" style="margin-bottom:10px;">
            <label>${escaparHTML(l.ordem)}º ${escaparHTML(l.signer_name)} (${escaparHTML(l.signer_email)}) — E-mail: <strong>${escaparHTML(l.email_status)}</strong></label>
            <div class="copy-link-row">
              <input type="text" readonly value="${escaparHTML(l.url)}">
              <button type="button" class="btn btn--secondary btn--sm" data-copy-text="${escaparHTML(l.url)}">Copiar</button>
            </div>
          </div>
        `).join('');
        const avisoEmail = res.email_configured
          ? 'E-mail transacional configurado: o primeiro signatário recebeu o convite automaticamente.'
          : 'RESEND_API_KEY / EMAIL_FROM ainda não configurados nas Edge Functions. Você já pode copiar e compartilhar o link real acima.';
        document.getElementById('envio-conteudo').innerHTML = `
          <div class="notice-bar notice-bar--compact" style="margin-bottom:14px;">
            <p><strong>Versão v${escaparHTML(res.version.version_number)} congelada!</strong> SHA-256 (backend): <code style="word-break:break-all;">${escaparHTML(res.version.sha256)}</code></p>
          </div>
          ${linksHtml}
          <p class="detail-note">${escaparHTML(avisoEmail)}</p>
          <footer class="modal__footer">
            <button type="button" class="btn btn--primary" data-close-modal="modal-enviar-link">Fechar</button>
          </footer>
        `;
        abrirModal('modal-enviar-link');
        mostrarToast('Link real de assinatura gerado!', 'success');
      } catch (erro) {
        mostrarToast(erro.message || 'Não foi possível gerar solicitações de assinatura.', 'error');
      } finally {
        btnSendNexo.disabled = false;
        btnSendNexo.textContent = textoOriginal;
      }
      return;
    }

    const btnCopyText = alvo.closest('[data-copy-text]');
    if (btnCopyText) {
      navigator.clipboard?.writeText(btnCopyText.dataset.copyText).catch(() => {});
      mostrarToast('Link copiado para a área de transferência!', 'success');
      return;
    }

    const btnGenEvidence = alvo.closest('[data-generate-evidence-pdf]');
    if (btnGenEvidence) {
      const id = btnGenEvidence.dataset.generateEvidencePdf;
      btnGenEvidence.disabled = true;
      const origTxt = btnGenEvidence.textContent;
      btnGenEvidence.textContent = 'Gerando PDF...';
      try {
        const res = await nexoSigning.gerarRelatorioEvidenciasPdf(id);
        await sincronizarWorkspaceSupabase(usuarioAtual);
        if (res.signed_url) window.open(res.signed_url, '_blank', 'noopener,noreferrer');
        mostrarToast('Relatório de evidências em PDF gerado e salvo!', 'success');
      } catch (erro) {
        mostrarToast(erro.message || 'Erro ao gerar relatório de evidências.', 'error');
      } finally {
        btnGenEvidence.disabled = false;
        btnGenEvidence.textContent = origTxt;
      }
      return;
    }

    const btnImportExt = alvo.closest('[data-import-external-pdf]');
    if (btnImportExt) {
      const id = btnImportExt.dataset.importExternalPdf;
      const ctr = estado.contratos.find((c) => c.id === id);
      const modality = (ctr?.modalidade === 'icp_brasil' || ctr?.modalidade === 'govbr_externo')
        ? ctr.modalidade
        : (window.confirm('Clique OK para GOV.BR externo ou Cancelar para ICP-Brasil (PAdES).') ? 'govbr_externo' : 'icp_brasil');
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = 'application/pdf,.pdf';
      input.onchange = async () => {
        const file = input.files?.[0];
        if (!file) return;
        try {
          const res = await nexoSigning.importarPdfExterno(usuarioAtual.id, id, file, modality);
          await sincronizarWorkspaceSupabase(usuarioAtual);
          mostrarToast(`PDF ${modality === 'govbr_externo' ? 'GOV.BR' : 'ICP-Brasil'} preservado! SHA-256 registrado. Valide em validar.iti.gov.br.`, 'success');
          if (res?.validation?.notes) {
            window.alert(`${res.validation.notes}\n\nSHA-256: ${res.sha256}`);
          }
        } catch (erro) {
          mostrarToast(erro.message || 'Falha ao importar PDF externo.', 'error');
        }
      };
      input.click();
      return;
    }

    if (alvo.closest('#btn-confirmar-envio-simulado') && envioAtual.contratoId) {
      const ctr = estado.contratos.find((c) => c.id === envioAtual.contratoId);
      if (ctr) {
        const nomeCanal = envioAtual.canal === 'whatsapp' ? 'WhatsApp' : 'E-mail';
        registrarEvento(ctr, 'envio', `Link individual reenviado via ${nomeCanal} para ${ctr.signatarios.cliente.nome} (simulação).`);
        salvarEstado(estado);
        renderizarTudo();
        if (!document.getElementById('modal-visualizar-contrato').hidden && detalheAtual.contratoId === ctr.id) {
          renderizarConteudoDetalhes(ctr);
        }
        fecharModal('modal-enviar-link');
        mostrarToast(`Envio por ${nomeCanal} registrado no histórico (simulação).`, 'success');
      }
      return;
    }

    const btnDlPdf = alvo.closest('[data-download-pdf]');
    if (btnDlPdf) {
      const ctr = estado.contratos.find((c) => c.id === btnDlPdf.dataset.downloadPdf);
      if (ctr) {
        try {
          const info = await obterOuGerarUrlPdf(ctr, btnDlPdf.dataset.pdfType || 'original');
          baixarBlob(info.blob, info.nome);
          mostrarToast(`Download iniciado: ${info.nome}`, 'info');
        } catch (erro) {
          mostrarToast(`Não foi possível baixar o PDF: ${erro.message}`, 'error');
        }
      }
      return;
    }

    const btnViewEv = alvo.closest('[data-view-evidence]');
    if (btnViewEv) { abrirModalEvidencias(btnViewEv.dataset.viewEvidence); return; }

    const btnDlEv = alvo.closest('[data-download-evidence]');
    if (btnDlEv) { baixarEvidenciasJson(btnDlEv.dataset.downloadEvidence); return; }

    const btnArch = alvo.closest('[data-archive-contract]');
    if (btnArch) {
      const ctr = estado.contratos.find((c) => c.id === btnArch.dataset.archiveContract);
      if (ctr) {
        if (usuarioAtual && ctr.ownerId) {
          try {
            await nexoDb.atualizarContrato(ctr.id, { arquivado: true });
            await nexoDb.registrarEvento(usuarioAtual.id, ctr.id, 'arquivo', 'Contrato movido para o Arquivo.');
            await sincronizarWorkspaceSupabase(usuarioAtual);
            fecharModal('modal-visualizar-contrato');
            mostrarToast(`Contrato ${ctr.codigo} arquivado.`, 'success');
          } catch (erro) {
            mostrarToast(`Erro ao arquivar: ${erro.message}`, 'error');
          }
          return;
        }
        ctr.arquivado = true;
        registrarEvento(ctr, 'arquivo', 'Contrato movido para o Arquivo.');
        salvarEstado(estado);
        renderizarTudo();
        fecharModal('modal-visualizar-contrato');
        mostrarToast(`Contrato ${ctr.codigo} arquivado.`, 'success');
      }
      return;
    }

    const btnRest = alvo.closest('[data-restore-contract]');
    if (btnRest) {
      const ctr = estado.contratos.find((c) => c.id === btnRest.dataset.restoreContract);
      if (ctr) {
        if (usuarioAtual && ctr.ownerId) {
          try {
            await nexoDb.atualizarContrato(ctr.id, { arquivado: false });
            await nexoDb.registrarEvento(usuarioAtual.id, ctr.id, 'arquivo', 'Contrato restaurado para a lista ativa.');
            await sincronizarWorkspaceSupabase(usuarioAtual);
            fecharModal('modal-visualizar-contrato');
            mostrarToast(`Contrato ${ctr.codigo} restaurado.`, 'success');
          } catch (erro) {
            mostrarToast(`Erro ao restaurar: ${erro.message}`, 'error');
          }
          return;
        }
        ctr.arquivado = false;
        registrarEvento(ctr, 'arquivo', 'Contrato restaurado para a lista ativa.');
        salvarEstado(estado);
        renderizarTudo();
        fecharModal('modal-visualizar-contrato');
        mostrarToast(`Contrato ${ctr.codigo} restaurado.`, 'success');
      }
      return;
    }

    const btnDel = alvo.closest('[data-delete-contract]');
    if (btnDel) {
      const id = btnDel.dataset.deleteContract;
      const ctr = estado.contratos.find((c) => c.id === id);
      if (ctr && window.confirm(`Excluir "${ctr.titulo}" (${ctr.codigo})?`)) {
        if (usuarioAtual && ctr.ownerId) {
          try {
            await nexoDb.excluirContrato(ctr);
            removerPdfEmMemoria(`${id}:original`);
            removerPdfEmMemoria(`${id}:modified`);
            removerPdfEmMemoria(`${id}:final`);
            await sincronizarWorkspaceSupabase(usuarioAtual);
            fecharModal('modal-visualizar-contrato');
            mostrarToast(`Contrato ${ctr.codigo} excluído.`, 'info');
          } catch (erro) {
            mostrarToast(`Erro ao excluir: ${erro.message}`, 'error');
          }
          return;
        }
        try {
          await Promise.all(['original', 'modified', 'final'].map((tipo) => removerPdfPersistente(`${id}:${tipo}`)));
        } catch (erro) {
          mostrarToast(`Não foi possível remover os PDFs persistidos: ${erro.message}`, 'error');
          return;
        }
        removerPdfEmMemoria(`${id}:original`);
        removerPdfEmMemoria(`${id}:modified`);
        removerPdfEmMemoria(`${id}:final`);
        estado.contratos = estado.contratos.filter((c) => c.id !== id);
        salvarEstado(estado);
        renderizarTudo();
        fecharModal('modal-visualizar-contrato');
        mostrarToast(`Contrato ${ctr.codigo} excluído.`, 'info');
      }
      return;
    }

    const btnCli = alvo.closest('[data-filter-client]');
    if (btnCli) {
      filtros.clienteIdFiltro = btnCli.dataset.filterClient;
      filtros.statusContratos = 'todos';
      filtros.buscaContratos = '';
      document.getElementById('busca-contratos').value = '';
      renderizarTabelaContratos();
      navegarPara('contratos');
      return;
    }

    const pillStatus = alvo.closest('#filtros-status .filter-pill');
    if (pillStatus) {
      filtros.statusContratos = pillStatus.dataset.status;
      renderizarTabelaContratos();
      return;
    }

    const pillPending = alvo.closest('#filtros-pendentes .filter-pill');
    if (pillPending) {
      filtros.pendentes = pillPending.dataset.pendingFilter;
      renderizarPendentes();
      return;
    }

    const btnDocCat = alvo.closest('[data-doc-category]');
    if (btnDocCat) {
      filtros.bibliotecaCategoria = btnDocCat.dataset.docCategory;
      renderizarBiblioteca();
    }
  });

  // Buscas em tempo real
  document.getElementById('busca-contratos')?.addEventListener('input', (e) => {
    filtros.buscaContratos = e.target.value;
    renderizarTabelaContratos();
  });
  document.getElementById('busca-clientes')?.addEventListener('input', (e) => {
    filtros.buscaClientes = e.target.value;
    renderizarClientes();
  });
  document.getElementById('busca-biblioteca')?.addEventListener('input', (e) => {
    filtros.buscaBiblioteca = e.target.value;
    renderizarBiblioteca();
  });
  document.getElementById('btn-limpar-filtro-cliente')?.addEventListener('click', () => {
    filtros.clienteIdFiltro = null;
    renderizarTabelaContratos();
  });

  // Formulário de Novo Cliente
  document.getElementById('form-novo-cliente')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const nome = document.getElementById('cliente-nome').value.trim();
    const empresa = document.getElementById('cliente-empresa').value.trim();
    const email = document.getElementById('cliente-email').value.trim();
    const whatsapp = document.getElementById('cliente-whatsapp').value.trim();
    const cpfCnpj = document.getElementById('cliente-cpfcnpj').value.trim();
    const cargo = document.getElementById('cliente-cargo').value.trim();

    let ok = true;
    document.getElementById('erro-cliente-nome').textContent = nome ? '' : (ok = false, 'Informe o nome completo.');
    document.getElementById('erro-cliente-email').textContent = email && email.includes('@') ? '' : (ok = false, 'Informe um e-mail válido.');
    document.getElementById('erro-cliente-whatsapp').textContent = whatsapp ? '' : (ok = false, 'Informe o WhatsApp.');
    if (!ok) return;

    if (usuarioAtual) {
      try {
        const novo = await nexoDb.criarCliente(usuarioAtual.id, {
          nome,
          empresa,
          email,
          whatsapp,
          cpfCnpj,
          cargo: cargo || 'Signatário',
          segmento: cargo || 'Cliente'
        });
        estado.clientes.unshift(novo);
        renderizarTudo();
        e.target.reset();
        fecharModal('modal-novo-cliente');
        mostrarToast(`Cliente "${empresa || nome}" cadastrado no Supabase.`, 'success');
      } catch (erro) {
        mostrarToast(`Erro ao cadastrar cliente: ${erro.message}`, 'error');
      }
      return;
    }

    estado.clientes.unshift({
      id: `cli-${Date.now()}`,
      nome,
      empresa,
      email,
      whatsapp,
      cpfCnpj,
      cargo: cargo || 'Signatário',
      segmento: cargo || 'Cliente'
    });
    salvarEstado(estado);
    renderizarTudo();
    e.target.reset();
    fecharModal('modal-novo-cliente');
    mostrarToast(`Cliente "${empresa || nome}" cadastrado.`, 'success');
  });

  // Formulário de Perfil do Administrador
  document.getElementById('form-perfil')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const nome = document.getElementById('config-nome').value.trim();
    if (!nome) { mostrarToast('Informe o nome do administrador.', 'info'); return; }
    estado.perfil.nome = nome;
    estado.perfil.email = document.getElementById('config-email').value.trim();
    estado.perfil.whatsapp = document.getElementById('config-whatsapp').value.trim();
    estado.perfil.documento = document.getElementById('config-documento').value.trim();
    if (usuarioAtual) {
      try {
        await nexoDb.salvarPerfil(usuarioAtual.id, estado.perfil, estado.preferencias);
        renderizarCabecalhoEPerfil();
        mostrarToast('Dados do administrador salvos no Supabase.', 'success');
      } catch (erro) {
        mostrarToast(`Erro ao salvar perfil: ${erro.message}`, 'error');
      }
      return;
    }
    salvarEstado(estado);
    renderizarCabecalhoEPerfil();
    mostrarToast('Dados do administrador atualizados localmente.', 'success');
  });

  document.getElementById('select-provedor-padrao')?.addEventListener('change', async (e) => {
    estado.preferencias.provedorPadrao = e.target.value;
    if (usuarioAtual) {
      try {
        await nexoDb.salvarPerfil(usuarioAtual.id, estado.perfil, estado.preferencias);
      } catch (erro) {
        mostrarToast(`Erro ao salvar preferência: ${erro.message}`, 'error');
        return;
      }
    } else {
      salvarEstado(estado);
    }
    mostrarToast(`Provedor padrão definido: ${PROVEDORES_DISPONIVEIS[e.target.value]?.nome}.`, 'info');
  });

  document.getElementById('toggle-tabela-compacta')?.addEventListener('change', async (e) => {
    estado.preferencias.tabelaCompacta = e.target.checked;
    aplicarPreferencias();
    if (usuarioAtual) {
      try {
        await nexoDb.salvarPerfil(usuarioAtual.id, estado.perfil, estado.preferencias);
      } catch (erro) {
        mostrarToast(`Erro ao salvar preferência: ${erro.message}`, 'error');
      }
    } else {
      salvarEstado(estado);
    }
  });

  document.getElementById('btn-restaurar-dados')?.addEventListener('click', () => {
    if (!window.confirm('Restaurar os dados fictícios iniciais da versão PDF do NEXO?')) return;
    estado = obterDadosIniciais();
    filtros.buscaContratos = '';
    filtros.statusContratos = 'todos';
    filtros.clienteIdFiltro = null;
    filtros.buscaClientes = '';
    filtros.pendentes = 'todas';
    filtros.bibliotecaCategoria = 'original';
    filtros.buscaBiblioteca = '';
    ['busca-contratos', 'busca-clientes', 'busca-biblioteca'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.value = '';
    });
    salvarEstado(estado);
    renderizarTudo();
    mostrarToast('Dados de demonstração restaurados.', 'success');
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      fecharTodosModais();
      fecharMenuMobile();
    }
  });
}

/* Inicialização */
document.addEventListener('DOMContentLoaded', async () => {
  configurarEventosAuth();
  configurarEventos();
  inicializarNavegacao();

  if (!modoSupabaseAtivo()) {
    exibirWorkspaceAutenticado();
    renderizarTudo();
    mostrarToast('SDK do Supabase não carregado. Operando em modo local.', 'info');
    return;
  }

  try {
    nexoAuth.aoMudarEstado(async (event, session) => {
      if (event === 'PASSWORD_RECOVERY') {
        exibirTelaAuth('nova-senha');
        return;
      }
      if (session?.user) {
        const trocouUsuario = usuarioAtual?.id !== session.user.id;
        usuarioAtual = session.user;
        exibirWorkspaceAutenticado();
        if (trocouUsuario || !estado.contratos.length && !estado.clientes.length) {
          try {
            await sincronizarWorkspaceSupabase(session.user);
          } catch (erro) {
            mostrarToast(`Erro ao carregar workspace: ${erro.message}`, 'error');
          }
        }
      } else {
        usuarioAtual = null;
        limparCachePdfsSessao();
        estado = criarEstadoVazio();
        exibirTelaAuth('login');
      }
    });

    const session = await nexoAuth.obterSessao();
    if (session?.user) {
      usuarioAtual = session.user;
      exibirWorkspaceAutenticado();
      await sincronizarWorkspaceSupabase(session.user);
    } else {
      exibirTelaAuth('login');
    }
  } catch (erro) {
    exibirTelaAuth('login', `Não foi possível conectar ao Supabase: ${erro.message}`, 'error');
  }
});
