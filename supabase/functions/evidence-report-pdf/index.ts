import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { PDFDocument, StandardFonts, rgb } from "npm:pdf-lib@1.17.1";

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

function safeWinAnsi(text: unknown): string {
  return String(text ?? "")
    .normalize("NFC")
    .replace(/[^\x20-\xFF]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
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

    const { contract_id } = await req.json();
    if (!contract_id) return json({ error: "BAD_REQUEST" }, 400, cors);

    const { data: contract } = await userClient
      .from("contracts")
      .select("*, document_versions(*), signature_evidences(*), external_signature_validations(*), contract_events(*)")
      .eq("id", contract_id)
      .single();

    if (!contract) return json({ error: "NOT_FOUND" }, 404, cors);

    const pdf = await PDFDocument.create();
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    const bold = await pdf.embedFont(StandardFonts.HelveticaBold);

    let page = pdf.addPage([595, 842]);
    let y = 795;

    const addLine = (text: string, size = 10, isBold = false, color = rgb(0.12, 0.14, 0.18)) => {
      if (y < 60) {
        page = pdf.addPage([595, 842]);
        y = 795;
      }
      page.drawText(safeWinAnsi(text), {
        x: 42,
        y,
        size,
        font: isBold ? bold : font,
        color,
        maxWidth: 510,
        lineHeight: size * 1.35,
      });
      y -= size * 1.55;
    };

    addLine("NEXO — RELATORIO DE EVIDENCIAS E AUDITORIA", 14, true, rgb(0.1, 0.35, 0.72));
    addLine(`Contrato: ${contract.codigo} — ${contract.titulo}`, 11, true);
    addLine(`Modalidade: ${contract.modalidade} | Status: ${contract.status}`);
    addLine(`Gerado em (UTC): ${new Date().toISOString()}`);
    y -= 6;
    addLine("AVISO LEGAL: Este relatorio documenta os eventos e evidencias tecnicas registradas pelo NEXO.", 8.5, true, rgb(0.45, 0.32, 0.05));
    addLine("Ele nao garante, isoladamente, validade juridica e nao substitui assinatura qualificada ICP-Brasil.", 8.5, false, rgb(0.45, 0.32, 0.05));
    y -= 10;

    addLine("1. VERSOES CONGELADAS E HASH SHA-256 (BACKEND)", 11, true);
    const versions = (contract.document_versions || []).sort((a: any, b: any) => a.version_number - b.version_number);
    if (!versions.length) addLine("- Nenhuma versao congelada registrada.", 9.5);
    for (const v of versions) {
      addLine(`- v${v.version_number} (${v.status}) | ${v.nome_arquivo} | ${v.frozen_at}`, 9);
      addLine(`  SHA-256: ${v.sha256}`, 8);
    }
    y -= 10;

    addLine("2. ASSINATURAS E EVIDENCIAS (NEXO PROPRIA)", 11, true);
    const evidences = contract.signature_evidences || [];
    if (!evidences.length) addLine("- Nenhuma assinatura propria registrada ate o momento.", 9.5);
    for (const ev of evidences) {
      addLine(`- ${ev.signer_name} <${ev.signer_email}> | ${ev.signed_at_utc}`, 9, true);
      addLine(`  Metodo: ${ev.auth_method} | Nivel: ${ev.identity_level} | Email verificado: ${ev.email_verified ? "Sim" : "Nao"}`, 8.2);
      addLine(`  IP: ${ev.ip_address || "N/D"} | Doc SHA-256: ${ev.document_sha256}`, 8);
      addLine(`  Evidence Hash: ${ev.evidence_hash}`, 7.8);
    }
    y -= 10;

    addLine("3. VALIDACOES EXTERNAS (GOV.BR / ICP-BRASIL)", 11, true);
    const extVals = contract.external_signature_validations || [];
    if (!extVals.length) addLine("- Nenhum PDF externo importado.", 9.5);
    for (const ev of extVals) {
      addLine(`- ${ev.modality} | Status: ${ev.validation_status} | Metodo: ${ev.validation_method}`, 9, true);
      addLine(`  SHA-256: ${ev.sha256}`, 8);
      if (ev.notes) addLine(`  Notas: ${ev.notes.slice(0, 140)}`, 8);
    }
    y -= 10;

    addLine("4. HISTORICO CRONOLOGICO DE EVENTOS (APPEND-ONLY)", 11, true);
    const events = (contract.contract_events || []).sort((a: any, b: any) => String(a.created_at).localeCompare(String(b.created_at)));
    for (const e of events) {
      addLine(`- [${e.created_at}] (${e.origem}) ${e.descricao}`, 8.2);
      if (e.event_hash) addLine(`  hash: ${e.event_hash}`, 7.2, false, rgb(0.4, 0.44, 0.5));
    }

    const pdfBytes = await pdf.save();
    const reportSha256 = await sha256Hex(pdfBytes);
    const storagePath = `${user.id}/${contract.id}/evidencias/${contract.codigo}_relatorio_evidencias_${Date.now()}.pdf`;

    const adminClient = createClient(supabaseUrl, serviceRoleKey);
    const { error: upErr } = await adminClient.storage
      .from("nexo-documents")
      .upload(storagePath, pdfBytes, { contentType: "application/pdf", upsert: false });
    if (upErr) throw upErr;

    await adminClient.from("contract_documents").insert({
      owner_id: user.id,
      contract_id: contract.id,
      tipo: "evidencias",
      nome_arquivo: `${contract.codigo}_relatorio_evidencias.pdf`,
      storage_bucket: "nexo-documents",
      storage_path: storagePath,
      mime_type: "application/pdf",
      tamanho_bytes: pdfBytes.byteLength,
      paginas: pdf.getPageCount(),
      sha256: reportSha256,
      is_immutable: true,
      origem: "sistema",
    });

    const { data: signedUrlData } = await adminClient.storage
      .from("nexo-documents")
      .createSignedUrl(storagePath, 300);

    return json({ ok: true, sha256: reportSha256, signed_url: signedUrlData?.signedUrl || null }, 200, cors);
  } catch (err: any) {
    console.error("evidence-report-pdf error:", err);
    return json({ error: "INTERNAL_ERROR", message: err?.message || "Erro interno." }, 500, cors);
  }
});
