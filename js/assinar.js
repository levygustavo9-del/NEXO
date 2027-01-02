/* ==========================================================================
   NEXO — assinar.js
   Experiência pública independente para o signatário (sem conta NEXO).
   Comunica-se exclusivamente com a Edge Function `signing-public`,
   que valida token hash, OTP, integridade SHA-256 e consentimento no backend.
   ========================================================================== */

const SIGNING_API_URL = 'https://rvegnbniyhsdqnugflmo.supabase.co/functions/v1/signing-public';

let state = {
  token: '',
  emailVerified: false,
  consentTemplateId: null
};

function mostrarFeedback(mensagem = '', tipo = '') {
  const el = document.getElementById('signer-feedback');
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

async function callSigningApi(payload) {
  const res = await fetch(SIGNING_API_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...payload, token: state.token })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.message || data?.error || `Erro HTTP ${res.status}`);
  }
  return data;
}

function atualizarBotaoAssinar() {
  const btn = document.getElementById('btn-confirm-sign');
  const check = document.getElementById('checkbox-consent');
  if (!btn || !check) return;
  btn.disabled = !(state.emailVerified && check.checked && state.consentTemplateId);
}

function formatarModalidade(mod) {
  if (mod === 'govbr_externo') return 'Assinatura GOV.BR (externa)';
  if (mod === 'icp_brasil') return 'Assinatura Qualificada ICP-Brasil';
  return 'Assinatura Eletrônica Própria NEXO';
}

async function inicializarPaginaSignatario() {
  const params = new URLSearchParams(window.location.search);
  state.token = params.get('token') || '';

  const loading = document.getElementById('signer-loading');
  const content = document.getElementById('signer-content');
  const badge = document.getElementById('signer-status-badge');

  if (!state.token) {
    loading.hidden = true;
    badge.textContent = 'Link ausente';
    mostrarFeedback('Link de assinatura inválido: token não encontrado na URL.', 'error');
    return;
  }

  try {
    const data = await callSigningApi({ action: 'inspect' });
    loading.hidden = true;
    content.hidden = false;

    state.emailVerified = Boolean(data.request.email_verified);
    state.consentTemplateId = data.consent_template?.id || null;

    badge.textContent = state.emailVerified ? 'E-mail verificado' : 'Aguardando verificação';
    badge.className = `badge ${state.emailVerified ? 'badge--finalizado' : 'badge--aguardando'}`;

    document.getElementById('signer-contract-code').textContent = `${data.contract.codigo} • Versão ${data.document.version_number}`;
    document.getElementById('signer-contract-title').textContent = data.contract.titulo;
    document.getElementById('signer-requester').textContent = data.contract.requester_name;
    document.getElementById('signer-name').textContent = data.request.signer_name;
    document.getElementById('signer-email').textContent = data.request.signer_email;
    document.getElementById('signer-modality').textContent = formatarModalidade(data.request.modality);
    document.getElementById('signer-identity-note').textContent =
      data.request.identity_level === 'email_otp_consentimento'
        ? 'Confirmação por e-mail (OTP) + consentimento registrado. Não equivale a certificado ICP-Brasil.'
        : data.request.identity_level;
    document.getElementById('signer-doc-hash').textContent = data.document.sha256;

    const iframe = document.getElementById('signer-pdf-iframe');
    const openLink = document.getElementById('signer-open-pdf');
    if (data.document.signed_url) {
      iframe.src = data.document.signed_url;
      openLink.href = data.document.signed_url;
    }

    if (data.consent_template) {
      document.getElementById('consent-title').textContent = `${data.consent_template.title} (v${data.consent_template.version})`;
      document.getElementById('consent-body').textContent = data.consent_template.body;
    }

    if (state.emailVerified) {
      document.getElementById('signer-otp-controls').hidden = true;
      document.getElementById('signer-otp-status').textContent = 'E-mail confirmado com sucesso via código de uso único.';
    }

    atualizarBotaoAssinar();
  } catch (erro) {
    loading.hidden = true;
    badge.textContent = 'Indisponível';
    badge.className = 'badge badge--recusado';
    mostrarFeedback(erro.message || 'Não foi possível carregar esta solicitação.', 'error');
  }
}

document.addEventListener('DOMContentLoaded', () => {
  inicializarPaginaSignatario();

  document.getElementById('checkbox-consent')?.addEventListener('change', atualizarBotaoAssinar);

  document.getElementById('btn-send-otp')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.textContent = 'Enviando...';
    mostrarFeedback();
    try {
      const res = await callSigningApi({ action: 'send_otp' });
      mostrarFeedback(res.message || 'Código enviado para o seu e-mail.', 'success');
    } catch (erro) {
      mostrarFeedback(erro.message || 'Não foi possível enviar o código.', 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Reenviar código';
    }
  });

  document.getElementById('btn-verify-otp')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    const code = document.getElementById('input-otp-code').value.trim();
    if (!code) {
      mostrarFeedback('Digite o código de 6 dígitos recebido no e-mail.', 'error');
      return;
    }
    btn.disabled = true;
    btn.textContent = 'Verificando...';
    mostrarFeedback();
    try {
      await callSigningApi({ action: 'verify_otp', code });
      state.emailVerified = true;
      document.getElementById('signer-otp-controls').hidden = true;
      document.getElementById('signer-otp-status').textContent = 'E-mail confirmado com sucesso via código de uso único.';
      const badge = document.getElementById('signer-status-badge');
      badge.textContent = 'E-mail verificado';
      badge.className = 'badge badge--finalizado';
      mostrarFeedback('E-mail confirmado! Agora leia o termo abaixo e confirme sua assinatura.', 'success');
      atualizarBotaoAssinar();
    } catch (erro) {
      mostrarFeedback(erro.message || 'Código inválido.', 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Confirmar código';
    }
  });

  document.getElementById('btn-confirm-sign')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    const accepted = document.getElementById('checkbox-consent').checked;
    if (!state.emailVerified || !accepted || !state.consentTemplateId) return;

    btn.disabled = true;
    btn.textContent = 'Registrando assinatura...';
    mostrarFeedback();
    try {
      const res = await callSigningApi({
        action: 'sign',
        consent_accepted: true,
        consent_template_id: state.consentTemplateId
      });
      document.getElementById('signer-content').hidden = true;
      document.getElementById('signer-done').hidden = false;
      document.getElementById('signer-done-title').textContent = 'Assinatura registrada com sucesso';
      document.getElementById('signer-done-desc').textContent =
        `Sua manifestação de vontade foi registrada em ${res.signed_at_utc} (UTC) e vinculada ao hash SHA-256 desta versão do documento.`;
      document.getElementById('signer-done-hash-box').hidden = false;
      document.getElementById('signer-done-hash').textContent = res.evidence_hash;
      const badge = document.getElementById('signer-status-badge');
      badge.textContent = 'Assinado';
      badge.className = 'badge badge--finalizado';
    } catch (erro) {
      mostrarFeedback(erro.message || 'Não foi possível registrar a assinatura.', 'error');
      btn.disabled = false;
      btn.textContent = 'Confirmar assinatura';
    }
  });

  document.getElementById('btn-refuse-sign')?.addEventListener('click', async () => {
    const reason = window.prompt('Informe o motivo da recusa (opcional):', '');
    if (reason === null) return;
    try {
      await callSigningApi({ action: 'refuse', reason });
      document.getElementById('signer-content').hidden = true;
      document.getElementById('signer-done').hidden = false;
      document.getElementById('signer-done-title').textContent = 'Solicitação recusada';
      document.getElementById('signer-done-title').style.color = 'var(--status-danger-text)';
      document.getElementById('signer-done-desc').textContent = 'Sua recusa foi registrada e comunicada no histórico do contrato.';
      const badge = document.getElementById('signer-status-badge');
      badge.textContent = 'Recusado';
      badge.className = 'badge badge--recusado';
    } catch (erro) {
      mostrarFeedback(erro.message || 'Não foi possível registrar a recusa.', 'error');
    }
  });
});
