# NEXO — Gestão de Contratos PDF e Assinaturas Eletrônicas (Frontend)

Interface web do **NEXO**, projetada para importar contratos prontos em **PDF**, preparar signatários e posições de assinatura, acompanhar a ordem de assinatura (**1º Administrador → 2º Cliente sem conta**) e organizar **PDF original**, **PDF final assinado** e **Evidências** em áreas separadas.

Construída com **HTML5, CSS3 e JavaScript puro** e comentários didáticos em português.

---

## Estrutura de pastas

```text
NEXO/
├── frontend/
│   ├── index.html          # 7 seções, importação, editor único e modais de detalhes/envio
│   ├── css/
│   │   └── style.css       # Identidade Dark Premium, stepper, dropzone, timeline e responsividade
│   ├── js/
│   │   ├── pdf.js          # Validação, IndexedDB, renderização e exportação das cópias modificadas
│   │   ├── provider.js     # Camada adaptadora (Clicksign recomendada, D4Sign, ZapSign) — simulada
│   │   ├── data.js         # Modelo de dados, 5 status de assinatura, dados fictícios e localStorage
│   │   ├── navigation.js   # Navegação sem recarregamento e menu lateral mobile
│   │   └── app.js          # Lógica principal, wizard, fluxo de assinaturas, biblioteca e eventos
│   ├── vendor/
│   │   ├── pdf.min.js      # PDF.js 3.11.174 (Apache-2.0)
│   │   ├── pdf.worker.min.js
│   │   └── pdf-lib.min.js  # pdf-lib 1.17.1 (MIT)
│   └── pages/
│       └── README.md       # Nota técnica sobre o uso futuro da pasta pages/
└── README.md
```

---

## Como executar

1. **Diretamente no navegador:** abra `frontend/index.html`.
2. **Servidor local (recomendado para testar hash SHA-256 via `crypto.subtle`):**
   ```powershell
   python -m http.server 8000
   ```
   (dentro de `frontend/`) e acesse `http://localhost:8000`.

---

## Fluxo principal (orientado a PDF)

1. **Importar:** envie um PDF (máx. 20 MB), confira a prévia, contagem de páginas e hash SHA-256.
2. **Identificar o cliente:** escolha um cadastro existente ou informe os dados do novo signatário.
3. **Revisar e abrir:** confira o fluxo `1º Admin → 2º Cliente` e o provedor previsto. Ao confirmar, o documento é aberto no editor integrado.
4. **Editar em Documentos/Biblioteca:** preencha os dados do contrato, navegue por miniaturas/páginas, ajuste zoom, posicione texto e campos variáveis, e marque áreas de assinatura com mouse ou toque. O editor é o mesmo para documentos novos e existentes.

---

## Importante (etapa atual)

- **Não há backend, autenticação real, assinatura juridicamente válida ou disparo real de WhatsApp/e-mail nesta etapa.**
- PDFs originais e cópias modificadas são armazenados no IndexedDB; metadados e posições ficam no `localStorage`. O original não é sobrescrito.
- Textos e campos adicionados são incorporados à cópia. Campos AcroForm de texto com nomes reconhecidos também são preenchidos. A edição não reescreve texto nativo já existente no conteúdo do PDF; essa edição exige reconstruir/redigir o conteúdo original e não é oferecida pelo pdf-lib.
- Áreas de assinatura são âncoras de preparação separadas do texto incorporado e não representam assinatura eletrônica nem aparecem como desenho no PDF exportado.
- PDF.js e pdf-lib são incluídos localmente em `frontend/vendor/`, com versões fixas e arquivos de licença, sem dependência de CDN em tempo de execução.
- As funções de `js/provider.js` isolam o contrato esperado para integração futura com **Clicksign** (ou D4Sign/ZapSign).
