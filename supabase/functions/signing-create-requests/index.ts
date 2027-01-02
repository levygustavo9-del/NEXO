import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const DEFAULT_ORIGINS = [
  "https://levygustavo9-del.github.io",
  "http://localhost:8000",
  "http://localhost:4173",
  "http://127.0.0.1:8000",
  "http://127.0.0.1:4173",
];

function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get("origin") || "";
  const extra = (Deno.env.get("ALLOWED_ORIGINS") || "").split(",").map((s) => s.trim()).filter(Boolean);
  const allowed = new Set([...DEFAULT_ORIGINS, ...extra]);
  return {
    "Access-Control-Allow-Origin": allowed.has(origin) ? origin : origin || "*",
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

function randomTokenBase64Url(byteLen = 32): string {
  const bytes = new Uint8Array(byteLen);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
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

async function sendEmailIfConfigured(params: {
  to: string;
  subject: string;
  html: string;
  text: string;
}): Promise<{ status: "enviado" | "falhou" | "nao_configurado"; id?: string; error?: string }> {
  const apiKey = Deno.env.get("RESEND_API_KEY");
  const from = Deno.env.get("EMAIL_FROM");
  if (!apiKey || !from) {
    return {
      status: "nao_configurado",
      error: "Configure RESEND_API_KEY e EMAIL_FROM nas variaveis das Edge Functions para disparo automatico de e-mail.",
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
        to: [params.to],
        subject: params.subject,
        html: params.html,
        text: params.text,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { status: "falhou", error: `Resend HTTP ${res.status}: ${JSON.stringify(data)}` };
    }
    return { status: "enviado", id: data?.id };
  } catch (err: any) {
    return { status: "falhou", error: err?.message || "Erro de rede ao enviar e-mail." };
  }
}

Deno.serve(async (req: Request) => {
  const cors = corsHeaders(req);
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "METHOD_NOT_ALLOWED" }, 405, cors);

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) return json({ error: "UNAUTHORIZED", message: "Sessao ausente." }, 401, cors);

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: userData, error: userErr } = await userClient.auth.getUser();
    if (userErr || !userData?.user) {
      return json({ error: "UNAUTHORIZED", message: "Usuario nao autenticado." }, 401, cors);
    }
    const user = userData.user;

    const body = await req.json();
    const contractId = String(body?.contract_id || "");
    const modality = ["nexo_propria", "govbr_externo", "icp_brasil"].includes(body?.modality)
      ? body.modality
      : "nexo_propria";
    const expiresInDays = Math.min(90, Math.max(1, Number(body?.expires_in_days) || 15));
    const publicBaseUrl = String(
      body?.public_base_url || Deno.env.get("PUBLIC_APP_URL") || "https://levygustavo9-del.github.io/NEXO"
    ).replace(/\/+$/, "");

    if (!contractId) return json({ error: "BAD_REQUEST", message: "contract_id obrigatorio." }, 400, cors);

    const { data: contract, error: ctrErr } = await userClient
      .from("contracts")
      .select("*, contract_documents(*), contract_signers(*)")
      .eq("id", contractId)
      .single();

    if (ctrErr || !contract) {
      return json({ error: "NOT_FOUND", message: "Contrato nao encontrado ou sem permissao." }, 404, cors);
    }

    const docs = contract.contract_documents || [];
    const sourceDoc =
      docs.filter((d: any) => d.tipo === "preparado").sort((a: any, b: any) => (b.versao || 1) - (a.versao || 1))[0] ||
      docs.find((d: any) => d.tipo === "original");

    if (!sourceDoc) {
      return json({ error: "MISSING_DOCUMENT", message: "Nenhum PDF encontrado para este contrato." }, 400, cors);
    }

    const adminClient = createClient(supabaseUrl, serviceRoleKey);
    const { data: fileData, error: dlErr } = await adminClient.storage
      .from(sourceDoc.storage_bucket || "nexo-documents")
      .download(sourceDoc.storage_path);
    if (dlErr || !fileData) {
      return json({ error: "STORAGE_ERROR", message: "Falha ao ler PDF no Storage privado." }, 500, cors);
    }

    const pdfBytes = new Uint8Array(await fileData.arrayBuffer());
    const realSha256 = await sha256Hex(pdfBytes);

    // Freeze version in document_versions
    const { data: lastVer } = await adminClient
      .from("document_versions")
      .select("version_number")
      .eq("contract_id", contract.id)
      .order("version_number", { ascending: false })
      .limit(1)
      .maybeSingle();

    const nextVersionNumber = (lastVer?.version_number || 0) + 1;
    const frozenPath = `${user.id}/${contract.id}/congelado/v${nextVersionNumber}_${contract.codigo}.pdf`;

    const { error: upErr } = await adminClient.storage
      .from("nexo-documents")
      .upload(frozenPath, pdfBytes, { contentType: "application/pdf", upsert: false });
    if (upErr) {
      return json({ error: "STORAGE_ERROR", message: `Falha ao congelar PDF: ${upErr.message}` }, 500, cors);
    }

    const { data: frozenDocRow, error: fDocErr } = await adminClient
      .from("contract_documents")
      .insert({
        owner_id: user.id,
        contract_id: contract.id,
        tipo: "congelado",
        nome_arquivo: `${contract.codigo}_v${nextVersionNumber}_congelado.pdf`,
        storage_bucket: "nexo-documents",
        storage_path: frozenPath,
        mime_type: "application/pdf",
        tamanho_bytes: pdfBytes.byteLength,
        paginas: sourceDoc.paginas || 1,
        sha256: realSha256,
        versao: nextVersionNumber,
        is_immutable: true,
        origem: "sistema",
      })
      .select()
      .single();
    if (fDocErr) throw fDocErr;

    const { data: versionRow, error: verErr } = await adminClient
      .from("document_versions")
      .insert({
        owner_id: user.id,
        contract_id: contract.id,
        document_id: frozenDocRow.id,
        version_number: nextVersionNumber,
        storage_bucket: "nexo-documents",
        storage_path: frozenPath,
        nome_arquivo: frozenDocRow.nome_arquivo,
        tamanho_bytes: pdfBytes.byteLength,
        sha256: realSha256,
        hash_source: "backend",
        status: "congelada",
        created_by: user.id,
      })
      .select()
      .single();
    if (verErr) throw verErr;

    // Revoke any previous pending requests for this contract
    await adminClient
      .from("signature_requests")
      .update({ status: "revogado", revoked_at: new Date().toISOString() })
      .eq("contract_id", contract.id)
      .in("status", ["aguardando_ordem", "pendente", "enviado", "visualizado", "email_verificado"]);

    const signers = [...(contract.contract_signers || [])].sort((a: any, b: any) => a.ordem - b.ordem);
    if (!signers.length) {
      return json({ error: "NO_SIGNERS", message: "Cadastre ao menos um signatario antes de enviar." }, 400, cors);
    }

    const expiresAt = new Date(Date.now() + expiresInDays * 24 * 60 * 60 * 1000).toISOString();
    const { data: ownerProfile } = await adminClient
      .from("profiles")
      .select("nome, email")
      .eq("id", user.id)
      .maybeSingle();

    const requesterName = ownerProfile?.nome || user.email || "Administrador NEXO";
    const generatedLinks: Array<{ signer_id: string; signer_name: string; signer_email: string; ordem: number; url: string; email_status: string; email_error?: string }> = [];

    for (let i = 0; i < signers.length; i += 1) {
      const s = signers[i];
      const rawToken = randomTokenBase64Url(32);
      const tokenHash = await sha256Hex(new TextEncoder().encode(rawToken));
      const isFirst = i === 0;
      const signingUrl = `${publicBaseUrl}/assinar.html?token=${encodeURIComponent(rawToken)}`;

      let emailResult: { status: "enviado" | "falhou" | "nao_configurado"; id?: string; error?: string } = { status: "nao_configurado" };
      if (isFirst && modality === "nexo_propria") {
        emailResult = await sendEmailIfConfigured({
          to: s.email,
          subject: `Solicitacao de assinatura: ${contract.titulo} (${contract.codigo})`,
          text: `Ola, ${s.nome}.\n\n${requesterName} enviou o contrato "${contract.titulo}" (${contract.codigo}) para sua assinatura eletronica.\n\nAcesse o link seguro para ler o PDF integral, confirmar seu e-mail e assinar:\n${signingUrl}\n\nValidade: ${expiresInDays} dias.\nHash SHA-256 do documento: ${realSha256}`,
          html: `<div style="font-family:Inter,Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;background:#0f1115;color:#eef2f7;border-radius:12px;"><h2 style="margin:0 0 12px;">NEXO — Assinatura de Contrato</h2><p>Ola, <strong>${s.nome}</strong>.</p><p><strong>${requesterName}</strong> enviou o documento <strong>${contract.titulo}</strong> (${contract.codigo}) para sua leitura e assinatura.</p><p style="margin:24px 0;"><a href="${signingUrl}" style="display:inline-block;background:#579bf9;color:#0b0d10;font-weight:600;text-decoration:none;padding:12px 20px;border-radius:8px;">Visualizar e Assinar</a></p><p style="font-size:12px;color:#9aa4b2;">Validade do link: ${expiresInDays} dias.<br>SHA-256 do documento: <code>${realSha256}</code></p></div>`,
        });

        await adminClient.from("notification_logs").insert({
          owner_id: user.id,
          contract_id: contract.id,
          signer_id: s.id,
          canal: "email",
          destinatario: s.email,
          status: emailResult.status,
          provider_message_id: emailResult.id || null,
          erro: emailResult.error || null,
        });
      }

      await adminClient.from("signature_requests").insert({
        owner_id: user.id,
        contract_id: contract.id,
        document_version_id: versionRow.id,
        signer_id: s.id,
        modality,
        ordem: s.ordem || i + 1,
        token_hash: tokenHash,
        signer_name: s.nome,
        signer_email: s.email,
        signer_document: s.cpf_cnpj || "",
        status: isFirst ? (emailResult.status === "enviado" ? "enviado" : "pendente") : "aguardando_ordem",
        identity_level: modality === "nexo_propria" ? "email_otp_consentimento" : modality,
        expires_at: expiresAt,
        sent_at: emailResult.status === "enviado" ? new Date().toISOString() : null,
      });

      await adminClient
        .from("contract_signers")
        .update({
          status: isFirst ? "enviado" : "aguardando_ordem",
          link_expira_em: expiresAt,
        })
        .eq("id", s.id);

      generatedLinks.push({
        signer_id: s.id,
        signer_name: s.nome,
        signer_email: s.email,
        ordem: s.ordem || i + 1,
        url: signingUrl,
        email_status: emailResult.status,
        email_error: emailResult.error,
      });
    }

    const now = new Date().toISOString();
    await adminClient
      .from("contracts")
      .update({
        modalidade: modality,
        provedor: modality,
        current_version_id: versionRow.id,
        status: modality === "nexo_propria" ? "aguardando_assinatura" : "aguardando_validacao",
        enviado_em: now,
        ultima_atualizacao: now,
      })
      .eq("id", contract.id);

    await appendChainedEvent(
      adminClient,
      user.id,
      contract.id,
      "versao_congelada",
      `Versao v${nextVersionNumber} congelada no backend. SHA-256: ${realSha256}.`,
      "sistema",
      { version_id: versionRow.id, sha256: realSha256, modality }
    );

    await appendChainedEvent(
      adminClient,
      user.id,
      contract.id,
      "solicitacao_criada",
      `${signers.length} solicitacao(oes) de assinatura gerada(s) na modalidade ${modality}.`,
      "usuario",
      { modality, expires_at: expiresAt }
    );

    return json(
      {
        ok: true,
        version: { id: versionRow.id, version_number: nextVersionNumber, sha256: realSha256 },
        links: generatedLinks,
        email_configured: Boolean(Deno.env.get("RESEND_API_KEY") && Deno.env.get("EMAIL_FROM")),
      },
      200,
      cors
    );
  } catch (err: any) {
    console.error("signing-create-requests error:", err);
    return json({ error: "INTERNAL_ERROR", message: err?.message || "Erro interno." }, 500, cors);
  }
});
