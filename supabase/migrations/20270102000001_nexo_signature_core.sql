-- ==========================================================================
-- NEXO — Core Independente de Assinatura Eletrônica (Sem terceiros pagos)
-- Modalidades: nexo_propria | govbr_externo | icp_brasil
-- ==========================================================================

-- 1. Atualizar CHECK constraints e defaults existentes
alter table public.profiles drop constraint if exists profiles_provedor_padrao_check;
update public.profiles
set provedor_padrao = 'nexo_propria'
where provedor_padrao in ('clicksign', 'd4sign', 'zapsign') or provedor_padrao is null;
alter table public.profiles
  alter column provedor_padrao set default 'nexo_propria';
alter table public.profiles
  add constraint profiles_provedor_padrao_check
  check (provedor_padrao = any (array['nexo_propria'::text, 'govbr_externo'::text, 'icp_brasil'::text]));

alter table public.contracts drop constraint if exists contracts_provedor_check;
update public.contracts
set provedor = 'nexo_propria'
where provedor in ('clicksign', 'd4sign', 'zapsign') or provedor is null;
alter table public.contracts
  alter column provedor set default 'nexo_propria';
alter table public.contracts
  add constraint contracts_provedor_check
  check (provedor = any (array['nexo_propria'::text, 'govbr_externo'::text, 'icp_brasil'::text]));

alter table public.contracts drop constraint if exists contracts_status_check;
alter table public.contracts
  add constraint contracts_status_check
  check (status = any (array[
    'rascunho'::text,
    'aguardando_assinatura'::text,
    'aguardando_admin'::text,
    'aguardando_cliente'::text,
    'visualizado'::text,
    'parcialmente_assinado'::text,
    'aguardando_validacao'::text,
    'concluido'::text,
    'recusado'::text,
    'expirado'::text,
    'cancelado'::text
  ]));

alter table public.contracts
  add column if not exists modalidade text not null default 'nexo_propria',
  add column if not exists current_version_id uuid,
  add column if not exists identity_level text not null default 'email_otp_consentimento';

alter table public.contracts drop constraint if exists contracts_modalidade_check;
alter table public.contracts
  add constraint contracts_modalidade_check
  check (modalidade = any (array['nexo_propria'::text, 'govbr_externo'::text, 'icp_brasil'::text]));

alter table public.contract_documents drop constraint if exists contract_documents_origem_check;
alter table public.contract_documents
  add constraint contract_documents_origem_check
  check (origem = any (array['upload'::text, 'editor'::text, 'sistema'::text, 'govbr_externo'::text, 'icp_brasil'::text, 'provedor'::text]));

alter table public.contract_documents drop constraint if exists contract_documents_tipo_check;
alter table public.contract_documents
  add constraint contract_documents_tipo_check
  check (tipo = any (array[
    'original'::text,
    'preparado'::text,
    'congelado'::text,
    'final_assinado'::text,
    'evidencias'::text,
    'govbr_assinado'::text,
    'icp_assinado'::text
  ]));

alter table public.contract_events drop constraint if exists contract_events_origem_check;
alter table public.contract_events
  add constraint contract_events_origem_check
  check (origem = any (array['usuario'::text, 'signatario'::text, 'sistema'::text, 'provedor'::text]));

alter table public.contract_events
  add column if not exists prev_hash text,
  add column if not exists event_hash text;

alter table public.notification_logs drop constraint if exists notification_logs_canal_check;
alter table public.notification_logs
  add constraint notification_logs_canal_check
  check (canal = any (array['email'::text, 'whatsapp'::text, 'link_compartilhado'::text, 'sistema'::text]));

-- 2. Versões congeladas de documento (SHA-256 calculado exclusivamente no backend)
create table if not exists public.document_versions (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  contract_id uuid not null references public.contracts(id) on delete cascade,
  document_id uuid references public.contract_documents(id) on delete set null,
  version_number integer not null check (version_number >= 1),
  storage_bucket text not null default 'nexo-documents',
  storage_path text not null,
  nome_arquivo text not null,
  tamanho_bytes bigint not null check (tamanho_bytes >= 0 and tamanho_bytes <= 20971520),
  sha256 text not null check (length(sha256) = 64),
  hash_source text not null default 'backend' check (hash_source = 'backend'),
  status text not null default 'congelada' check (status in ('congelada', 'concluida', 'substituida', 'cancelada')),
  frozen_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete set null,
  unique (contract_id, version_number)
);

alter table public.contracts
  drop constraint if exists contracts_current_version_id_fkey;
alter table public.contracts
  add constraint contracts_current_version_id_fkey
  foreign key (current_version_id) references public.document_versions(id) on delete set null;

create index if not exists idx_document_versions_contract on public.document_versions(contract_id);
create index if not exists idx_document_versions_owner on public.document_versions(owner_id);

-- 3. Templates de consentimento versionados
create table if not exists public.consent_templates (
  id uuid primary key default gen_random_uuid(),
  code text not null,
  version integer not null check (version >= 1),
  modality text not null check (modality in ('nexo_propria', 'govbr_externo', 'icp_brasil')),
  title text not null,
  body text not null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (code, version)
);

insert into public.consent_templates (code, version, modality, title, body, active)
values (
  'nexo_consent_padrao',
  1,
  'nexo_propria',
  'Declaração de Leitura e Aceite de Assinatura Eletrônica',
  'Declaro que li integralmente o documento apresentado, conferi meus dados de identificação e manifesto de forma livre e expressa minha vontade de assiná-lo eletronicamente por meio da plataforma NEXO. Reconheço que a confirmação do meu e-mail por código de uso único, aliada ao registro de data/hora UTC, endereço IP, navegador (User-Agent) e hash SHA-256 desta versão do documento, integra o registro de evidências desta operação. Estou ciente de que esta modalidade própria do NEXO não constitui assinatura eletrônica qualificada ICP-Brasil e não substitui verificação documental ou biométrica adicional quando legalmente exigida.',
  true
)
on conflict (code, version) do nothing;

-- 4. Solicitações individuais de assinatura (token armazenado APENAS como hash SHA-256)
create table if not exists public.signature_requests (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  contract_id uuid not null references public.contracts(id) on delete cascade,
  document_version_id uuid not null references public.document_versions(id) on delete cascade,
  signer_id uuid not null references public.contract_signers(id) on delete cascade,
  modality text not null default 'nexo_propria' check (modality in ('nexo_propria', 'govbr_externo', 'icp_brasil')),
  ordem integer not null default 1 check (ordem >= 1),
  token_hash text not null unique check (length(token_hash) = 64),
  signer_name text not null,
  signer_email text not null,
  signer_document text default '',
  status text not null default 'pendente' check (status in (
    'aguardando_ordem', 'pendente', 'enviado', 'visualizado',
    'email_verificado', 'assinado', 'recusado', 'expirado', 'revogado', 'cancelado'
  )),
  identity_level text not null default 'email_otp_consentimento',
  expires_at timestamptz not null,
  sent_at timestamptz,
  viewed_at timestamptz,
  email_verified_at timestamptz,
  signed_at timestamptz,
  revoked_at timestamptz,
  refused_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_signature_requests_contract on public.signature_requests(contract_id);
create index if not exists idx_signature_requests_owner on public.signature_requests(owner_id);
create index if not exists idx_signature_requests_signer on public.signature_requests(signer_id);
create index if not exists idx_signature_requests_version on public.signature_requests(document_version_id);

-- 5. Desafios OTP (hash do código de uso único — acesso exclusivo do backend via service_role)
create table if not exists public.otp_challenges (
  id uuid primary key default gen_random_uuid(),
  signature_request_id uuid not null references public.signature_requests(id) on delete cascade,
  email text not null,
  code_hash text not null check (length(code_hash) = 64),
  attempts integer not null default 0 check (attempts >= 0),
  max_attempts integer not null default 5 check (max_attempts >= 1),
  expires_at timestamptz not null,
  locked_until timestamptz,
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_otp_challenges_request on public.otp_challenges(signature_request_id);

-- 6. Registro imutável de aceite de consentimento
create table if not exists public.consent_acceptances (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  contract_id uuid not null references public.contracts(id) on delete cascade,
  signature_request_id uuid not null unique references public.signature_requests(id) on delete cascade,
  consent_template_id uuid not null references public.consent_templates(id),
  consent_version integer not null,
  consent_text_snapshot text not null,
  ip_address text,
  user_agent text,
  accepted_at timestamptz not null default now()
);

create index if not exists idx_consent_acceptances_contract on public.consent_acceptances(contract_id);
create index if not exists idx_consent_acceptances_owner on public.consent_acceptances(owner_id);

-- 7. Registro imutável de evidências da assinatura
create table if not exists public.signature_evidences (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  contract_id uuid not null references public.contracts(id) on delete cascade,
  document_version_id uuid not null references public.document_versions(id) on delete cascade,
  signature_request_id uuid not null unique references public.signature_requests(id) on delete cascade,
  signer_id uuid not null references public.contract_signers(id) on delete cascade,
  consent_acceptance_id uuid references public.consent_acceptances(id),
  modality text not null check (modality in ('nexo_propria', 'govbr_externo', 'icp_brasil')),
  document_sha256 text not null check (length(document_sha256) = 64),
  signer_name text not null,
  signer_email text not null,
  signer_document text default '',
  email_verified boolean not null default false,
  email_verified_at timestamptz,
  auth_method text not null,
  identity_level text not null,
  ip_address text,
  user_agent text,
  signed_at_utc timestamptz not null default now(),
  evidence_hash text not null check (length(evidence_hash) = 64)
);

create index if not exists idx_signature_evidences_contract on public.signature_evidences(contract_id);
create index if not exists idx_signature_evidences_owner on public.signature_evidences(owner_id);

-- 8. Validações de PDFs assinados externamente (GOV.BR e ICP-Brasil)
create table if not exists public.external_signature_validations (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  contract_id uuid not null references public.contracts(id) on delete cascade,
  document_id uuid not null references public.contract_documents(id) on delete cascade,
  modality text not null check (modality in ('govbr_externo', 'icp_brasil')),
  sha256 text not null check (length(sha256) = 64),
  validation_method text not null check (validation_method in ('inspecao_estrutural_pdf', 'manual_validar_iti', 'pades_criptografico')),
  validation_status text not null check (validation_status in ('pendente_validacao_manual', 'assinatura_detectada_nao_verificada', 'valida', 'invalida', 'expirada', 'revogada')),
  has_signature_dictionary boolean not null default false,
  signature_count integer not null default 0,
  certificate_subject text,
  certificate_issuer text,
  certificate_serial text,
  valid_from timestamptz,
  valid_to timestamptz,
  notes text,
  validated_by uuid references auth.users(id) on delete set null,
  validated_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_external_validations_contract on public.external_signature_validations(contract_id);
create index if not exists idx_external_validations_owner on public.external_signature_validations(owner_id);

-- 9. Proteção append-only para registros de auditoria (impede UPDATE/DELETE indevidos)
create or replace function public.prevent_audit_mutation()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  raise exception 'Registros de auditoria sao imutaveis e nao podem ser alterados ou excluidos diretamente.';
end;
$$;

drop trigger if exists trg_signature_evidences_immutable on public.signature_evidences;
create trigger trg_signature_evidences_immutable
  before update or delete on public.signature_evidences
  for each row execute function public.prevent_audit_mutation();

drop trigger if exists trg_consent_acceptances_immutable on public.consent_acceptances;
create trigger trg_consent_acceptances_immutable
  before update or delete on public.consent_acceptances
  for each row execute function public.prevent_audit_mutation();

drop trigger if exists trg_contract_events_no_update on public.contract_events;
create trigger trg_contract_events_no_update
  before update on public.contract_events
  for each row execute function public.prevent_audit_mutation();

-- 10. RLS estrita em todas as novas tabelas
alter table public.document_versions enable row level security;
alter table public.consent_templates enable row level security;
alter table public.signature_requests enable row level security;
alter table public.otp_challenges enable row level security;
alter table public.consent_acceptances enable row level security;
alter table public.signature_evidences enable row level security;
alter table public.external_signature_validations enable row level security;

-- document_versions: dono lê apenas as suas; escrita via Edge Function (service_role)
drop policy if exists "document_versions_select_own" on public.document_versions;
create policy "document_versions_select_own"
  on public.document_versions for select
  using (auth.uid() = owner_id);

-- consent_templates: leitura pública autenticada e anônima (texto exibido ao signatário)
drop policy if exists "consent_templates_select_active" on public.consent_templates;
create policy "consent_templates_select_active"
  on public.consent_templates for select
  using (active = true);

-- signature_requests: dono lê apenas as suas; escrita controlada por Edge Function
drop policy if exists "signature_requests_select_own" on public.signature_requests;
create policy "signature_requests_select_own"
  on public.signature_requests for select
  using (auth.uid() = owner_id);

-- otp_challenges: ZERO policies -> exclusivamente service_role (Edge Functions)

-- consent_acceptances: dono lê apenas os seus; imutável via trigger
drop policy if exists "consent_acceptances_select_own" on public.consent_acceptances;
create policy "consent_acceptances_select_own"
  on public.consent_acceptances for select
  using (auth.uid() = owner_id);

-- signature_evidences: dono lê apenas as suas; imutável via trigger
drop policy if exists "signature_evidences_select_own" on public.signature_evidences;
create policy "signature_evidences_select_own"
  on public.signature_evidences for select
  using (auth.uid() = owner_id);

-- external_signature_validations: dono lê as suas e pode registrar resultado de validação manual
drop policy if exists "external_validations_select_own" on public.external_signature_validations;
create policy "external_validations_select_own"
  on public.external_signature_validations for select
  using (auth.uid() = owner_id);

drop policy if exists "external_validations_update_manual_own" on public.external_signature_validations;
create policy "external_validations_update_manual_own"
  on public.external_signature_validations for update
  using (auth.uid() = owner_id and validation_method = 'manual_validar_iti')
  with check (auth.uid() = owner_id and validation_method = 'manual_validar_iti');
