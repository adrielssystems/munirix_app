import { NextResponse } from 'next/server';
import { generateText } from 'ai';
import { query } from '@/lib/db';
import { requireSuperadmin } from '@/lib/auth';
import { resolveAdminLLM, resolveFallbackLLM } from '@/lib/ai/provider';

export const dynamic = 'force-dynamic';

function extractJsonObject(raw) {
  const cleaned = String(raw || '')
    .replace(/```json\s*/gi, '')
    .replace(/```/g, '')
    .trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    return JSON.parse(cleaned.slice(start, end + 1));
  } catch {
    return null;
  }
}

export async function POST(req, { params }) {
  const auth = await requireSuperadmin();
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  try {
    const { id } = await params;
    const body = await req.json().catch(() => ({}));
    const question = String(body?.question || '').trim();

    const [tenantRes, aiRes, metaRes, googleRes, servicesRes, rulesRes, logsRes, messagesRes] =
      await Promise.all([
        query(
          `SELECT id, name, slug, status, account_type, industry, timezone, enabled_modules, branding, onboarding_completed
           FROM tenants WHERE id = $1 LIMIT 1`,
          [id]
        ),
        query(`SELECT * FROM tenant_ai_configs WHERE tenant_id = $1 LIMIT 1`, [id]),
        query(
          `SELECT whatsapp_provider, evolution_instance, bot_enabled, is_active, phone_number_id
           FROM tenant_meta_configs WHERE tenant_id = $1 AND channel = 'whatsapp' LIMIT 1`,
          [id]
        ),
        query(
          `SELECT status, google_email, calendar_sync_enabled, last_error
           FROM tenant_google_integrations WHERE tenant_id = $1 LIMIT 1`,
          [id]
        ),
        query(`SELECT name, duration_minutes, price, is_active FROM services WHERE tenant_id = $1`, [id]),
        query(
          `SELECT day_of_week, is_active, start_time, end_time FROM availability_rules WHERE tenant_id = $1`,
          [id]
        ),
        query(
          `SELECT event_type, created_at, LEFT(payload::text, 200) AS preview
           FROM webhook_logs WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 8`,
          [id]
        ),
        query(
          `SELECT sender_type, message_type, content, created_at
           FROM messages WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 12`,
          [id]
        ),
      ]);

    const tenant = tenantRes.rows[0];
    if (!tenant) {
      return NextResponse.json({ error: 'Tenant no encontrado.' }, { status: 404 });
    }

    const contextPayload = {
      tenant,
      aiConfig: aiRes.rows[0] || null,
      whatsappConfig: metaRes.rows[0] || null,
      googleIntegration: googleRes.rows[0] || null,
      servicesCount: servicesRes.rows.length,
      services: servicesRes.rows,
      availabilityRules: rulesRes.rows,
      recentWebhookLogs: logsRes.rows,
      recentMessages: messagesRes.rows,
    };

    const system = `Eres un ingeniero senior de soporte e IA de la plataforma Munirix (CRM + Agentes IA en WhatsApp + Google Calendar).
Analiza la configuración completa del tenant y responde ÚNICAMENTE con un objeto JSON válido con esta estructura exacta:
{
  "summary": "Diagnóstico claro y directo en español (2 a 4 oraciones) explicando el estado actual y cualquier fallo o inconsistencia detectada.",
  "issues": ["Lista de problemas o riesgos concretos detectados (ej: account_type vs industry desalineados, owner_phone faltante en modo personal, bot_enabled en false, sin horarios activos, modelo obsoleto, prompt ambiguo, etc.)"],
  "recommendations": ["Pasos concretos que el equipo de soporte debe aplicar"],
  "suggestedPrompt": "Una versión mejorada y lista para usar del system_prompt del agente para este tenant (en español), manteniendo su contexto y corrigiendo debilidades."
}`;

    const prompt = `Contexto del Tenant:\n${JSON.stringify(contextPayload, null, 2)}\n\n${
      question ? `Consulta específica de soporte: ${question}` : 'Realiza una auditoría general de soporte y calidad del prompt.'
    }`;

    let llm = await resolveAdminLLM();
    let result;
    try {
      result = await generateText({
        model: llm.model,
        system,
        prompt,
        temperature: 0.2,
      });
    } catch (err) {
      const fb = resolveFallbackLLM(llm.provider);
      if (!fb) throw err;
      llm = fb;
      result = await generateText({
        model: llm.model,
        system,
        prompt,
        temperature: 0.2,
      });
    }

    const parsed = extractJsonObject(result.text);

    return NextResponse.json({
      ok: true,
      provider: llm.provider,
      modelName: llm.modelName,
      analysis: parsed || {
        summary: result.text,
        issues: [],
        recommendations: [],
        suggestedPrompt: aiRes.rows[0]?.system_prompt || '',
      },
    });
  } catch (error) {
    console.error('[ADMIN TENANT ANALYZE ERROR]:', error);
    return NextResponse.json(
      { error: error.message || 'No se pudo analizar el tenant con IA.' },
      { status: 500 }
    );
  }
}
