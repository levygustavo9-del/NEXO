import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

function corsHeaders(req: Request): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": req.headers.get("origin") || "*",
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

Deno.serve(async (req: Request) => {
  const cors = corsHeaders(req);
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "METHOD_NOT_ALLOWED" }, 405, cors);

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) return json({ error: "UNAUTHORIZED" }, 401, cors);

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: userData } = await userClient.auth.getUser();
    if (!userData?.user) return json({ error: "UNAUTHORIZED" }, 401, cors);
    const user = userData.user;

    const { contract_id, document_id, modality } = await req.json();
    if (!contract_id || !document_id || !["govbr_externo", "icp_brasil"].includes(modality)) {
      return json({ error: "BAD_REQUEST", message: "Parametros invalidos." }, 400, cors);
    }

    const { data: doc } = await userClient
      .from("contract_documents")
      .select("*")
      .eq("id", document_id)
      .eq("contract_id", contract_id)
      .single();
    if (!doc) return json({ error: "NOT_FOUND", message: "Documento nao encontrado." }, 404, cors);

    const adminClient = createClient(supabaseUrl, serviceRoleKey);
    const { data: fileData, error: dlErr } = await adminClient.storage
      .from(doc.storage_bucket || "nexo-documents")
      .download(doc.storage_path);
    if (dlErr || !fileData) {
      return json({ error: "STORAGE_ERROR", message: "Falha ao baixar documento no Storage." }, 500, cors);
    }

    const bytes = new Uint8Array(await fileData.arrayBuffer());
    const sha256 = await sha256Hex(bytes);

    // Honest structural PDF inspection (NO fake cryptographic validation!)
    const pdfLatin1 = new TextDecoder("latin1").decode(bytes);
    const sigMatches = pdfLatin1.match(/\/Type\s*\/Sig\b/g) || [];
    const byteRangeMatches = pdfLatin1.match(/\/ByteRange\s*\[/g) || [];
    const hasCades = /\/SubFilter\s*\/ETSI\.CAdES\.detached/i.test(pdfLatin1);
    const hasPkcs7 = /\/SubFilter\s*\/adbe\.pkcs7\.detached/i.test(pdfLatin1);
    const hasSignatureDict = sigMatches.length > 0 && byteRangeMatches.length > 0;
    const signatureCount = Math.max(sigMatches.length, byteRangeMatches.length);

    const noteParts = [
      hasSignatureDict
        ? `Inspecao estrutural detectou ${signatureCount} dicionario(s) de assinatura PDF (${hasCades ? "PAdES/CAdES" : hasPkcs7 ? "PKCS#7" : "SubFilter nao identificado"}).`
        : "Nenhuma estrutura /Type /Sig com /ByteRange foi detectada neste arquivo.",
      "ATENCAO: a verificacao criptografica completa da cadeia ICP-Brasil/GOV.BR e revogacao (LCR/OCSP) nao foi executada automaticamente neste servidor.",
      "Valide manualmente o arquivo oficial em https://validar.iti.gov.br e registre o resultado no NEXO.",
    ];

    const validationStatus = hasSignatureDict ? "assinatura_detectada_nao_verificada" : "pendente_validacao_manual";

    const { data: validationRow, error: insErr } = await adminClient
      .from("external_signature_validations")
      .insert({
        owner_id: user.id,
        contract_id,
        document_id,
        modality,
        sha256,
        validation_method: "manual_validar_iti",
        validation_status: validationStatus,
        has_signature_dictionary: hasSignatureDict,
        signature_count: signatureCount,
        notes: noteParts.join(" "),
      })
      .select()
      .single();
    if (insErr) throw insErr;

    await adminClient
      .from("contract_documents")
      .update({ sha256, is_immutable: true })
      .eq("id", document_id);

    await adminClient
      .from("contracts")
      .update({
        modalidade: modality,
        provedor: modality,
        status: "aguardando_validacao",
        ultima_atualizacao: new Date().toISOString(),
      })
      .eq("id", contract_id);

    await adminClient.from("contract_events").insert({
      owner_id: user.id,
      contract_id,
      tipo: "pdf_externo_importado",
      descricao: `PDF ${modality === "govbr_externo" ? "GOV.BR" : "ICP-Brasil"} preservado. SHA-256: ${sha256}. Aguardando validacao no VALIDAR/ITI.`,
      origem: "usuario",
      metadata: { document_id, sha256, has_signature_dictionary: hasSignatureDict, signature_count: signatureCount },
    });

    return json({ ok: true, validation: validationRow, sha256 }, 200, cors);
  } catch (err: any) {
    console.error("external-pdf-import error:", err);
    return json({ error: "INTERNAL_ERROR", message: err?.message || "Erro interno." }, 500, cors);
  }
});
