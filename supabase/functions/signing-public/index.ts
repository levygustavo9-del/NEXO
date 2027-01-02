import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get("origin") || "*";
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}

function json(body: unknown, status: number, headers: Record<string, string>) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...headers, "Content-Type": "application/json" },
  });
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function generateSixDigitOtp(): string {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return String(100000 + (buf[0] % 900000));
}

async function appendChainedEvent(
  adminClient: any,
  ownerId: string,
  contractId: string,
  tipo: string,
  descricao: string,
  origem: string,
  metadata: Record<string, unknown> = {}
) {
  const { data: prev } = await adminClient
    .from("contract_events")
    .select("event_hash")
    .eq("contract_id", contractId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  const prevHash = prev?.event_hash || "0".repeat(64);
  const ts = new Date().toISOString();
  const payloadStr = `${prevHash}|${contractId}|${tipo}|${descricao}|${origem}|${ts}|${JSON.stringify(metadata)}`;
  const eventHash = await sha256Hex(new TextEncoder().encode(payloadStr));

  await adminClient.from("contract_events").insert({
    owner_id: ownerId,
    contract_id: contractId,
    tipo,
    descricao,
    origem,
    metadata,
    prev_hash: prevHash,
    event_hash: eventHash,
    created_at: ts,
  });
}

async function sendOtpEmail(to: string, code: string, contractTitle: string) {
  const apiKey = Deno.env.get("RESEND_API_KEY");
  const from = Deno.env.get("EMAIL_FROM");
  if (!apiKey || !from) {
    return {
      status: "nao_configurado" as const,
      error: "Servico de e-mail transacional nao configurado (RESEND_API_KEY / EMAIL_FROM).",
    };
  }
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from,
        to: [to],
        subject: `Codigo de verificacao NEXO: ${code}`,
        text: `Seu codigo de uso unico para confirmar o e-mail e assinar "${contractTitle}" e: ${code}\n\nValido por 10 minutos. Nao compartilhe este codigo.`,
        html: `<div style="font-family:Inter,Arial,sans-serif;max-width:480px;margin:0 auto;padding:24px;background:#0f1115;color:#eef2f7;border-radius:12px;"><h2>Confirmacao de E-mail — NEXO</h2><p>Use o codigo abaixo para confirmar sua identidade e continuar a assinatura de <strong>${contractTitle}</strong>:</p><p style="font-size:32px;font-weight:700;letter-spacing:6px;margin:20px 0;color:#579bf9;">${code}</p><p style="font-size:12px;color:#9aa4b2;">Valido por 10 minutos e para uso unico.</p></div>`,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return { status: "falhou" as const, error: `Resend HTTP ${res.status}` };
    return { status: "enviado" as const, id: data?.id };
  } catch (err: any) {
    return { status: "falhou" as const, error: err?.message || "Erro de rede." };
  }
}

Deno.serve(async (req: Request) => {
  const cors = corsHeaders(req);
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "METHOD_NOT_ALLOWED" }, 405, cors);

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const adminClient = createClient(supabaseUrl, serviceRoleKey);

    const body = await req.json();
    const action = String(body?.action || "");
    const rawToken = String(body?.token || "");
    if (!rawToken || rawToken.length < 16) {
      return json({ error: "INVALID_TOKEN", message: "Link de assinatura invalido." }, 400, cors);
    }

    const tokenHash = await sha256Hex(new TextEncoder().encode(rawToken));
    const { data: sr, error: srErr } = await adminClient
      .from("signature_requests")
      .select("*, contracts(id, codigo, titulo, status, modalidade, owner_id), document_versions(id, version_number, sha256, storage_bucket, storage_path, nome_arquivo)")
      .eq("token_hash", tokenHash)
      .maybeSingle();

    if (srErr || !sr) {
      return json({ error: "TOKEN_NOT_FOUND", message: "Link invalido ou inexistente." }, 404, cors);
    }

    if (sr.status === "revogado" || sr.revoked_at) {
      return json({ error: "TOKEN_REVOKED", message: "Esta solicitacao foi revogada pelo remetente." }, 410, cors);
    }
    if (sr.status === "cancelado" || sr.contracts?.status === "cancelado") {
      return json({ error: "CONTRACT_CANCELLED", message: "Este contrato foi cancelado." }, 410, cors);
    }
    if (sr.status === "assinado") {
      return json({ error: "ALREADY_SIGNED", message: "Este documento ja foi assinado por voce." }, 409, cors);
    }
    if (sr.status === "recusado") {
      return json({ error: "ALREADY_REFUSED", message: "Esta solicitacao foi recusada." }, 409, cors);
    }
    if (new Date(sr.expires_at).getTime() < Date.now()) {
      await adminClient.from("signature_requests").update({ status: "expirado" }).eq("id", sr.id);
      return json({ error: "TOKEN_EXPIRED", message: "Este link de assinatura expirou." }, 410, cors);
    }
    if (sr.status === "aguardando_ordem") {
      return json({ error: "WAITING_ORDER", message: "Aguardando a assinatura dos signatarios anteriores." }, 409, cors);
    }

    const ipAddress = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("cf-connecting-ip") || null;
    const userAgent = req.headers.get("user-agent") || null;

    if (action === "inspect") {
      const now = new Date().toISOString();
      if (!sr.viewed_at) {
        await adminClient.from("signature_requests").update({ viewed_at: now, status: sr.email_verified_at ? sr.status : "visualizado" }).eq("id", sr.id);
        await adminClient.from("contract_signers").update({ visualizado_em: now }).eq("id", sr.signer_id);
        await appendChainedEvent(adminClient, sr.owner_id, sr.contract_id, "documento_visualizado", `Signatario ${sr.signer_name} (${sr.signer_email}) abriu o link de assinatura.`, "signatario", { ip: ipAddress });
      }

      const { data: ownerProfile } = await adminClient
        .from("profiles")
        .select("nome")
        .eq("id", sr.owner_id)
        .maybeSingle();

      const { data: signedUrlData } = await adminClient.storage
        .from(sr.document_versions.storage_bucket || "nexo-documents")
        .createSignedUrl(sr.document_versions.storage_path, 300);

      const { data: consentTemplate } = await adminClient
        .from("consent_templates")
        .select("id, code, version, title, body")
        .eq("modality", sr.modality)
        .eq("active", true)
        .order("version", { ascending: false })
        .limit(1)
        .maybeSingle();

      return json(
        {
          ok: true,
          request: {
            id: sr.id,
            status: sr.status,
            modality: sr.modality,
            identity_level: sr.identity_level,
            signer_name: sr.signer_name,
            signer_email: sr.signer_email,
            signer_document: sr.signer_document,
            email_verified: Boolean(sr.email_verified_at),
            expires_at: sr.expires_at,
          },
          contract: {
            codigo: sr.contracts.codigo,
            titulo: sr.contracts.titulo,
            requester_name: ownerProfile?.nome || "Administrador NEXO",
          },
          document: {
            nome_arquivo: sr.document_versions.nome_arquivo,
            version_number: sr.document_versions.version_number,
            sha256: sr.document_versions.sha256,
            signed_url: signedUrlData?.signedUrl || null,
          },
          consent_template: consentTemplate,
        },
        200,
        cors
      );
    }

    if (action === "send_otp") {
      // Rate limit: block if latest challenge is locked or created < 30s ago
      const { data: lastOtp } = await adminClient
        .from("otp_challenges")
        .select("*")
        .eq("signature_request_id", sr.id)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (lastOtp?.locked_until && new Date(lastOtp.locked_until).getTime() > Date.now()) {
        return json({ error: "OTP_LOCKED", message: "Muitas tentativas. Aguarde alguns minutos antes de tentar novamente." }, 429, cors);
      }
      if (lastOtp && Date.now() - new Date(lastOtp.created_at).getTime() < 30_000) {
        return json({ error: "OTP_COOLDOWN", message: "Aguarde 30 segundos antes de solicitar um novo codigo." }, 429, cors);
      }

      const code = generateSixDigitOtp();
      const codeHash = await sha256Hex(new TextEncoder().encode(`${sr.id}:${code}`));
      const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();

      await adminClient.from("otp_challenges").insert({
        signature_request_id: sr.id,
        email: sr.signer_email,
        code_hash: codeHash,
        expires_at: expiresAt,
        max_attempts: 5,
      });

      const emailRes = await sendOtpEmail(sr.signer_email, code, sr.contracts.titulo);
      await adminClient.from("notification_logs").insert({
        owner_id: sr.owner_id,
        contract_id: sr.contract_id,
        signer_id: sr.signer_id,
        canal: "email",
        destinatario: sr.signer_email,
        status: emailRes.status,
        provider_message_id: emailRes.id || null,
        erro: emailRes.error || null,
      });

      if (emailRes.status !== "enviado") {
        return json(
          {
            error: "EMAIL_SEND_FAILED",
            message: emailRes.error || "Nao foi possivel enviar o codigo por e-mail.",
          },
          503,
          cors
        );
      }

      await appendChainedEvent(adminClient, sr.owner_id, sr.contract_id, "otp_enviado", `Codigo de uso unico enviado para ${sr.signer_email}.`, "sistema");
      return json({ ok: true, message: `Codigo enviado para ${sr.signer_email}.` }, 200, cors);
    }

    if (action === "verify_otp") {
      const code = String(body?.code || "").replace(/\D/g, "");
      if (code.length !== 6) {
        return json({ error: "INVALID_CODE", message: "Informe o codigo de 6 digitos." }, 400, cors);
      }

      const { data: challenge } = await adminClient
        .from("otp_challenges")
        .select("*")
        .eq("signature_request_id", sr.id)
        .is("consumed_at", null)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (!challenge) {
        return json({ error: "OTP_NOT_FOUND", message: "Solicite um novo codigo de verificacao." }, 400, cors);
      }
      if (challenge.locked_until && new Date(challenge.locked_until).getTime() > Date.now()) {
        return json({ error: "OTP_LOCKED", message: "Tentativas excedidas. Aguarde o desbloqueio temporario." }, 429, cors);
      }
      if (new Date(challenge.expires_at).getTime() < Date.now()) {
        return json({ error: "OTP_EXPIRED", message: "Codigo expirado. Solicite um novo codigo." }, 410, cors);
      }

      const expectedHash = await sha256Hex(new TextEncoder().encode(`${sr.id}:${code}`));
      if (!timingSafeEqualHex(expectedHash, challenge.code_hash)) {
        const nextAttempts = challenge.attempts + 1;
        const lockUntil = nextAttempts >= challenge.max_attempts ? new Date(Date.now() + 15 * 60 * 1000).toISOString() : null;
        await adminClient
          .from("otp_challenges")
          .update({ attempts: nextAttempts, locked_until: lockUntil })
          .eq("id", challenge.id);
        return json(
          {
            error: lockUntil ? "OTP_LOCKED" : "OTP_INVALID",
            message: lockUntil
              ? "Limite de tentativas atingido. Bloqueado por 15 minutos."
              : `Codigo incorreto. Restam ${challenge.max_attempts - nextAttempts} tentativa(s).`,
          },
          lockUntil ? 429 : 400,
          cors
        );
      }

      const now = new Date().toISOString();
      await adminClient.from("otp_challenges").update({ consumed_at: now }).eq("id", challenge.id);
      await adminClient.from("signature_requests").update({ email_verified_at: now, status: "email_verificado" }).eq("id", sr.id);
      await appendChainedEvent(adminClient, sr.owner_id, sr.contract_id, "email_verificado", `E-mail ${sr.signer_email} confirmado via codigo de uso unico.`, "signatario", { ip: ipAddress });
      return json({ ok: true, email_verified_at: now }, 200, cors);
    }

    if (action === "sign") {
      if (!sr.email_verified_at) {
        return json({ error: "EMAIL_NOT_VERIFIED", message: "Confirme seu e-mail antes de assinar." }, 403, cors);
      }
      if (body?.consent_accepted !== true || !body?.consent_template_id) {
        return json({ error: "CONSENT_REQUIRED", message: "Voce precisa aceitar expressamente o termo de consentimento." }, 400, cors);
      }

      const { data: template } = await adminClient
        .from("consent_templates")
        .select("*")
        .eq("id", body.consent_template_id)
        .eq("active", true)
        .single();
      if (!template) {
        return json({ error: "CONSENT_TEMPLATE_INVALID", message: "Termo de consentimento invalido." }, 400, cors);
      }

      // Re-verify document bytes hash in Storage before recording signature
      const { data: pdfFile, error: dlErr } = await adminClient.storage
        .from(sr.document_versions.storage_bucket || "nexo-documents")
        .download(sr.document_versions.storage_path);
      if (dlErr || !pdfFile) {
        return json({ error: "DOCUMENT_READ_ERROR", message: "Falha ao validar integridade do documento." }, 500, cors);
      }
      const actualSha256 = await sha256Hex(new Uint8Array(await pdfFile.arrayBuffer()));
      if (actualSha256 !== sr.document_versions.sha256) {
        await appendChainedEvent(adminClient, sr.owner_id, sr.contract_id, "integridade_falhou", "Divergencia de hash SHA-256 detectada ao tentar assinar.", "sistema", { expected: sr.document_versions.sha256, actual: actualSha256 });
        return json({ error: "DOCUMENT_INTEGRITY_FAILED", message: "O hash do documento nao corresponde a versao congelada. Assinatura bloqueada." }, 409, cors);
      }

      const now = new Date().toISOString();
      const { data: acceptance, error: accErr } = await adminClient
        .from("consent_acceptances")
        .insert({
          owner_id: sr.owner_id,
          contract_id: sr.contract_id,
          signature_request_id: sr.id,
          consent_template_id: template.id,
          consent_version: template.version,
          consent_text_snapshot: template.body,
          ip_address: ipAddress,
          user_agent: userAgent,
          accepted_at: now,
        })
        .select()
        .single();
      if (accErr) throw accErr;

      const evidencePayload = `${sr.id}|${sr.contract_id}|${actualSha256}|${sr.signer_email}|${now}|${ipAddress || ""}|${acceptance.id}`;
      const evidenceHash = await sha256Hex(new TextEncoder().encode(evidencePayload));

      await adminClient.from("signature_evidences").insert({
        owner_id: sr.owner_id,
        contract_id: sr.contract_id,
        document_version_id: sr.document_version_id,
        signature_request_id: sr.id,
        signer_id: sr.signer_id,
        consent_acceptance_id: acceptance.id,
        modality: sr.modality,
        document_sha256: actualSha256,
        signer_name: sr.signer_name,
        signer_email: sr.signer_email,
        signer_document: sr.signer_document || "",
        email_verified: true,
        email_verified_at: sr.email_verified_at,
        auth_method: "link_token_sha256+email_otp",
        identity_level: sr.identity_level,
        ip_address: ipAddress,
        user_agent: userAgent,
        signed_at_utc: now,
        evidence_hash: evidenceHash,
      });

      await adminClient.from("signature_requests").update({ status: "assinado", signed_at: now }).eq("id", sr.id);
      await adminClient.from("contract_signers").update({ status: "assinado", assinado_em: now }).eq("id", sr.signer_id);

      // Advance next signer or finalize contract
      const { data: allReqs } = await adminClient
        .from("signature_requests")
        .select("id, signer_id, ordem, status")
        .eq("contract_id", sr.contract_id)
        .eq("document_version_id", sr.document_version_id)
        .order("ordem", { ascending: true });

      const allSigned = (allReqs || []).every((r: any) => r.status === "assinado");
      if (allSigned) {
        await adminClient.from("document_versions").update({ status: "concluida" }).eq("id", sr.document_version_id);
        await adminClient.from("contracts").update({ status: "concluido", ultima_atualizacao: now }).eq("id", sr.contract_id);
        await appendChainedEvent(adminClient, sr.owner_id, sr.contract_id, "assinatura_registrada", `Assinatura de ${sr.signer_name} (${sr.signer_email}) registrada. Processo concluido.`, "signatario", { evidence_hash: evidenceHash, sha256: actualSha256 });
      } else {
        const nextReq = (allReqs || []).find((r: any) => r.status === "aguardando_ordem");
        if (nextReq) {
          await adminClient.from("signature_requests").update({ status: "pendente" }).eq("id", nextReq.id);
          await adminClient.from("contract_signers").update({ status: "enviado" }).eq("id", nextReq.signer_id);
        }
        await adminClient.from("contracts").update({ status: "parcialmente_assinado", ultima_atualizacao: now }).eq("id", sr.contract_id);
        await appendChainedEvent(adminClient, sr.owner_id, sr.contract_id, "assinatura_registrada", `Assinatura de ${sr.signer_name} (${sr.signer_email}) registrada.`, "signatario", { evidence_hash: evidenceHash, sha256: actualSha256 });
      }

      return json({ ok: true, signed_at_utc: now, evidence_hash: evidenceHash, contract_completed: allSigned }, 200, cors);
    }

    if (action === "refuse") {
      const reason = String(body?.reason || "").slice(0, 500);
      const now = new Date().toISOString();
      await adminClient.from("signature_requests").update({ status: "recusado", refused_reason: reason }).eq("id", sr.id);
      await adminClient.from("contract_signers").update({ status: "recusado", recusado_motivo: reason }).eq("id", sr.signer_id);
      await adminClient.from("contracts").update({ status: "recusado", ultima_atualizacao: now }).eq("id", sr.contract_id);
      await appendChainedEvent(adminClient, sr.owner_id, sr.contract_id, "recusado", `Signatario ${sr.signer_name} recusou a assinatura.${reason ? ` Motivo: ${reason}` : ""}`, "signatario", { ip: ipAddress });
      return json({ ok: true }, 200, cors);
    }

    return json({ error: "UNKNOWN_ACTION", message: "Acao invalida." }, 400, cors);
  } catch (err: any) {
    console.error("signing-public error:", err);
    return json({ error: "INTERNAL_ERROR", message: err?.message || "Erro interno." }, 500, cors);
  }
});
