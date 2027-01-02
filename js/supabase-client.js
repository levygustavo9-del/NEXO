/* ==========================================================================
   NEXO — supabase-client.js
   Camada oficial de conexão com o backend real no Supabase:
   - Auth (cadastro, login, logout, recuperação e redefinição de senha)
   - PostgreSQL com RLS estrita (profiles, clients, contracts, documents, etc.)
   - Storage privado (nexo-documents) com URLs assinadas temporárias
   - Edge Functions seguras (Clicksign API v3 + notificações nativas)

   SEGURANÇA:
   Este arquivo contém SOMENTE a URL do projeto e a Publishable Key
   (sb_publishable_...), projetada para uso no navegador com RLS ativa.
   NUNCA coloque sb_secret_..., service_role ou tokens da Clicksign aqui.
   ========================================================================== */

const SUPABASE_CONFIG = {
  url: 'https://rvegnbniyhsdqnugflmo.supabase.co',
  publishableKey: 'sb_publishable_ar7oH7BSyc_IlDivTCj2Jg_o5-j4CTO',
  bucket: 'nexo-documents',
  limitePdfBytes: 20 * 1024 * 1024
};

/* Instância única do cliente Supabase (criada quando o SDK estiver carregado) */
let _nexoSupabase = null;

function obterClienteSupabase() {
  if (_nexoSupabase) return _nexoSupabase;
  if (!window.supabase?.createClient) {
    throw new Error('SDK do Supabase não foi carregado. Verifique sua conexão com a internet.');
  }
  _nexoSupabase = window.supabase.createClient(SUPABASE_CONFIG.url, SUPABASE_CONFIG.publishableKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
      storageKey: 'nexo_auth_session'
    }
  });
  return _nexoSupabase;
}

/**
 * obterRedirectUrl()
 * Calcula dinamicamente a URL base atual (funciona tanto no GitHub Pages
 * em https://levygustavo9-del.github.io/NEXO/ quanto em localhost).
 */
function obterRedirectUrl() {
  return `${window.location.origin}${window.location.pathname}`;
}

/**
 * sanitizarNomeArquivo(nome)
 * Remove caracteres especiais/acentos problemáticos em caminhos de Storage.
 */
function sanitizarNomeArquivo(nome) {
  return String(nome || 'documento.pdf')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 120) || 'documento.pdf';
}

/* ==========================================================================
   AUTENTICAÇÃO REAL (Supabase Auth)
   ========================================================================== */
const nexoAuth = {
  async obterSessao() {
    const sb = obterClienteSupabase();
    const { data, error } = await sb.auth.getSession();
    if (error) throw error;
    return data.session;
  },

  async cadastrar({ nome, email, senha }) {
    const sb = obterClienteSupabase();
    const { data, error } = await sb.auth.signUp({
      email,
      password: senha,
      options: {
        emailRedirectTo: obterRedirectUrl(),
        data: { nome: String(nome || '').trim() }
      }
    });
    if (error) throw error;
    return data;
  },

  async entrar({ email, senha }) {
    const sb = obterClienteSupabase();
    const { data, error } = await sb.auth.signInWithPassword({ email, password: senha });
    if (error) throw error;
    return data;
  },

  async sair() {
    const sb = obterClienteSupabase();
    const { error } = await sb.auth.signOut();
    if (error) throw error;
  },

  async solicitarRecuperacaoSenha(email) {
    const sb = obterClienteSupabase();
    const { error } = await sb.auth.resetPasswordForEmail(email, {
      redirectTo: obterRedirectUrl()
    });
    if (error) throw error;
  },

  async atualizarSenha(novaSenha) {
    const sb = obterClienteSupabase();
    const { data, error } = await sb.auth.updateUser({ password: novaSenha });
    if (error) throw error;
    return data;
  },

  aoMudarEstado(callback) {
    const sb = obterClienteSupabase();
    return sb.auth.onAuthStateChange(callback);
  }
};

/* ==========================================================================
   STORAGE PRIVADO (Bucket: nexo-documents)
   Caminho obrigatório: <owner_id>/<contract_id>/<categoria>/<arquivo>
   ========================================================================== */
const nexoStorage = {
  async enviarArquivo(ownerId, contractId, categoria, nomeArquivo, blob, mimeType = 'application/pdf') {
    const sb = obterClienteSupabase();
    const limpo = sanitizarNomeArquivo(nomeArquivo);
    const storagePath = `${ownerId}/${contractId}/${categoria}/${limpo}`;
    const { error } = await sb.storage
      .from(SUPABASE_CONFIG.bucket)
      .upload(storagePath, blob, {
        contentType: mimeType,
        upsert: categoria === 'preparado'
      });
    if (error) throw new Error(`Erro ao enviar arquivo para o Storage: ${error.message}`);
    return storagePath;
  },

  async baixarArquivo(storagePath) {
    const sb = obterClienteSupabase();
    const { data, error } = await sb.storage
      .from(SUPABASE_CONFIG.bucket)
      .download(storagePath);
    if (error) throw new Error(`Erro ao baixar arquivo protegido: ${error.message}`);
    return data;
  },

  async gerarUrlTemporaria(storagePath, segundos = 300) {
    const sb = obterClienteSupabase();
    const { data, error } = await sb.storage
      .from(SUPABASE_CONFIG.bucket)
      .createSignedUrl(storagePath, segundos);
    if (error) throw new Error(`Erro ao gerar URL assinada temporária: ${error.message}`);
    return data.signedUrl;
  },

  async removerArquivos(paths) {
    const validos = (paths || []).filter(Boolean);
    if (!validos.length) return;
    const sb = obterClienteSupabase();
    const { error } = await sb.storage.from(SUPABASE_CONFIG.bucket).remove(validos);
    if (error) console.warn('Falha ao limpar arquivos no Storage:', error.message);
  }
};

/* ==========================================================================
   MAPEAMENTO BANCO -> INTERFACE (mantém compatibilidade com app.js e editor)
   ========================================================================== */
function mapearDocumentoDb(doc) {
  if (!doc) return null;
  return {
    id: doc.id,
    nome: doc.nome_arquivo,
    tamanhoBytes: Number(doc.tamanho_bytes) || 0,
    paginas: Number(doc.paginas) || 1,
    sha256: doc.sha256 || '',
    origem: doc.origem || 'upload',
    versao: Number(doc.versao) || 1,
    storagePath: doc.storage_path,
    storageBucket: doc.storage_bucket || SUPABASE_CONFIG.bucket,
    mimeType: doc.mime_type || 'application/pdf',
    criadoEm: doc.created_at
  };
}

function mapearContratoDb(row) {
  const docs = row.contract_documents || [];
  const orig = docs.find((d) => d.tipo === 'original') || null;
  const modified = docs
    .filter((d) => d.tipo === 'preparado')
    .sort((a, b) => (b.versao || 1) - (a.versao || 1))[0] || null;
  const final = docs
    .filter((d) => d.tipo === 'final_assinado')
    .sort((a, b) => (b.versao || 1) - (a.versao || 1))[0] || null;
  const evid = docs
    .filter((d) => d.tipo === 'evidencias')
    .sort((a, b) => (b.versao || 1) - (a.versao || 1))[0] || null;

  const signers = row.contract_signers || [];
  const admRow = signers.find((s) => s.papel === 'admin');
  const cliRow = signers.find((s) => s.papel === 'cliente');

  const eventos = (row.contract_events || [])
    .map((e) => ({
      id: e.id,
      tipo: e.tipo,
      descricao: e.descricao,
      origem: e.origem,
      dataHora: e.created_at
    }))
    .sort((a, b) => (a.dataHora || '').localeCompare(b.dataHora || ''));

  const posicoesAssinatura = (row.contract_signature_positions || []).map((p) => ({
    id: p.id,
    signatario: p.signer_role,
    pagina: Number(p.pagina) || 1,
    area: p.area || 'personalizado',
    x: p.x !== null && p.x !== undefined ? Number(p.x) : 0.1,
    y: p.y !== null && p.y !== undefined ? Number(p.y) : 0.78,
    largura: p.largura !== null && p.largura !== undefined ? Number(p.largura) : 0.34,
    altura: p.altura !== null && p.altura !== undefined ? Number(p.altura) : 0.08
  }));

  const textosPdf = (row.contract_editor_fields || []).map((t) => ({
    id: t.id,
    pagina: Number(t.pagina) || 1,
    tipo: t.tipo || 'texto',
    campoChave: t.campo_chave || '',
    texto: t.texto || '',
    x: Number(t.x) || 0.1,
    y: Number(t.y) || 0.1,
    largura: Number(t.largura) || 0.3,
    tamanhoFonte: Number(t.tamanho_fonte) || 12
  }));

  return {
    id: row.id,
    ownerId: row.owner_id,
    codigo: row.codigo,
    titulo: row.titulo,
    clienteId: row.client_id,
    provedor: row.modalidade || row.provedor || 'nexo_propria',
    modalidade: row.modalidade || row.provedor || 'nexo_propria',
    status: row.status,
    arquivado: Boolean(row.arquivado),
    enviadoEm: row.enviado_em || row.created_at,
    ultimaAtualizacao: row.ultima_atualizacao || row.updated_at || row.created_at,
    observacoes: row.observacoes || '',
    canaisEnvio: Array.isArray(row.canais_envio) ? row.canais_envio : ['email'],
    documentVersions: row.document_versions || [],
    signatureRequests: row.signature_requests || [],
    signatureEvidences: row.signature_evidences || [],
    externalValidations: row.external_signature_validations || [],
    documento: {
      original: mapearDocumentoDb(orig),
      modified: mapearDocumentoDb(modified),
      final: mapearDocumentoDb(final),
      evidencias: mapearDocumentoDb(evid)
    },
    signatarios: {
      admin: admRow ? {
        id: admRow.id,
        nome: admRow.nome,
        email: admRow.email,
        ordem: admRow.ordem,
        status: admRow.status,
        assinadoEm: admRow.assinado_em,
        signingUrl: admRow.signing_url,
        providerSignerId: admRow.provider_signer_id
      } : { nome: '', email: '', ordem: 1, status: 'pendente', assinadoEm: null },
      cliente: cliRow ? {
        id: cliRow.id,
        nome: cliRow.nome,
        email: cliRow.email,
        whatsapp: cliRow.whatsapp || '',
        cpfCnpj: cliRow.cpf_cnpj || '',
        ordem: cliRow.ordem,
        status: cliRow.status,
        assinadoEm: cliRow.assinado_em,
        signingUrl: cliRow.signing_url,
        providerSignerId: cliRow.provider_signer_id,
        linkExpiraEm: cliRow.link_expira_em
      } : { nome: '', email: '', whatsapp: '', cpfCnpj: '', ordem: 2, status: 'aguardando_ordem', assinadoEm: null }
    },
    posicoesAssinatura,
    textosPdf,
    camposContrato: {
      nomeContratante: cliRow?.nome || '',
      cpfCnpj: cliRow?.cpf_cnpj || '',
      data: formatarDataBrSimples(row.created_at)
    },
    envelope: row.provider_envelope_id ? {
      provedorId: row.provedor || 'clicksign',
      provedorNome: PROVEDORES_DISPONIVEIS[row.provedor]?.nome || 'Clicksign',
      envelopeId: row.provider_envelope_id,
      modo: 'real',
      linkAdmin: admRow?.signing_url || null,
      linkCliente: cliRow?.signing_url || null,
      criadoEm: row.enviado_em || row.created_at
    } : null,
    eventos,
    notificacoes: row.notification_logs || []
  };
}

function formatarDataBrSimples(iso) {
  if (!iso) return new Date().toLocaleDateString('pt-BR');
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? new Date().toLocaleDateString('pt-BR') : d.toLocaleDateString('pt-BR');
}

/* ==========================================================================
   BANCO DE DADOS REAL (PostgreSQL + RLS)
   ========================================================================== */
const nexoDb = {
  async carregarWorkspace(user) {
    const sb = obterClienteSupabase();

    // 1) Perfil do usuário
    let { data: profile, error: pErr } = await sb
      .from('profiles')
      .select('*')
      .eq('id', user.id)
      .maybeSingle();
    if (pErr) throw pErr;

    if (!profile) {
      const novoPerfil = {
        id: user.id,
        nome: user.user_metadata?.nome || (user.email || '').split('@')[0] || 'Usuário',
        email: user.email || ''
      };
      const ins = await sb.from('profiles').insert(novoPerfil).select().single();
      if (ins.error) throw ins.error;
      profile = ins.data;
    }

    // 2) Clientes do usuário
    const { data: clientsRows, error: cErr } = await sb
      .from('clients')
      .select('*')
      .order('created_at', { ascending: false });
    if (cErr) throw cErr;

    // 3) Contratos completos com relacionamentos
    const { data: contractsRows, error: ctrErr } = await sb
      .from('contracts')
      .select(`
        *,
        contract_documents(*),
        contract_signers(*),
        contract_signature_positions(*),
        contract_editor_fields(*),
        contract_events(*),
        notification_logs(*),
        document_versions(*),
        signature_requests(*),
        signature_evidences(*),
        external_signature_validations(*)
      `)
      .order('ultima_atualizacao', { ascending: false });
    if (ctrErr) throw ctrErr;

    return {
      perfil: {
        nome: profile.nome || (user.email || '').split('@')[0],
        email: profile.email || user.email || '',
        whatsapp: profile.whatsapp || '',
        documento: profile.documento || ''
      },
      preferencias: {
        provedorPadrao: profile.provedor_padrao || 'clicksign',
        tabelaCompacta: Boolean(profile.tabela_compacta)
      },
      clientes: (clientsRows || []).map((c) => ({
        id: c.id,
        nome: c.nome,
        empresa: c.empresa || '',
        email: c.email,
        whatsapp: c.whatsapp || '',
        cpfCnpj: c.cpf_cnpj || '',
        cargo: c.cargo || '',
        segmento: c.segmento || ''
      })),
      contratos: (contractsRows || []).map(mapearContratoDb)
    };
  },

  async salvarPerfil(userId, perfil, preferencias) {
    const sb = obterClienteSupabase();
    const { error } = await sb
      .from('profiles')
      .update({
        nome: perfil.nome,
        email: perfil.email,
        whatsapp: perfil.whatsapp || '',
        documento: perfil.documento || '',
        provedor_padrao: preferencias.provedorPadrao || 'clicksign',
        tabela_compacta: Boolean(preferencias.tabelaCompacta)
      })
      .eq('id', userId);
    if (error) throw error;
  },

  async criarCliente(ownerId, dados) {
    const sb = obterClienteSupabase();
    const { data, error } = await sb
      .from('clients')
      .insert({
        owner_id: ownerId,
        nome: dados.nome,
        empresa: dados.empresa || '',
        email: dados.email,
        whatsapp: dados.whatsapp || '',
        cpf_cnpj: dados.cpfCnpj || '',
        cargo: dados.cargo || '',
        segmento: dados.segmento || dados.cargo || 'Cliente'
      })
      .select()
      .single();
    if (error) throw error;
    return {
      id: data.id,
      nome: data.nome,
      empresa: data.empresa || '',
      email: data.email,
      whatsapp: data.whatsapp || '',
      cpfCnpj: data.cpf_cnpj || '',
      cargo: data.cargo || '',
      segmento: data.segmento || ''
    };
  },

  async proximoCodigoContrato() {
    const sb = obterClienteSupabase();
    const { data, error } = await sb.rpc('next_contract_code');
    if (error) throw error;
    return data;
  },

  async criarContratoCompleto({ ownerId, codigo, titulo, cliente, adminPerfil, provedor, observacoes, canais, arquivoBlob, nomeArquivo, tamanhoBytes, paginas, sha256 }) {
    const sb = obterClienteSupabase();
    const agora = new Date().toISOString();

    // 1) Cria linha do contrato
    const { data: ctrRow, error: ctrErr } = await sb
      .from('contracts')
      .insert({
        owner_id: ownerId,
        client_id: cliente.id,
        codigo,
        titulo,
        status: 'rascunho',
        provedor: provedor || 'clicksign',
        observacoes: observacoes || '',
        canais_envio: canais.length ? canais : ['email'],
        ultima_atualizacao: agora
      })
      .select()
      .single();
    if (ctrErr) throw ctrErr;

    try {
      // 2) Envia PDF original para o Storage privado (imutável)
      const storagePath = await nexoStorage.enviarArquivo(ownerId, ctrRow.id, 'original', nomeArquivo, arquivoBlob, 'application/pdf');

      // 3) Registra metadados do PDF original
      const { error: docErr } = await sb.from('contract_documents').insert({
        owner_id: ownerId,
        contract_id: ctrRow.id,
        tipo: 'original',
        nome_arquivo: nomeArquivo,
        storage_path: storagePath,
        mime_type: 'application/pdf',
        tamanho_bytes: tamanhoBytes,
        paginas: paginas || 1,
        sha256: sha256 || null,
        versao: 1,
        is_immutable: true,
        origem: 'upload'
      });
      if (docErr) throw docErr;

      // 4) Cadastra signatários na ordem padrão (1º Admin -> 2º Cliente)
      const { error: sigErr } = await sb.from('contract_signers').insert([
        {
          owner_id: ownerId,
          contract_id: ctrRow.id,
          papel: 'admin',
          ordem: 1,
          nome: adminPerfil.nome,
          email: adminPerfil.email,
          whatsapp: adminPerfil.whatsapp || '',
          cpf_cnpj: adminPerfil.documento || '',
          status: 'pendente'
        },
        {
          owner_id: ownerId,
          contract_id: ctrRow.id,
          papel: 'cliente',
          ordem: 2,
          nome: cliente.nome,
          email: cliente.email,
          whatsapp: cliente.whatsapp || '',
          cpf_cnpj: cliente.cpfCnpj || '',
          status: 'aguardando_ordem'
        }
      ]);
      if (sigErr) throw sigErr;

      // 5) Registra evento inicial
      await sb.from('contract_events').insert({
        owner_id: ownerId,
        contract_id: ctrRow.id,
        tipo: 'upload',
        descricao: `PDF original "${nomeArquivo}" salvo no Storage privado.`,
        origem: 'usuario'
      });

      return ctrRow.id;
    } catch (erro) {
      // Rollback manual caso upload ou inserções filhas falhem
      await sb.from('contracts').delete().eq('id', ctrRow.id);
      throw erro;
    }
  },

  async salvarPreparacao({ ownerId, contrato, modifiedBlob, nomeModificado, posicoes, textos }) {
    const sb = obterClienteSupabase();
    const agora = new Date().toISOString();
    const versao = (contrato.documento?.modified?.versao || 0) + 1;
    const storagePath = await nexoStorage.enviarArquivo(ownerId, contrato.id, 'preparado', nomeModificado, modifiedBlob, 'application/pdf');

    const { error: docErr } = await sb.from('contract_documents').insert({
      owner_id: ownerId,
      contract_id: contrato.id,
      tipo: 'preparado',
      nome_arquivo: nomeModificado,
      storage_path: storagePath,
      mime_type: 'application/pdf',
      tamanho_bytes: modifiedBlob.size,
      paginas: contrato.documento?.original?.paginas || 1,
      versao,
      is_immutable: false,
      origem: 'editor'
    });
    if (docErr) throw docErr;

    // Substitui posições de assinatura do contrato
    await sb.from('contract_signature_positions').delete().eq('contract_id', contrato.id);
    if (posicoes?.length) {
      const { error: posErr } = await sb.from('contract_signature_positions').insert(
        posicoes.map((p) => ({
          owner_id: ownerId,
          contract_id: contrato.id,
          signer_role: p.signatario === 'admin' ? 'admin' : 'cliente',
          pagina: Number(p.pagina) || 1,
          area: p.area || 'personalizado',
          x: p.x ?? 0.1,
          y: p.y ?? 0.78,
          largura: p.largura ?? 0.34,
          altura: p.altura ?? 0.08
        }))
      );
      if (posErr) throw posErr;
    }

    // Substitui campos de texto do editor
    await sb.from('contract_editor_fields').delete().eq('contract_id', contrato.id);
    if (textos?.length) {
      const { error: txtErr } = await sb.from('contract_editor_fields').insert(
        textos.map((t) => ({
          owner_id: ownerId,
          contract_id: contrato.id,
          pagina: Number(t.pagina) || 1,
          tipo: t.tipo || 'texto',
          campo_chave: t.campoChave || null,
          texto: t.texto || '',
          x: t.x ?? 0.1,
          y: t.y ?? 0.1,
          largura: t.largura ?? 0.3,
          tamanho_fonte: t.tamanhoFonte ?? 12
        }))
      );
      if (txtErr) throw txtErr;
    }

    await sb.from('contracts').update({ ultima_atualizacao: agora }).eq('id', contrato.id);
    await sb.from('contract_events').insert({
      owner_id: ownerId,
      contract_id: contrato.id,
      tipo: 'edicao_salva',
      descricao: `Versão preparada v${versao} salva no Storage privado. Original preservado.`,
      origem: 'usuario'
    });
  },

  async atualizarContrato(contractId, patch) {
    const sb = obterClienteSupabase();
    const { error } = await sb
      .from('contracts')
      .update({ ...patch, ultima_atualizacao: new Date().toISOString() })
      .eq('id', contractId);
    if (error) throw error;
  },

  async registrarEvento(ownerId, contractId, tipo, descricao, metadata = {}) {
    const sb = obterClienteSupabase();
    const { error } = await sb.from('contract_events').insert({
      owner_id: ownerId,
      contract_id: contractId,
      tipo,
      descricao,
      origem: 'usuario',
      metadata
    });
    if (error) throw error;
  },

  async excluirContrato(contrato) {
    const sb = obterClienteSupabase();
    // Remove arquivos editáveis/originais do Storage (finais do provedor preservados)
    const paths = [
      contrato.documento?.original?.storagePath,
      contrato.documento?.modified?.storagePath
    ].filter(Boolean);
    await nexoStorage.removerArquivos(paths);

    const { error } = await sb.from('contracts').delete().eq('id', contrato.id);
    if (error) throw error;
  }
};

/* ==========================================================================
   NÚCLEO PRÓPRIO NEXO (Edge Functions independentes — sem Clicksign/terceiros)
   ========================================================================== */
const nexoSigning = {
  async criarSolicitacoes(contractId, modality = 'nexo_propria', expiresInDays = 15) {
    const sb = obterClienteSupabase();
    const publicBaseUrl = `${window.location.origin}${window.location.pathname.replace(/\/[^/]*$/, '')}`;
    const { data, error } = await sb.functions.invoke('signing-create-requests', {
      body: {
        contract_id: contractId,
        modality,
        expires_in_days: expiresInDays,
        public_base_url: publicBaseUrl
      }
    });
    if (error) {
      let detalhe = error.message;
      try {
        const body = await error.context?.json();
        if (body?.message) detalhe = body.message;
      } catch { /* mantém mensagem */ }
      throw new Error(detalhe);
    }
    return data;
  },

  async importarPdfExterno(ownerId, contractId, file, modality) {
    const sb = obterClienteSupabase();
    const categoria = modality === 'govbr_externo' ? 'govbr_assinado' : 'icp_assinado';
    const storagePath = await nexoStorage.enviarArquivo(ownerId, contractId, categoria, file.name, file, 'application/pdf');

    const { data: docRow, error: docErr } = await sb.from('contract_documents').insert({
      owner_id: ownerId,
      contract_id: contractId,
      tipo: categoria,
      nome_arquivo: file.name,
      storage_bucket: SUPABASE_CONFIG.bucket,
      storage_path: storagePath,
      mime_type: 'application/pdf',
      tamanho_bytes: file.size,
      paginas: 1,
      versao: 1,
      is_immutable: true,
      origem: modality
    }).select().single();
    if (docErr) throw docErr;

    const { data, error } = await sb.functions.invoke('external-pdf-import', {
      body: { contract_id: contractId, document_id: docRow.id, modality }
    });
    if (error) {
      let detalhe = error.message;
      try {
        const body = await error.context?.json();
        if (body?.message) detalhe = body.message;
      } catch { /* mantém mensagem */ }
      throw new Error(detalhe);
    }
    return data;
  },

  async gerarRelatorioEvidenciasPdf(contractId) {
    const sb = obterClienteSupabase();
    const { data, error } = await sb.functions.invoke('evidence-report-pdf', {
      body: { contract_id: contractId }
    });
    if (error) {
      let detalhe = error.message;
      try {
        const body = await error.context?.json();
        if (body?.message) detalhe = body.message;
      } catch { /* mantém mensagem */ }
      throw new Error(detalhe);
    }
    return data;
  },

  async registrarValidacaoManual(validationId, status, notes, contractId) {
    const sb = obterClienteSupabase();
    const now = new Date().toISOString();
    const { error } = await sb
      .from('external_signature_validations')
      .update({
        validation_status: status,
        notes: notes || '',
        validated_at: now
      })
      .eq('id', validationId);
    if (error) throw error;

    if (status === 'valida') {
      await sb.from('contracts').update({ status: 'concluido', ultima_atualizacao: now }).eq('id', contractId);
    }
  }
};
