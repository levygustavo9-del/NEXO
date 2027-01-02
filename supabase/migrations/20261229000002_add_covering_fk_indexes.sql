-- Migration aplicada no projeto Supabase "nexo" (ref: rvegnbniyhsdqnugflmo)
-- Consulte o histórico oficial via Supabase MCP `list_migrations`.
-- Inclui: profiles, clients, contracts, contract_documents, contract_signers,
-- contract_signature_positions, contract_editor_fields, contract_events,
-- notification_logs, webhook_events, RLS em 100% das tabelas e bucket privado "nexo-documents".
create index if not exists idx_notification_logs_signer on public.notification_logs(signer_id);
create index if not exists idx_webhook_events_contract on public.webhook_events(contract_id);
