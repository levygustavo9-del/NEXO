/* ==========================================================================
   NEXO — pdf.js
   Responsabilidade: validar, visualizar e editar PDFs localmente.
   - Manter PDFs originais e modificados no IndexedDB.
   - Usar PDF.js para renderizar as páginas.
   - Usar pdf-lib para incorporar textos e preencher campos AcroForm
     reconhecidos, sempre gerando uma cópia e preservando o original.
   ========================================================================== */

/* Limite máximo permitido para upload local nesta etapa (20 MB) */
const LIMITE_PDF_BYTES = 20 * 1024 * 1024;
const NEXO_PDF_DB = 'nexo_pdf_storage_v1';
const NEXO_PDF_STORE = 'arquivos';
if (window.pdfjsLib?.GlobalWorkerOptions) {
  window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.js';
}

/*
  Repositório em memória dos arquivos PDF desta sessão.
  Chave: string (ex.: "ctr-1:original", "ctr-1:final")
  Valor: { blob: Blob, url: string, nome: string }
*/
const repositorioPdfMemoria = new Map();
let conexaoBancoPdf = null;

/**
 * abrirBancoPdf()
 * Abre o IndexedDB usado para manter os PDFs entre sessões do navegador.
 */
function abrirBancoPdf() {
  if (!('indexedDB' in window)) {
    return Promise.reject(new Error('Este navegador não disponibiliza IndexedDB.'));
  }
  if (conexaoBancoPdf) return conexaoBancoPdf;

  conexaoBancoPdf = new Promise((resolve, reject) => {
    const pedido = window.indexedDB.open(NEXO_PDF_DB, 1);
    pedido.onupgradeneeded = () => {
      const banco = pedido.result;
      if (!banco.objectStoreNames.contains(NEXO_PDF_STORE)) {
        banco.createObjectStore(NEXO_PDF_STORE, { keyPath: 'id' });
      }
    };
    pedido.onsuccess = () => {
      const banco = pedido.result;
      banco.onversionchange = () => banco.close();
      resolve(banco);
    };
    pedido.onerror = () => {
      conexaoBancoPdf = null;
      reject(pedido.error || new Error('Não foi possível abrir o armazenamento de PDFs.'));
    };
    pedido.onblocked = () => {
      conexaoBancoPdf = null;
      reject(new Error('O armazenamento de PDFs está bloqueado por outra aba do NEXO.'));
    };
  });
  return conexaoBancoPdf;
}

/**
 * salvarPdfPersistente(chave, blob, nome)
 * Grava um arquivo PDF no IndexedDB e rejeita a Promise quando houver falha.
 */
async function salvarPdfPersistente(chave, blob, nome) {
  if (!(blob instanceof Blob) || !blob.size) {
    throw new Error('O PDF está vazio ou não é um arquivo válido.');
  }
  const banco = await abrirBancoPdf();
  await new Promise((resolve, reject) => {
    const transacao = banco.transaction(NEXO_PDF_STORE, 'readwrite');
    transacao.objectStore(NEXO_PDF_STORE).put({
      id: chave,
      blob,
      nome: nome || 'documento.pdf',
      salvoEm: new Date().toISOString()
    });
    transacao.oncomplete = resolve;
    transacao.onerror = () => reject(transacao.error || new Error('Falha ao salvar o PDF no IndexedDB.'));
    transacao.onabort = () => reject(transacao.error || new Error('O salvamento do PDF foi cancelado.'));
  });
}

/**
 * obterPdfPersistente(chave)
 * Recupera um PDF do IndexedDB ou retorna null quando a chave não existe.
 */
async function obterPdfPersistente(chave) {
  const banco = await abrirBancoPdf();
  return new Promise((resolve, reject) => {
    const pedido = banco.transaction(NEXO_PDF_STORE, 'readonly')
      .objectStore(NEXO_PDF_STORE)
      .get(chave);
    pedido.onsuccess = () => resolve(pedido.result || null);
    pedido.onerror = () => reject(pedido.error || new Error('Falha ao recuperar o PDF do IndexedDB.'));
  });
}

/**
 * removerPdfPersistente(chave)
 * Remove o PDF persistido para acompanhar a exclusão do contrato.
 */
async function removerPdfPersistente(chave) {
  const banco = await abrirBancoPdf();
  await new Promise((resolve, reject) => {
    const transacao = banco.transaction(NEXO_PDF_STORE, 'readwrite');
    transacao.objectStore(NEXO_PDF_STORE).delete(chave);
    transacao.oncomplete = resolve;
    transacao.onerror = () => reject(transacao.error || new Error('Falha ao remover o PDF do IndexedDB.'));
    transacao.onabort = () => reject(transacao.error || new Error('A remoção do PDF foi cancelada.'));
  });
}

/**
 * gerarPdfModificadoBlob()
 * Incorpora os textos e campos variáveis ao PDF mantendo o arquivo original intacto.
 * As caixas de assinatura são âncoras do provedor futuro e não são desenhadas no PDF.
 */
async function gerarPdfModificadoBlob(pdfOriginal, textos, camposContrato = {}) {
  if (!window.PDFLib) throw new Error('A biblioteca de edição de PDF não foi carregada.');
  const { PDFDocument, StandardFonts, rgb } = window.PDFLib;
  const documento = await PDFDocument.load(await pdfOriginal.arrayBuffer());
  const fonte = await documento.embedFont(StandardFonts.Helvetica);

  const valoresFormulario = {
    nomecontratante: camposContrato.nomeContratante,
    contratantenome: camposContrato.nomeContratante,
    nomedocontratante: camposContrato.nomeContratante,
    clientenome: camposContrato.nomeContratante,
    nomecliente: camposContrato.nomeContratante,
    contratante: camposContrato.nomeContratante,
    cliente: camposContrato.nomeContratante,
    cpfcnpj: camposContrato.cpfCnpj,
    cpf: camposContrato.cpfCnpj,
    cnpj: camposContrato.cpfCnpj,
    cpfdocontratante: camposContrato.cpfCnpj,
    prazo: camposContrato.prazo,
    prazocontrato: camposContrato.prazo,
    valor: camposContrato.valor,
    valorcontrato: camposContrato.valor,
    valorservico: camposContrato.valor,
    data: camposContrato.data,
    datacontrato: camposContrato.data,
    dataassinatura: camposContrato.data,
    empresa: camposContrato.empresa,
    nomeempresa: camposContrato.empresa,
    razaosocial: camposContrato.empresa,
    administrador: camposContrato.administrador,
    outrasinformacoes: camposContrato.outrasInformacoes,
    titulo: camposContrato.titulo,
    codigodocontrato: camposContrato.codigo,
    codigo: camposContrato.codigo
  };
  const formulario = documento.getForm();
  formulario.getFields().forEach((campo) => {
    if (typeof campo.setText !== 'function') return;
    const nome = campo.getName().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const valor = valoresFormulario[nome];
    if (valor === undefined || valor === '') return;
    try {
      campo.setText(String(valor));
    } catch (erro) {
      throw new Error(`Não foi possível preencher o campo PDF "${campo.getName()}": ${erro.message}`);
    }
  });
  formulario.updateFieldAppearances(fonte);

  (textos || []).forEach((item) => {
    const pagina = documento.getPages()[Number(item.pagina) - 1];
    if (!pagina) throw new Error(`A página ${item.pagina} não existe no PDF.`);
    const { width, height } = pagina.getSize();
    const x = Math.max(0, Math.min(1, Number(item.x) || 0)) * width;
    const yTopo = Math.max(0, Math.min(1, Number(item.y) || 0)) * height;
    const largura = Math.max(0.01, Math.min(1, Number(item.largura) || 0.3)) * width;
    const tamanhoFonte = Math.max(6, Math.min(72, Number(item.tamanhoFonte) || 12));
    const texto = String(item.texto || '');

    try {
      pagina.drawText(texto, {
        x,
        y: height - yTopo - tamanhoFonte,
        size: tamanhoFonte,
        font: fonte,
        maxWidth: largura,
        lineHeight: tamanhoFonte * 1.25,
        color: rgb(0.08, 0.08, 0.08)
      });
    } catch (erro) {
      throw new Error(`Não foi possível incorporar o texto "${texto.slice(0, 40)}": ${erro.message}`);
    }
  });

  const bytes = await documento.save();
  return new Blob([bytes], { type: 'application/pdf' });
}

/**
 * formatarTamanhoArquivo(bytes)
 * 1. O que faz: converte bytes em uma leitura amigável (B, KB ou MB).
 * 2. Quando é executada: na Etapa 1 do wizard, nos detalhes e na Biblioteca.
 * 3. Quais dados recebe: bytes (number).
 * 4. O que retorna: string formatada (ex.: "1,4 MB").
 */
function formatarTamanhoArquivo(bytes) {
  const valor = Number(bytes) || 0;
  if (valor < 1024) return `${valor} B`;
  if (valor < 1024 * 1024) return `${(valor / 1024).toFixed(1).replace('.', ',')} KB`;
  return `${(valor / (1024 * 1024)).toFixed(2).replace('.', ',')} MB`;
}

/**
 * validarArquivoPdf(arquivo)
 * 1. O que faz: verifica se o arquivo selecionado é realmente um PDF e se
 *    está dentro do limite de tamanho permitido.
 * 2. Quando é executada: ao selecionar ou soltar um arquivo na Etapa 1.
 * 3. Quais dados recebe: arquivo (File).
 * 4. O que retorna: { valido: boolean, erro: string }.
 */
function validarArquivoPdf(arquivo) {
  if (!arquivo) {
    return { valido: false, erro: 'Selecione um arquivo PDF para continuar.' };
  }

  const nomeMinusculo = String(arquivo.name || '').toLowerCase();
  const ehPdf = arquivo.type === 'application/pdf' || nomeMinusculo.endsWith('.pdf');

  if (!ehPdf) {
    return { valido: false, erro: 'Formato inválido. Envie apenas arquivos com extensão .pdf.' };
  }

  if (arquivo.size === 0) {
    return { valido: false, erro: 'O arquivo selecionado está vazio.' };
  }

  if (arquivo.size > LIMITE_PDF_BYTES) {
    return {
      valido: false,
      erro: `O arquivo excede o limite de ${formatarTamanhoArquivo(LIMITE_PDF_BYTES)}.`
    };
  }

  return { valido: true, erro: '' };
}

/**
 * estimarPaginasPdf(arquivo)
 * 1. O que faz: faz uma leitura leve da estrutura textual do PDF para estimar
 *    quantas páginas ele contém (contando marcações "/Type /Page").
 * 2. Quando é executada: logo após um usuário enviar um PDF na Etapa 1.
 * 3. Quais dados recebe: arquivo (File ou Blob).
 * 4. O que retorna: Promise<number> com pelo menos 1 página.
 */
async function estimarPaginasPdf(arquivo) {
  try {
    const buffer = await arquivo.arrayBuffer();
    const texto = new TextDecoder('latin1').decode(buffer);
    // Expressão regular procura objetos de página (/Type /Page), ignorando /Pages
    const ocorrencias = texto.match(/\/Type\s*\/Page\b(?!s)/g);
    if (ocorrencias && ocorrencias.length > 0) {
      return ocorrencias.length;
    }
    return 1;
  } catch {
    return 1;
  }
}

/**
 * salvarPdfEmMemoria(chave, blob, nome)
 * 1. O que faz: cria uma URL temporária (blob:) e guarda o arquivo em memória
 *    para exibição em <iframe> e download imediato durante a sessão.
 * 2. Quando é executada: ao iniciar um contrato com upload ou gerar PDF final.
 * 3. Quais dados recebe: chave (string), blob (Blob/File), nome (string).
 * 4. O que retorna: a URL temporária (string blob:...).
 */
function salvarPdfEmMemoria(chave, blob, nome) {
  const anterior = repositorioPdfMemoria.get(chave);
  if (anterior?.url) {
    // Libera memória da URL anterior se estiver sendo substituída
    URL.revokeObjectURL(anterior.url);
  }
  const url = URL.createObjectURL(blob);
  repositorioPdfMemoria.set(chave, { blob, url, nome });
  return url;
}

/**
 * obterPdfEmMemoria(chave)
 * 1. O que faz: busca um arquivo PDF guardado em memória nesta sessão.
 * 2. Quando é executada: ao abrir o visualizador de PDF ou baixar um arquivo.
 * 3. Quais dados recebe: chave (string).
 * 4. O que retorna: { blob, url, nome } ou null se não estiver em memória.
 */
function obterPdfEmMemoria(chave) {
  return repositorioPdfMemoria.get(chave) || null;
}

/**
 * removerPdfEmMemoria(chave)
 * 1. O que faz: descarta a referência e libera a URL blob da memória.
 * 2. Quando é executada: ao excluir um contrato ou trocar arquivo no wizard.
 * 3. Quais dados recebe: chave (string).
 * 4. O que modifica: remove a entrada de repositorioPdfMemoria.
 */
function removerPdfEmMemoria(chave) {
  const item = repositorioPdfMemoria.get(chave);
  if (item?.url) {
    URL.revokeObjectURL(item.url);
  }
  repositorioPdfMemoria.delete(chave);
}

/**
 * escaparTextoPdf(texto)
 * 1. O que faz: escapa caracteres reservados da sintaxe PDF (, ), \ e converte
 *    textos Unicode para caracteres compatíveis com Helvetica (WinAnsi).
 * 2. Quando é executada: internamente ao gerar PDFs demonstrativos.
 * 3. Quais dados recebe: texto (string).
 * 4. O que retorna: string segura para uso entre parênteses em um stream PDF.
 */
function escaparTextoPdf(texto) {
  return String(texto || '')
    .normalize('NFC')
    .replace(/[^\x20-\xFF]/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

/**
 * stringParaBytesLatin1(str)
 * 1. O que faz: converte uma string para bytes Latin-1 (1 byte por caractere),
 *    garantindo que os offsets da tabela xref do PDF fiquem exatamente corretos.
 * 2. Quando é executada: ao finalizar o PDF demonstrativo.
 * 3. Quais dados recebe: str (string).
 * 4. O que retorna: Uint8Array pronto para virar um Blob('application/pdf').
 */
function stringParaBytesLatin1(str) {
  const bytes = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i += 1) {
    bytes[i] = str.charCodeAt(i) & 0xff;
  }
  return bytes;
}

/**
 * gerarPdfDemonstrativoBlob(opcoes)
 * 1. O que faz: gera um arquivo PDF 1.4 multipágina válido em memória apenas
 *    para que os contratos de exemplo (mock) possam ser visualizados e baixados
 *    em formato PDF real dentro do navegador.
 * 2. Quando é executada: sob demanda, quando o usuário visualiza ou baixa um
 *    contrato demonstrativo que não veio de um upload real.
 * 3. Quais dados recebe: opcoes ({ titulo, codigo, clienteNome, adminNome,
 *    totalPaginas, versao, statusLabel, resumo, adminAssinadoLabel, clienteAssinadoLabel }).
 * 4. O que retorna: Blob do tipo application/pdf.
 */
function gerarPdfDemonstrativoBlob(opcoes) {
  const totalPaginas = Math.max(1, Math.min(8, Number(opcoes.totalPaginas) || 2));
  const objetos = [];
  const adicionarObjeto = (conteudo) => {
    objetos.push(conteudo);
    return objetos.length;
  };

  // Objetos base: Catálogo (1), Árvore de páginas (2), Fontes Helvetica (3 e 4)
  adicionarObjeto('');
  adicionarObjeto('');
  const idFonteRegular = adicionarObjeto('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const idFonteBold = adicionarObjeto('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');

  const idsPaginas = [];

  for (let p = 1; p <= totalPaginas; p += 1) {
    const linhas = [
      '0.07 0.07 0.07 rg 0 0 595 842 re f',
      '0.96 0.95 0.92 rg 36 36 523 770 re f',
      '0.34 0.61 0.98 rg 36 798 523 8 re f',
      'BT',
      '/F2 11 Tf 0.34 0.61 0.98 rg 64 762 Td (NEXO  |  DOCUMENTO DEMONSTRATIVO - SEM VALIDADE JURIDICA) Tj',
      'ET',
      'BT',
      `/F2 19 Tf 0.08 0.08 0.08 rg 64 726 Td (${escaparTextoPdf(opcoes.titulo || 'Contrato PDF')}) Tj`,
      'ET',
      'BT',
      `/F1 11 Tf 0.35 0.35 0.35 rg 64 702 Td (Codigo: ${escaparTextoPdf(opcoes.codigo || '-')}   |   Versao: ${escaparTextoPdf(opcoes.versao || 'PDF Original')}   |   Pagina ${p} de ${totalPaginas}) Tj`,
      'ET',
      '0.82 0.81 0.78 RG 1 w 64 686 m 531 686 l S',
      'BT',
      `/F2 12 Tf 0.1 0.1 0.1 rg 64 654 Td (Contratante / Cliente: ${escaparTextoPdf(opcoes.clienteNome || '-')}) Tj`,
      'ET',
      'BT',
      `/F2 12 Tf 0.1 0.1 0.1 rg 64 634 Td (Administrador / Contratado: ${escaparTextoPdf(opcoes.adminNome || '-')}) Tj`,
      'ET',
      'BT',
      `/F1 11 Tf 0.25 0.25 0.25 rg 64 606 Td (Status atual: ${escaparTextoPdf(opcoes.statusLabel || '-')}) Tj`,
      'ET'
    ];

    if (p === 1) {
      linhas.push(
        'BT',
        '/F2 12 Tf 0.1 0.1 0.1 rg 64 562 Td (1. OBJETO E OBSERVACAO) Tj',
        'ET',
        'BT',
        `/F1 10.5 Tf 0.22 0.22 0.22 rg 64 540 Td (${escaparTextoPdf(String(opcoes.resumo || 'Este arquivo PDF serve apenas para demonstrar o fluxo de revisao e assinatura do NEXO.').slice(0, 90))}) Tj`,
        'ET',
        'BT',
        '/F1 10.5 Tf 0.22 0.22 0.22 rg 64 518 Td (Na etapa de backend, o arquivo PDF real sera armazenado e enviado a Clicksign.) Tj',
        'ET',
        'BT',
        '/F1 10.5 Tf 0.22 0.22 0.22 rg 64 496 Td (O documento original permanece separado da versao final assinada e das evidencias.) Tj',
        'ET'
      );
    } else if (p < totalPaginas) {
      linhas.push(
        'BT',
        `/F2 12 Tf 0.1 0.1 0.1 rg 64 562 Td (${p}. CLAUSULAS INTERMEDIARIAS - EXEMPLO) Tj`,
        'ET',
        'BT',
        '/F1 10.5 Tf 0.22 0.22 0.22 rg 64 540 Td (Pagina ilustrativa para demonstrar a navegacao entre paginas no NEXO.) Tj',
        'ET',
        'BT',
        '/F1 10.5 Tf 0.22 0.22 0.22 rg 64 518 Td (Nenhum texto juridico vinculante esta sendo gerado automaticamente aqui.) Tj',
        'ET'
      );
    } else {
      linhas.push(
        'BT',
        '/F2 12 Tf 0.1 0.1 0.1 rg 64 562 Td (QUADRO DE ASSINATURAS - SIMULACAO) Tj',
        'ET',
        '0.88 0.87 0.84 rg 64 452 215 80 re f',
        '0.88 0.87 0.84 rg 316 452 215 80 re f',
        'BT',
        '/F2 10 Tf 0.15 0.15 0.15 rg 78 510 Td (1. ADMINISTRADOR) Tj',
        'ET',
        'BT',
        `/F1 10 Tf 0.25 0.25 0.25 rg 78 490 Td (${escaparTextoPdf(opcoes.adminNome || '-')}) Tj`,
        'ET',
        'BT',
        `/F1 9 Tf 0.4 0.4 0.4 rg 78 468 Td (Estado: ${escaparTextoPdf(opcoes.adminAssinadoLabel || 'Pendente')}) Tj`,
        'ET',
        'BT',
        '/F2 10 Tf 0.15 0.15 0.15 rg 330 510 Td (2. CLIENTE) Tj',
        'ET',
        'BT',
        `/F1 10 Tf 0.25 0.25 0.25 rg 330 490 Td (${escaparTextoPdf(opcoes.clienteNome || '-')}) Tj`,
        'ET',
        'BT',
        `/F1 9 Tf 0.4 0.4 0.4 rg 330 468 Td (Estado: ${escaparTextoPdf(opcoes.clienteAssinadoLabel || 'Pendente')}) Tj`,
        'ET'
      );
    }

    linhas.push(
      'BT',
      '/F1 9 Tf 0.45 0.45 0.45 rg 64 62 Td (NEXO Frontend Inicial  -  Arquitetura preparada para integracao futura com Clicksign.) Tj',
      'ET'
    );

    const stream = linhas.join('\n');
    const idConteudo = adicionarObjeto(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
    const idPagina = adicionarObjeto(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 ${idFonteRegular} 0 R /F2 ${idFonteBold} 0 R >> >> /Contents ${idConteudo} 0 R >>`
    );
    idsPaginas.push(`${idPagina} 0 R`);
  }

  objetos[0] = '<< /Type /Catalog /Pages 2 0 R >>';
  objetos[1] = `<< /Type /Pages /Kids [${idsPaginas.join(' ')}] /Count ${idsPaginas.length} >>`;

  // Monta o arquivo PDF e registra o byte offset exato de cada objeto para a tabela xref
  let pdf = '%PDF-1.4\n';
  const offsets = [0];

  objetos.forEach((conteudo, indice) => {
    offsets.push(pdf.length);
    pdf += `${indice + 1} 0 obj\n${conteudo}\nendobj\n`;
  });

  const inicioXref = pdf.length;
  pdf += `xref\n0 ${objetos.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (let i = 1; i < offsets.length; i += 1) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }

  pdf += `trailer\n<< /Size ${objetos.length + 1} /Root 1 0 R >>\nstartxref\n${inicioXref}\n%%EOF`;

  return new Blob([stringParaBytesLatin1(pdf)], { type: 'application/pdf' });
}

/**
 * baixarBlob(blob, nomeArquivo)
 * 1. O que faz: dispara o download local de qualquer Blob no navegador.
 * 2. Quando é executada: ao baixar PDF original, PDF final ou evidências JSON.
 * 3. Quais dados recebe: blob (Blob) e nomeArquivo (string).
 * 4. O que modifica: cria um link temporário, clica e o remove em seguida.
 */
function baixarBlob(blob, nomeArquivo) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = nomeArquivo;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
