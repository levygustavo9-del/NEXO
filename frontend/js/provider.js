/* ==========================================================================
   NEXO — provider.js
   Responsabilidade: camada adaptadora (Adapter Pattern) que prepara o NEXO
   para futura integração com um provedor especializado de assinatura
   eletrônica — priorizando a avaliação da Clicksign, mas mantendo suporte
   conceitual para D4Sign ou ZapSign.

   IMPORTANTE:
   NENHUMA assinatura juridicamente válida, hash oficial, envio real de
   WhatsApp/e-mail ou geração de PDF assinado acontece neste arquivo.
   As funções aqui retornam estruturas compatíveis com o que o futuro backend
   vai devolver, permitindo testar todo o fluxo na interface com segurança.
   ========================================================================== */

/* Catálogo de provedores suportados pela arquitetura do NEXO */
const PROVEDORES_DISPONIVEIS = {
  clicksign: {
    id: 'clicksign',
    nome: 'Clicksign',
    status: 'Recomendado',
    descricao: 'API madura de envelopes, trilha de auditoria e múltiplos métodos de autenticação.'
  },
  d4sign: {
    id: 'd4sign',
    nome: 'D4Sign',
    status: 'Alternativa',
    descricao: 'Integração via cofres e webhooks com suporte a envio por e-mail e WhatsApp.'
  },
  zapsign: {
    id: 'zapsign',
    nome: 'ZapSign',
    status: 'Alternativa',
    descricao: 'Fluxo simplificado para links individuais e experiência mobile.'
  }
};

/* Áreas de referência para preparar posições de assinatura no PDF */
const AREAS_ASSINATURA = [
  { id: 'rodape_esquerda', label: 'Rodapé — Esquerda' },
  { id: 'rodape_centro', label: 'Rodapé — Centro' },
  { id: 'rodape_direita', label: 'Rodapé — Direita' },
  { id: 'corpo_final', label: 'Corpo do texto — Final da página' },
  { id: 'rubrica_inferior', label: 'Rubrica — Canto inferior direito' }
];

/**
 * gerarTokenSimulado(prefixo)
 * 1. O que faz: gera um identificador curto para simular IDs de envelope ou link.
 * 2. Quando é executada: ao criar envelope simulado ou link individual do cliente.
 * 3. Quais dados recebe: prefixo (string opcional).
 * 4. O que retorna: string aleatória curta (sem uso criptográfico real).
 */
function gerarTokenSimulado(prefixo = 'sim') {
  const aleatorio = Math.random().toString(36).slice(2, 10);
  return `${prefixo}_${aleatorio}`;
}

/**
 * calcularHashSHA256(arquivo)
 * 1. O que faz: calcula a impressão digital SHA-256 do PDF enviado usando a
 *    Web Crypto API nativa do navegador (sem bibliotecas externas).
 * 2. Quando é executada: após o upload de um PDF real na Etapa 1 do wizard.
 * 3. Quais dados recebe: arquivo (File ou Blob).
 * 4. O que retorna: Promise<string> com o hash hexadecimal (ou aviso se indisponível).
 */
async function calcularHashSHA256(arquivo) {
  try {
    if (!window.crypto?.subtle) {
      return 'Indisponível neste contexto (use HTTPS ou localhost)';
    }
    const buffer = await arquivo.arrayBuffer();
    const digest = await window.crypto.subtle.digest('SHA-256', buffer);
    const bytes = Array.from(new Uint8Array(digest));
    return bytes.map((b) => b.toString(16).padStart(2, '0')).join('');
  } catch {
    return 'Não calculado localmente';
  }
}

/**
 * criarEnvelopeSimulado(contrato, provedorId)
 * 1. O que faz: simula a resposta que o backend receberá ao criar um envelope
 *    no provedor de assinatura (ex.: POST /envelopes na Clicksign).
 * 2. Quando é executada: ao concluir a Etapa 4 (Revisão) do wizard.
 * 3. Quais dados recebe: contrato (objeto parcial) e provedorId (string).
 * 4. O que retorna: metadados do envelope simulado e links individuais de teste.
 */
function criarEnvelopeSimulado(contrato, provedorId = 'clicksign') {
  const provedor = PROVEDORES_DISPONIVEIS[provedorId] || PROVEDORES_DISPONIVEIS.clicksign;
  const envelopeId = gerarTokenSimulado('env');

  return {
    provedorId: provedor.id,
    provedorNome: provedor.nome,
    envelopeId,
    modo: 'simulado',
    linkAdmin: `https://assinar.nexo.demo/e/${envelopeId}/admin`,
    linkCliente: `https://assinar.nexo.demo/e/${envelopeId}/cliente-${gerarTokenSimulado('sig')}`,
    criadoEm: new Date().toISOString()
  };
}

/**
 * gerarEvidenciasSimuladas(contrato, cliente, admin)
 * 1. O que faz: monta um objeto JSON estruturado representando o relatório de
 *    evidências e trilha de auditoria que o provedor real entregará ao concluir.
 * 2. Quando é executada: quando o processo muda para "concluido" ou ao baixar
 *    o relatório de evidências na Biblioteca.
 * 3. Quais dados recebe: contrato, cliente e admin (perfil).
 * 4. O que retorna: objeto JSON claramente marcado como demonstração.
 */
function gerarEvidenciasSimuladas(contrato, cliente, admin) {
  const provedor = PROVEDORES_DISPONIVEIS[contrato.provedor] || PROVEDORES_DISPONIVEIS.clicksign;

  return {
    aviso: 'REGISTRO SIMULADO PARA FINS DE INTERFACE — SEM VALIDADE JURIDICA',
    provedor_previsto: provedor.nome,
    envelope_id: contrato.envelope?.envelopeId || 'env_simulado',
    contrato_codigo: contrato.codigo,
    contrato_titulo: contrato.titulo,
    documento_original: {
      nome: contrato.documento?.original?.nome || 'documento.pdf',
      tamanho_bytes: contrato.documento?.original?.tamanhoBytes || 0,
      sha256_local: contrato.documento?.original?.sha256 || 'nao_calculado'
    },
    documento_final: {
      nome: contrato.documento?.final?.nome || `${contrato.codigo}_assinado_simulado.pdf`,
      gerado_em: contrato.documento?.final?.criadoEm || new Date().toISOString()
    },
    ordem_assinatura: [
      {
        ordem: 1,
        papel: 'Administrador',
        nome: admin?.nome || 'Administrador',
        email: admin?.email || '',
        status: contrato.signatarios?.admin?.status || 'pendente',
        data_hora: contrato.signatarios?.admin?.assinadoEm || null,
        autenticacao: 'A definir no provedor real (ex.: e-mail/token/ICP-Brasil)'
      },
      {
        ordem: 2,
        papel: 'Cliente',
        nome: cliente?.nome || cliente?.empresa || 'Cliente',
        email: cliente?.email || '',
        whatsapp: cliente?.whatsapp || '',
        documento_identificacao: cliente?.cpfCnpj || 'Nao informado',
        status: contrato.signatarios?.cliente?.status || 'aguardando_ordem',
        data_hora: contrato.signatarios?.cliente?.assinadoEm || null,
        autenticacao: 'Link individual sem conta (a validar pelo provedor real)'
      }
    ],
    eventos: (contrato.eventos || []).map((ev) => ({
      tipo: ev.tipo,
      descricao: ev.descricao,
      data_hora: ev.dataHora
    }))
  };
}

/**
 * gerarMensagemEnvio(contrato, cliente, canal)
 * 1. O que faz: prepara o texto sugerido para encaminhar o link individual de
 *    assinatura ao cliente por WhatsApp ou e-mail.
 * 2. Quando é executada: ao abrir o modal "Enviar / Reenviar link".
 * 3. Quais dados recebe: contrato, cliente e canal ("whatsapp" ou "email").
 * 4. O que retorna: { assunto, corpo, link }.
 */
function gerarMensagemEnvio(contrato, cliente, canal = 'whatsapp') {
  const nome = (cliente?.nome || cliente?.empresa || 'Cliente').split(' ')[0];
  const link = contrato.envelope?.linkCliente || 'https://assinar.nexo.demo/s/link-simulado';

  if (canal === 'email') {
    return {
      assunto: `Assinatura pendente: ${contrato.titulo} (${contrato.codigo})`,
      corpo: `Olá, ${nome}.\n\nO contrato "${contrato.titulo}" já foi revisado e assinado pela nossa parte.\nPara visualizar o PDF e concluir sua assinatura online (sem precisar criar conta), acesse o link individual abaixo:\n\n${link}\n\n[Link demonstrativo — o envio seguro real será ativado com backend + Clicksign.]`,
      link
    };
  }

  return {
    assunto: 'Envio via WhatsApp',
    corpo: `Olá, ${nome}! Tudo bem? Já assinei o contrato "${contrato.titulo}" (${contrato.codigo}). Você pode ler o PDF e assinar online sem criar conta por este link individual:\n\n${link}\n\n(Mensagem simulada — integração real em breve.)`,
    link
  };
}
