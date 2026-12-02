import { NextResponse } from 'next/server';
import { query } from '@/lib/db';
import { requireSuperadmin } from '@/lib/auth';
import { normalizeModules } from '@/lib/modules';
import { decryptSecret } from '@/lib/crypto';
import { deleteEvolutionInstance } from '@/lib/meta/evolution';

export const dynamic = 'force-dynamic';

export async function GET(_req, { params }) {
  const auth = await requireSuperadmin();
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  try {
    const { id } = await params;

    const [tenantRes, aiRes, metaRes, googleRes, servicesRes, rulesRes, logsRes, messagesRes] =
      await Promise.all([
        query(
          `SELECT id, name, slug, status, account_type, industry, timezone, enabled_modules, branding, onboarding_completed, plan_code, trial_starts_at, trial_ends_at, created_at
           FROM tenants WHERE id = $1 LIMIT 1`,
          [id]
        ),
        query(
          `SELECT enabled, provider, model, use_platform_key, temperature, system_prompt, knowledge_base, triage_enabled, triage_prompt, handoff_keywords, memory_window, updated_at
           FROM tenant_ai_configs WHERE tenant_id = $1 LIMIT 1`,
          [id]
        ),
        query(
          `SELECT channel, whatsapp_provider, evolution_instance, evolution_api_url, bot_enabled, is_active, phone_number_id, updated_at
           FROM tenant_meta_configs WHERE tenant_id = $1 AND channel = 'whatsapp' LIMIT 1`,
          [id]
        ),
        query(
          `SELECT status, google_email, calendar_id, calendar_sync_enabled, last_synced_at, last_error
           FROM tenant_google_integrations WHERE tenant_id = $1 LIMIT 1`,
          [id]
        ),
        query(
          `SELECT id, name, duration_minutes, price, currency, is_active
           FROM services WHERE tenant_id = $1 ORDER BY is_active DESC, name ASC`,
          [id]
        ),
        query(
          `SELECT day_of_week, is_active, start_time, end_time
           FROM availability_rules WHERE tenant_id = $1 ORDER BY day_of_week ASC, start_time ASC`,
          [id]
        ),
        query(
          `SELECT id, channel, event_type, created_at,
                  LEFT(payload::text, 280) AS payload_preview
           FROM webhook_logs WHERE tenant_id = $1
           ORDER BY created_at DESC LIMIT 10`,
          [id]
        ),
        query(
          `SELECT m.id, m.sender_type, m.message_type, m.content, m.created_at, c.name AS contact_name, c.phone AS contact_phone
           FROM messages m
           LEFT JOIN conversations conv ON conv.id = m.conversation_id
           LEFT JOIN contacts c ON c.id = conv.contact_id
           WHERE m.tenant_id = $1
           ORDER BY m.created_at DESC LIMIT 12`,
          [id]
        ),
      ]);

    const tenant = tenantRes.rows[0];
    if (!tenant) {
      return NextResponse.json({ error: 'Tenant no encontrado.' }, { status: 404 });
    }

    const aiRow = aiRes.rows[0] || {
      enabled: true,
      provider: 'gemini',
      model: 'gemini-3.8-flash',
      use_platform_key: true,
      temperature: 0.3,
      system_prompt: '',
      knowledge_base: '',
      triage_enabled: true,
      triage_prompt: '',
      handoff_keywords: ['humano', 'asesor', 'emergencia'],
      memory_window: 16,
    };

    return NextResponse.json({
      tenant,
      aiConfig: {
        ...aiRow,
        temperature: Number(aiRow.temperature ?? 0.3),
        handoff_keywords: Array.isArray(aiRow.handoff_keywords) ? aiRow.handoff_keywords : [],
      },
      whatsappConfig: metaRes.rows[0] || null,
      googleIntegration: googleRes.rows[0] || null,
      services: servicesRes.rows,
      availabilityRules: rulesRes.rows,
      recentWebhookLogs: logsRes.rows,
      recentMessages: messagesRes.rows,
    });
  } catch (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

export async function PATCH(req, { params }) {
  const auth = await requireSuperadmin();
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  try {
    const { id } = await params;
    const body = await req.json();

    const fields = [];
    const values = [];
    let idx = 1;

    if (body.name !== undefined) {
      fields.push(`name = $${idx++}`);
      values.push(String(body.name).trim());
    }
    if (body.status !== undefined) {
      fields.push(`status = $${idx++}`);
      values.push(body.status === 'suspended' ? 'suspended' : 'active');
    }
    if (body.account_type !== undefined) {
      fields.push(`account_type = $${idx++}`);
      values.push(body.account_type === 'personal' ? 'personal' : 'business');
    }
    if (body.industry !== undefined) {
      fields.push(`industry = $${idx++}`);
      values.push(String(body.industry));
    }
    if (body.timezone !== undefined) {
      fields.push(`timezone = $${idx++}`);
      values.push(String(body.timezone));
    }
    if (body.onboarding_completed !== undefined) {
      fields.push(`onboarding_completed = $${idx++}`);
      values.push(Boolean(body.onboarding_completed));
    }
    if (body.enabled_modules !== undefined) {
      fields.push(`enabled_modules = $${idx++}::jsonb`);
      values.push(JSON.stringify(normalizeModules(body.enabled_modules)));
    }
    if (body.branding !== undefined) {
      fields.push(`branding = COALESCE(branding, '{}'::jsonb) || $${idx++}::jsonb`);
      values.push(JSON.stringify(body.branding));
    }

    let updatedTenant = null;
    if (fields.length > 0) {
      fields.push('updated_at = NOW()');
      values.push(id);

      const res = await query(
        `UPDATE tenants SET ${fields.join(', ')} WHERE id = $${idx} RETURNING *`,
        values
      );
      if (res.rowCount === 0) {
        return NextResponse.json({ error: 'Tenant no encontrado.' }, { status: 404 });
      }
      updatedTenant = res.rows[0];
    }

    if (body.aiConfig && typeof body.aiConfig === 'object') {
      const ai = body.aiConfig;
      const keywords = Array.isArray(ai.handoff_keywords)
        ? ai.handoff_keywords
        : String(ai.handoff_keywords || '')
            .split(',')
            .map((k) => k.trim())
            .filter(Boolean);

      await query(
        `INSERT INTO tenant_ai_configs (
           tenant_id, enabled, provider, model, use_platform_key, temperature,
           system_prompt, knowledge_base, triage_enabled, triage_prompt, handoff_keywords, updated_at
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, NOW())
         ON CONFLICT (tenant_id) DO UPDATE SET
           enabled = EXCLUDED.enabled,
           provider = EXCLUDED.provider,
           model = EXCLUDED.model,
           use_platform_key = EXCLUDED.use_platform_key,
           temperature = EXCLUDED.temperature,
           system_prompt = EXCLUDED.system_prompt,
           knowledge_base = EXCLUDED.knowledge_base,
           triage_enabled = EXCLUDED.triage_enabled,
           triage_prompt = EXCLUDED.triage_prompt,
           handoff_keywords = EXCLUDED.handoff_keywords,
           updated_at = NOW()`,
        [
          id,
          ai.enabled ?? true,
          ai.provider || 'gemini',
          ai.model || 'gemini-3.8-flash',
          ai.use_platform_key ?? true,
          Number(ai.temperature ?? 0.3),
          ai.system_prompt ?? '',
          ai.knowledge_base ?? '',
          ai.triage_enabled ?? true,
          ai.triage_prompt ?? '',
          JSON.stringify(keywords),
        ]
      );
    }

    if (body.whatsappConfig && typeof body.whatsappConfig === 'object') {
      const wa = body.whatsappConfig;
      await query(
        `UPDATE tenant_meta_configs
         SET bot_enabled = COALESCE($1, bot_enabled),
             is_active = COALESCE($2, is_active),
             evolution_instance = COALESCE(NULLIF($3, ''), evolution_instance),
             updated_at = NOW()
         WHERE tenant_id = $4 AND channel = 'whatsapp'`,
        [
          wa.bot_enabled !== undefined ? Boolean(wa.bot_enabled) : null,
          wa.is_active !== undefined ? Boolean(wa.is_active) : null,
          wa.evolution_instance !== undefined ? String(wa.evolution_instance).trim() : null,
          id,
        ]
      );
    }

    if (!updatedTenant && !body.aiConfig && !body.whatsappConfig) {
      return NextResponse.json({ error: 'No se enviaron campos para actualizar.' }, { status: 400 });
    }

    if (!updatedTenant) {
      const tRes = await query(`SELECT * FROM tenants WHERE id = $1 LIMIT 1`, [id]);
      updatedTenant = tRes.rows[0] || null;
    }

    return NextResponse.json({ ok: true, tenant: updatedTenant });
  } catch (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

export async function DELETE(_req, { params }) {
  const auth = await requireSuperadmin();
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  try {
    const { id } = await params;

    // 1. Obtener configuración de Evolution API antes de eliminar el tenant
    const metaRes = await query(
      `SELECT evolution_api_url, evolution_instance, evolution_api_key_encrypted
       FROM tenant_meta_configs
       WHERE tenant_id = $1 AND channel = 'whatsapp'
       LIMIT 1`,
      [id]
    );
    const meta = metaRes.rows[0];
    let evolutionDeleted = false;

    if (meta?.evolution_instance && meta.evolution_instance !== 'AdrielsSystems') {
      const apiUrl = meta.evolution_api_url || process.env.EVOLUTION_API_URL || '';
      const apiKey = decryptSecret(meta.evolution_api_key_encrypted) || process.env.EVOLUTION_API_KEY || '';
      if (apiUrl && apiKey) {
        try {
          await deleteEvolutionInstance({
            apiUrl,
            apiKey,
            instance: meta.evolution_instance,
          });
          evolutionDeleted = true;
        } catch (evoErr) {
          console.warn('[ADMIN DELETE TENANT] Aviso borrando instancia Evolution:', evoErr.message);
        }
      }
    }

    // 2. Eliminar tenant en PostgreSQL (ON DELETE CASCADE borra usuarios, chats, citas, pagos, configs)
    const res = await query(`DELETE FROM tenants WHERE id = $1 RETURNING id`, [id]);
    if (res.rowCount === 0) {
      return NextResponse.json({ error: 'Tenant no encontrado.' }, { status: 404 });
    }
    return NextResponse.json({ deleted: true, id, evolutionDeleted });
  } catch (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
