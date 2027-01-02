/* ==========================================================================
   NEXO — data.js
   Responsabilidade: concentrar o modelo de dados, constantes de status,
   dados fictícios realistas (com PDF original, final e evidências separados)
   e a persistência local via localStorage.

   NOTA SOBRE EVOLUÇÃO:
   Nesta versão (v2), cada contrato gira em torno de um arquivo PDF importado,
   com ordem de assinatura (1º Administrador -> 2º Cliente), histórico de
   eventos e estrutura preparada para integração futura com Clicksign.
   ========================================================================== */

/* Chave atual do armazenamento local */
const STORAGE_KEY = 'nexo_estado_v2';

/*
  Status possíveis do processo de assinatura do contrato.
  Mantemos as labels e classes CSS em um único objeto central.
*/
const STATUS_CONFIG = {
  rascunho: {
    label: 'Rascunho',
    shortLabel: 'Rascunho',
    badgeClass: 'badge--neutral'
  },
  aguardando_assinatura: {
    label: 'Aguardando assinatura',
    shortLabel: 'Aguardando',
    badgeClass: 'badge--aguardando'
  },
  aguardando_admin: {
    label: 'Aguardando minha assinatura',
    shortLabel: 'Minha assinatura',
    badgeClass: 'badge--admin'
  },
  aguardando_cliente: {
    label: 'Aguardando cliente',
    shortLabel: 'Aguardando cliente',
    badgeClass: 'badge--aguardando'
  },
  visualizado: {
    label: 'Visualizado',
    shortLabel: 'Visualizado',
    badgeClass: 'badge--aguardando'
  },
  parcialmente_assinado: {
    label: 'Parcialmente assinado',
    shortLabel: 'Parcial',
    badgeClass: 'badge--admin'
  },
  aguardando_validacao: {
    label: 'Aguardando validação',
    shortLabel: 'Validar',
    badgeClass: 'badge--admin'
  },
  concluido: {
    label: 'Concluído',
    shortLabel: 'Concluído',
    badgeClass: 'badge--finalizado'
  },
  recusado: {
    label: 'Recusado',
    shortLabel: 'Recusado',
    badgeClass: 'badge--recusado'
  },
  expirado: {
    label: 'Expirado',
    shortLabel: 'Expirado',
    badgeClass: 'badge--neutral'
  },
  cancelado: {
    label: 'Cancelado',
    shortLabel: 'Cancelado',
    badgeClass: 'badge--neutral'
  }
};

/* Status individual de cada signatário */
const STATUS_SIGNATARIO_CONFIG = {
  pendente: { label: 'Pendente', badgeClass: 'badge--admin' },
  enviado: { label: 'Link enviado', badgeClass: 'badge--aguardando' },
  visualizado: { label: 'Visualizado', badgeClass: 'badge--aguardando' },
  email_verificado: { label: 'E-mail verificado', badgeClass: 'badge--admin' },
  aguardando_ordem: { label: 'Aguardando ordem', badgeClass: 'badge--neutral' },
  aguardando_cliente: { label: 'Link pronto / pendente', badgeClass: 'badge--aguardando' },
  assinado: { label: 'Assinado', badgeClass: 'badge--finalizado' },
  recusado: { label: 'Recusado', badgeClass: 'badge--recusado' },
  expirado: { label: 'Expirado', badgeClass: 'badge--neutral' },
  revogado: { label: 'Revogado', badgeClass: 'badge--neutral' },
  cancelado: { label: 'Cancelado', badgeClass: 'badge--neutral' }
};

/**
 * criarEstadoVazio()
 * Retorna um estado limpo para usuários autenticados no Supabase,
 * evitando misturar dados fictícios locais com o workspace real.
 */
function criarEstadoVazio() {
  return {
    perfil: {
      nome: '',
      email: '',
      whatsapp: '',
      documento: ''
    },
    preferencias: {
      provedorPadrao: 'nexo_propria',
      tabelaCompacta: false
    },
    clientes: [],
    contratos: []
  };
}

/**
 * obterDadosIniciais()
 * 1. O que faz: retorna uma cópia nova dos dados fictícios da plataforma
 *    para demonstração inicial e para o botão "Restaurar dados iniciais".
 * 2. Quando é executada: quando não há dados salvos no localStorage ou ao restaurar.
 * 3. Quais dados recebe: nenhum.
 * 4. O que retorna: objeto com perfil, preferencias, clientes e contratos.
 */
function obterDadosIniciais() {
  return {
    perfil: {
      nome: 'Marina Alves',
      email: 'marina@nexo.demo',
      whatsapp: '(11) 98800-1000',
      documento: '000.000.000-00 (demo)'
    },
    preferencias: {
      provedorPadrao: 'clicksign',
      tabelaCompacta: false
    },
    clientes: [
      {
        id: 'cli-1',
        nome: 'Lucas Ferreira',
        empresa: 'Estúdio Bruma',
        email: 'lucas@estudiobruma.com.br',
        whatsapp: '(11) 99123-4501',
        cpfCnpj: '12.345.678/0001-90',
        cargo: 'Sócio-diretor',
        segmento: 'Arquitetura'
      },
      {
        id: 'cli-2',
        nome: 'Camila Rocha',
        empresa: 'Vértice Digital',
        email: 'camila@verticedigital.com.br',
        whatsapp: '(21) 98765-2210',
        cpfCnpj: '23.456.789/0001-01',
        cargo: 'Gerente de projetos',
        segmento: 'Marketing'
      },
      {
        id: 'cli-3',
        nome: 'Rafael Mendes',
        empresa: 'Café Serrana',
        email: 'rafael@cafeserrana.com.br',
        whatsapp: '(31) 99440-8833',
        cpfCnpj: '34.567.890/0001-12',
        cargo: 'Proprietário',
        segmento: 'Varejo'
      },
      {
        id: 'cli-4',
        nome: 'Beatriz Oliveira',
        empresa: 'Norte Logística',
        email: 'beatriz@nortelogistica.com.br',
        whatsapp: '(41) 99210-7744',
        cpfCnpj: '45.678.901/0001-23',
        cargo: 'Coordenadora operacional',
        segmento: 'Transporte'
      },
      {
        id: 'cli-5',
        nome: 'Thiago Souza',
        empresa: 'Clínica Aurora',
        email: 'thiago@clinicaaurora.com.br',
        whatsapp: '(51) 99812-3390',
        cpfCnpj: '56.789.012/0001-34',
        cargo: 'Diretor administrativo',
        segmento: 'Saúde'
      }
    ],
    contratos: [
      {
        id: 'ctr-1',
        codigo: 'NX-2026-008',
        titulo: 'Redesign do site institucional',
        clienteId: 'cli-1',
        provedor: 'clicksign',
        status: 'aguardando_admin',
        arquivado: false,
        enviadoEm: '2026-12-26T09:15:00',
        ultimaAtualizacao: '2026-12-26T09:15:00',
        observacoes: 'Contrato revisado pelo jurídico do cliente. Pronto para assinatura do administrador.',
        canaisEnvio: ['whatsapp', 'email'],
        documento: {
          original: {
            nome: 'contrato-redesign-estudio-bruma.pdf',
            tamanhoBytes: 428600,
            paginas: 4,
            sha256: 'a4f89c3e12d0b44e657a99b1c2d3e4f50192837465abcd1234567890efab1234',
            origem: 'mock',
            criadoEm: '2026-12-26T09:15:00'
          },
          final: null,
          evidencias: null
        },
        signatarios: {
          admin: {
            nome: 'Marina Alves',
            email: 'marina@nexo.demo',
            ordem: 1,
            status: 'pendente',
            assinadoEm: null
          },
          cliente: {
            nome: 'Lucas Ferreira',
            email: 'lucas@estudiobruma.com.br',
            whatsapp: '(11) 99123-4501',
            cpfCnpj: '12.345.678/0001-90',
            ordem: 2,
            status: 'aguardando_ordem',
            assinadoEm: null
          }
        },
        posicoesAssinatura: [
          { id: 'pos-1', signatario: 'admin', pagina: 4, area: 'rodape_esquerda' },
          { id: 'pos-2', signatario: 'cliente', pagina: 4, area: 'rodape_direita' }
        ],
        envelope: {
          provedorId: 'clicksign',
          provedorNome: 'Clicksign',
          envelopeId: 'env_bruma008',
          modo: 'simulado',
          linkAdmin: 'https://assinar.nexo.demo/e/env_bruma008/admin',
          linkCliente: 'https://assinar.nexo.demo/e/env_bruma008/cliente-sig1',
          criadoEm: '2026-12-26T09:15:00'
        },
        eventos: [
          {
            id: 'ev-1',
            tipo: 'upload',
            descricao: 'PDF original "contrato-redesign-estudio-bruma.pdf" importado (exemplo).',
            dataHora: '2026-12-26T09:15:00'
          },
          {
            id: 'ev-2',
            tipo: 'envelope',
            descricao: 'Envelope preparado para Clicksign (simulação). Aguardando assinatura do administrador.',
            dataHora: '2026-12-26T09:15:00'
          }
        ]
      },
      {
        id: 'ctr-2',
        codigo: 'NX-2026-007',
        titulo: 'Identidade visual e guia de marca',
        clienteId: 'cli-3',
        provedor: 'clicksign',
        status: 'aguardando_cliente',
        arquivado: false,
        enviadoEm: '2026-12-22T14:20:00',
        ultimaAtualizacao: '2026-12-23T10:05:00',
        observacoes: 'Administrador já assinou. Link individual enviado para o cliente por WhatsApp (simulado).',
        canaisEnvio: ['whatsapp', 'email'],
        documento: {
          original: {
            nome: 'contrato-identidade-cafe-serrana.pdf',
            tamanhoBytes: 312400,
            paginas: 3,
            sha256: 'c71d2f9e0a1b2c3d4e5f60718293a4b5c6d7e8f90123456789abcdef01234567',
            origem: 'mock',
            criadoEm: '2026-12-22T14:20:00'
          },
          final: null,
          evidencias: null
        },
        signatarios: {
          admin: {
            nome: 'Marina Alves',
            email: 'marina@nexo.demo',
            ordem: 1,
            status: 'assinado',
            assinadoEm: '2026-12-22T14:40:00'
          },
          cliente: {
            nome: 'Rafael Mendes',
            email: 'rafael@cafeserrana.com.br',
            whatsapp: '(31) 99440-8833',
            cpfCnpj: '34.567.890/0001-12',
            ordem: 2,
            status: 'aguardando_cliente',
            assinadoEm: null
          }
        },
        posicoesAssinatura: [
          { id: 'pos-3', signatario: 'admin', pagina: 3, area: 'rodape_esquerda' },
          { id: 'pos-4', signatario: 'cliente', pagina: 3, area: 'rodape_direita' }
        ],
        envelope: {
          provedorId: 'clicksign',
          provedorNome: 'Clicksign',
          envelopeId: 'env_serrana007',
          modo: 'simulado',
          linkAdmin: 'https://assinar.nexo.demo/e/env_serrana007/admin',
          linkCliente: 'https://assinar.nexo.demo/e/env_serrana007/cliente-sig2',
          criadoEm: '2026-12-22T14:20:00'
        },
        eventos: [
          {
            id: 'ev-3',
            tipo: 'upload',
            descricao: 'PDF original "contrato-identidade-cafe-serrana.pdf" importado (exemplo).',
            dataHora: '2026-12-22T14:20:00'
          },
          {
            id: 'ev-4',
            tipo: 'assinatura_admin',
            descricao: 'Marina Alves registrou assinatura como administradora (simulação).',
            dataHora: '2026-12-22T14:40:00'
          },
          {
            id: 'ev-5',
            tipo: 'envio',
            descricao: 'Link individual encaminhado via WhatsApp para Rafael Mendes (simulação).',
            dataHora: '2026-12-23T10:05:00'
          }
        ]
      },
      {
        id: 'ctr-3',
        codigo: 'NX-2026-006',
        titulo: 'Landing page de campanha trimestral',
        clienteId: 'cli-2',
        provedor: 'clicksign',
        status: 'aguardando_cliente',
        arquivado: false,
        enviadoEm: '2026-12-18T11:00:00',
        ultimaAtualizacao: '2026-12-18T11:30:00',
        observacoes: 'Aguardando confirmação da gerente de projetos pelo link enviado via e-mail.',
        canaisEnvio: ['email'],
        documento: {
          original: {
            nome: 'prestacao-servicos-vertice-digital.pdf',
            tamanhoBytes: 289100,
            paginas: 3,
            sha256: 'e2b4d6f80192837465a1b2c3d4e5f60718293a4b5c6d7e8f90123456789abcde',
            origem: 'mock',
            criadoEm: '2026-12-18T11:00:00'
          },
          final: null,
          evidencias: null
        },
        signatarios: {
          admin: {
            nome: 'Marina Alves',
            email: 'marina@nexo.demo',
            ordem: 1,
            status: 'assinado',
            assinadoEm: '2026-12-18T11:18:00'
          },
          cliente: {
            nome: 'Camila Rocha',
            email: 'camila@verticedigital.com.br',
            whatsapp: '(21) 98765-2210',
            cpfCnpj: '23.456.789/0001-01',
            ordem: 2,
            status: 'aguardando_cliente',
            assinadoEm: null
          }
        },
        posicoesAssinatura: [
          { id: 'pos-5', signatario: 'admin', pagina: 3, area: 'rodape_esquerda' },
          { id: 'pos-6', signatario: 'cliente', pagina: 3, area: 'rodape_direita' }
        ],
        envelope: {
          provedorId: 'clicksign',
          provedorNome: 'Clicksign',
          envelopeId: 'env_vertice006',
          modo: 'simulado',
          linkAdmin: 'https://assinar.nexo.demo/e/env_vertice006/admin',
          linkCliente: 'https://assinar.nexo.demo/e/env_vertice006/cliente-sig3',
          criadoEm: '2026-12-18T11:00:00'
        },
        eventos: [
          {
            id: 'ev-6',
            tipo: 'upload',
            descricao: 'PDF original "prestacao-servicos-vertice-digital.pdf" importado (exemplo).',
            dataHora: '2026-12-18T11:00:00'
          },
          {
            id: 'ev-7',
            tipo: 'assinatura_admin',
            descricao: 'Marina Alves registrou assinatura como administradora (simulação).',
            dataHora: '2026-12-18T11:18:00'
          },
          {
            id: 'ev-8',
            tipo: 'envio',
            descricao: 'Link individual encaminhado via e-mail para Camila Rocha (simulação).',
            dataHora: '2026-12-18T11:30:00'
          }
        ]
      },
      {
        id: 'ctr-4',
        codigo: 'NX-2026-005',
        titulo: 'Interface para agendamento online',
        clienteId: 'cli-5',
        provedor: 'clicksign',
        status: 'concluido',
        arquivado: false,
        enviadoEm: '2026-12-03T10:00:00',
        ultimaAtualizacao: '2026-12-05T16:45:00',
        observacoes: 'Processo finalizado com todas as assinaturas (simulação demonstrativa).',
        canaisEnvio: ['whatsapp', 'email'],
        documento: {
          original: {
            nome: 'contrato-agendamento-clinica-aurora.pdf',
            tamanhoBytes: 518900,
            paginas: 5,
            sha256: 'f9e8d7c6b5a4938271605f4e3d2c1b0a9876543210fedcba0123456789abcdef',
            origem: 'mock',
            criadoEm: '2026-12-03T10:00:00'
          },
          final: {
            nome: 'NX-2026-005_assinado_simulado.pdf',
            tamanhoBytes: 542100,
            criadoEm: '2026-12-05T16:45:00',
            origem: 'simulado'
          },
          evidencias: {
            nome: 'NX-2026-005_evidencias_clicksign_simulado.json',
            criadoEm: '2026-12-05T16:45:00',
            origem: 'simulado'
          }
        },
        signatarios: {
          admin: {
            nome: 'Marina Alves',
            email: 'marina@nexo.demo',
            ordem: 1,
            status: 'assinado',
            assinadoEm: '2026-12-03T10:25:00'
          },
          cliente: {
            nome: 'Thiago Souza',
            email: 'thiago@clinicaaurora.com.br',
            whatsapp: '(51) 99812-3390',
            cpfCnpj: '56.789.012/0001-34',
            ordem: 2,
            status: 'assinado',
            assinadoEm: '2026-12-05T16:40:00'
          }
        },
        posicoesAssinatura: [
          { id: 'pos-7', signatario: 'admin', pagina: 5, area: 'rodape_esquerda' },
          { id: 'pos-8', signatario: 'cliente', pagina: 5, area: 'rodape_direita' }
        ],
        envelope: {
          provedorId: 'clicksign',
          provedorNome: 'Clicksign',
          envelopeId: 'env_aurora005',
          modo: 'simulado',
          linkAdmin: 'https://assinar.nexo.demo/e/env_aurora005/admin',
          linkCliente: 'https://assinar.nexo.demo/e/env_aurora005/cliente-sig4',
          criadoEm: '2026-12-03T10:00:00'
        },
        eventos: [
          {
            id: 'ev-9',
            tipo: 'upload',
            descricao: 'PDF original "contrato-agendamento-clinica-aurora.pdf" importado (exemplo).',
            dataHora: '2026-12-03T10:00:00'
          },
          {
            id: 'ev-10',
            tipo: 'assinatura_admin',
            descricao: 'Marina Alves assinou primeiro (simulação).',
            dataHora: '2026-12-03T10:25:00'
          },
          {
            id: 'ev-11',
            tipo: 'assinatura_cliente',
            descricao: 'Thiago Souza concluiu a assinatura via link individual (simulação).',
            dataHora: '2026-12-05T16:40:00'
          },
          {
            id: 'ev-12',
            tipo: 'concluido',
            descricao: 'PDF final assinado e evidências disponibilizados pelo provedor (simulação).',
            dataHora: '2026-12-05T16:45:00'
          }
        ]
      },
      {
        id: 'ctr-5',
        codigo: 'NX-2026-004',
        titulo: 'Manutenção e otimização front-end',
        clienteId: 'cli-4',
        provedor: 'clicksign',
        status: 'concluido',
        arquivado: false,
        enviadoEm: '2026-11-28T08:50:00',
        ultimaAtualizacao: '2026-11-30T15:10:00',
        observacoes: 'Contrato recorrente concluído.',
        canaisEnvio: ['email'],
        documento: {
          original: {
            nome: 'contrato-manutencao-norte-logistica.pdf',
            tamanhoBytes: 256000,
            paginas: 2,
            sha256: '11223344556677889900aabbccddeeff11223344556677889900aabbccddeeff',
            origem: 'mock',
            criadoEm: '2026-11-28T08:50:00'
          },
          final: {
            nome: 'NX-2026-004_assinado_simulado.pdf',
            tamanhoBytes: 271400,
            criadoEm: '2026-11-30T15:10:00',
            origem: 'simulado'
          },
          evidencias: {
            nome: 'NX-2026-004_evidencias_clicksign_simulado.json',
            criadoEm: '2026-11-30T15:10:00',
            origem: 'simulado'
          }
        },
        signatarios: {
          admin: {
            nome: 'Marina Alves',
            email: 'marina@nexo.demo',
            ordem: 1,
            status: 'assinado',
            assinadoEm: '2026-11-28T09:10:00'
          },
          cliente: {
            nome: 'Beatriz Oliveira',
            email: 'beatriz@nortelogistica.com.br',
            whatsapp: '(41) 99210-7744',
            cpfCnpj: '45.678.901/0001-23',
            ordem: 2,
            status: 'assinado',
            assinadoEm: '2026-11-30T15:05:00'
          }
        },
        posicoesAssinatura: [
          { id: 'pos-9', signatario: 'admin', pagina: 2, area: 'rodape_esquerda' },
          { id: 'pos-10', signatario: 'cliente', pagina: 2, area: 'rodape_direita' }
        ],
        envelope: {
          provedorId: 'clicksign',
          provedorNome: 'Clicksign',
          envelopeId: 'env_norte004',
          modo: 'simulado',
          linkAdmin: 'https://assinar.nexo.demo/e/env_norte004/admin',
          linkCliente: 'https://assinar.nexo.demo/e/env_norte004/cliente-sig5',
          criadoEm: '2026-11-28T08:50:00'
        },
        eventos: [
          {
            id: 'ev-13',
            tipo: 'upload',
            descricao: 'PDF original "contrato-manutencao-norte-logistica.pdf" importado (exemplo).',
            dataHora: '2026-11-28T08:50:00'
          },
          {
            id: 'ev-14',
            tipo: 'assinatura_admin',
            descricao: 'Marina Alves assinou primeiro (simulação).',
            dataHora: '2026-11-28T09:10:00'
          },
          {
            id: 'ev-15',
            tipo: 'assinatura_cliente',
            descricao: 'Beatriz Oliveira concluiu a assinatura (simulação).',
            dataHora: '2026-11-30T15:05:00'
          },
          {
            id: 'ev-16',
            tipo: 'concluido',
            descricao: 'PDF final assinado e evidências disponibilizados (simulação).',
            dataHora: '2026-11-30T15:10:00'
          }
        ]
      },
      {
        id: 'ctr-6',
        codigo: 'NX-2026-003',
        titulo: 'Aditivo de consultoria UX B2B',
        clienteId: 'cli-4',
        provedor: 'clicksign',
        status: 'recusado',
        arquivado: false,
        enviadoEm: '2026-11-20T13:00:00',
        ultimaAtualizacao: '2026-11-21T09:40:00',
        observacoes: 'Cliente solicitou revisão da cláusula de prazo antes de novo envio.',
        canaisEnvio: ['whatsapp', 'email'],
        documento: {
          original: {
            nome: 'aditivo-ux-norte-logistica.pdf',
            tamanhoBytes: 194300,
            paginas: 2,
            sha256: '99887766554433221100ffeeddccbbaa99887766554433221100ffeeddccbbaa',
            origem: 'mock',
            criadoEm: '2026-11-20T13:00:00'
          },
          final: null,
          evidencias: null
        },
        signatarios: {
          admin: {
            nome: 'Marina Alves',
            email: 'marina@nexo.demo',
            ordem: 1,
            status: 'assinado',
            assinadoEm: '2026-11-20T13:12:00'
          },
          cliente: {
            nome: 'Beatriz Oliveira',
            email: 'beatriz@nortelogistica.com.br',
            whatsapp: '(41) 99210-7744',
            cpfCnpj: '45.678.901/0001-23',
            ordem: 2,
            status: 'recusado',
            assinadoEm: null
          }
        },
        posicoesAssinatura: [
          { id: 'pos-11', signatario: 'admin', pagina: 2, area: 'rodape_esquerda' },
          { id: 'pos-12', signatario: 'cliente', pagina: 2, area: 'rodape_direita' }
        ],
        envelope: {
          provedorId: 'clicksign',
          provedorNome: 'Clicksign',
          envelopeId: 'env_norte003',
          modo: 'simulado',
          linkAdmin: 'https://assinar.nexo.demo/e/env_norte003/admin',
          linkCliente: 'https://assinar.nexo.demo/e/env_norte003/cliente-sig6',
          criadoEm: '2026-11-20T13:00:00'
        },
        eventos: [
          {
            id: 'ev-17',
            tipo: 'upload',
            descricao: 'PDF original "aditivo-ux-norte-logistica.pdf" importado (exemplo).',
            dataHora: '2026-11-20T13:00:00'
          },
          {
            id: 'ev-18',
            tipo: 'assinatura_admin',
            descricao: 'Marina Alves assinou primeiro (simulação).',
            dataHora: '2026-11-20T13:12:00'
          },
          {
            id: 'ev-19',
            tipo: 'recusado',
            descricao: 'Cliente recusou o documento solicitando ajuste na cláusula de prazo (simulação).',
            dataHora: '2026-11-21T09:40:00'
          }
        ]
      },
      {
        id: 'ctr-7',
        codigo: 'NX-2026-002',
        titulo: 'Página de lançamento — Coleção Inverno',
        clienteId: 'cli-3',
        provedor: 'clicksign',
        status: 'concluido',
        arquivado: true,
        enviadoEm: '2026-10-14T10:00:00',
        ultimaAtualizacao: '2026-10-16T18:00:00',
        observacoes: 'Contrato sazonal concluído e arquivado após encerramento da campanha.',
        canaisEnvio: ['email'],
        documento: {
          original: {
            nome: 'contrato-colecao-inverno-serrana.pdf',
            tamanhoBytes: 302000,
            paginas: 3,
            sha256: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
            origem: 'mock',
            criadoEm: '2026-10-14T10:00:00'
          },
          final: {
            nome: 'NX-2026-002_assinado_simulado.pdf',
            tamanhoBytes: 319800,
            criadoEm: '2026-10-16T18:00:00',
            origem: 'simulado'
          },
          evidencias: {
            nome: 'NX-2026-002_evidencias_clicksign_simulado.json',
            criadoEm: '2026-10-16T18:00:00',
            origem: 'simulado'
          }
        },
        signatarios: {
          admin: {
            nome: 'Marina Alves',
            email: 'marina@nexo.demo',
            ordem: 1,
            status: 'assinado',
            assinadoEm: '2026-10-14T10:20:00'
          },
          cliente: {
            nome: 'Rafael Mendes',
            email: 'rafael@cafeserrana.com.br',
            whatsapp: '(31) 99440-8833',
            cpfCnpj: '34.567.890/0001-12',
            ordem: 2,
            status: 'assinado',
            assinadoEm: '2026-10-16T17:55:00'
          }
        },
        posicoesAssinatura: [
          { id: 'pos-13', signatario: 'admin', pagina: 3, area: 'rodape_esquerda' },
          { id: 'pos-14', signatario: 'cliente', pagina: 3, area: 'rodape_direita' }
        ],
        envelope: {
          provedorId: 'clicksign',
          provedorNome: 'Clicksign',
          envelopeId: 'env_serrana002',
          modo: 'simulado',
          linkAdmin: 'https://assinar.nexo.demo/e/env_serrana002/admin',
          linkCliente: 'https://assinar.nexo.demo/e/env_serrana002/cliente-sig7',
          criadoEm: '2026-10-14T10:00:00'
        },
        eventos: [
          {
            id: 'ev-20',
            tipo: 'upload',
            descricao: 'PDF original "contrato-colecao-inverno-serrana.pdf" importado (exemplo).',
            dataHora: '2026-10-14T10:00:00'
          },
          {
            id: 'ev-21',
            tipo: 'concluido',
            descricao: 'Processo concluído e arquivado após assinatura das partes (simulação).',
            dataHora: '2026-10-16T18:00:00'
          }
        ]
      }
    ]
  };
}

/**
 * carregarEstado()
 * 1. O que faz: carrega o estado v2 salvo no localStorage; se não existir,
 *    devolve os dados fictícios iniciais da nova arquitetura orientada a PDF.
 * 2. Quando é executada: uma vez, no início do app.js.
 * 3. Quais dados recebe: nenhum.
 * 4. O que retorna: objeto completo de estado.
 */
function carregarEstado() {
  try {
    const salvo = localStorage.getItem(STORAGE_KEY);
    if (!salvo) {
      return obterDadosIniciais();
    }
    const parsed = JSON.parse(salvo);
    const base = obterDadosIniciais();
    return {
      perfil: { ...base.perfil, ...(parsed.perfil || {}) },
      preferencias: { ...base.preferencias, ...(parsed.preferencias || {}) },
      clientes: Array.isArray(parsed.clientes) ? parsed.clientes : base.clientes,
      contratos: Array.isArray(parsed.contratos) ? parsed.contratos : base.contratos
    };
  } catch (erro) {
    console.warn('Não foi possível ler os dados locais. Usando dados de exemplo.', erro);
    return obterDadosIniciais();
  }
}

/**
 * salvarEstado(estadoAtual)
 * 1. O que faz: serializa o estado atual em JSON e salva no localStorage.
 * 2. Quando é executada: após qualquer criação, assinatura simulada, envio ou edição.
 * 3. Quais dados recebe: estadoAtual (objeto).
 * 4. O que modifica: grava na chave STORAGE_KEY no navegador.
 */
function salvarEstado(estadoAtual) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(estadoAtual));
    return true;
  } catch (erro) {
    console.warn('Não foi possível salvar os dados localmente.', erro);
    if (typeof mostrarToast === 'function') {
      mostrarToast(`Não foi possível salvar os dados do contrato: ${erro.message}`, 'error');
    }
    return false;
  }
}
