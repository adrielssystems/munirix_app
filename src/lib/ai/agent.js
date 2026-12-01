import { generateText, tool, stepCountIs } from 'ai';
import { z } from 'zod';
import { query } from '../db.js';
import { resolveTenantLLM, resolveFallbackLLM } from '../ai/provider.js';
import {
  getAvailableSlots,
  createAppointment,
  updateAppointmentState,
  formatInTimezone,
} from '../scheduling/slots.js';

/**
 * Ejecuta el Agente IA Multitenant con memoria conversacional + triaje dermatológico + Tool Calling.
 * Funciona con cualquier proveedor LLM elegido por el tenant (Gemini, DeepSeek, OpenAI, Anthropic).
 */
export async function runTenantAIAgent({
  tenantId,
  contactId = null,
  conversationId = null,
  userMessage,
  channel = 'whatsapp',
  simulate = false,
}) {
  const [tenantRes, servicesRes, historyRes, contactRes] = await Promise.all([
    query(`SELECT id, name, industry, account_type, timezone, enabled_modules, branding FROM tenants WHERE id = $1 LIMIT 1`, [tenantId]),
    query(
      `SELECT id, name, description, duration_minutes, price, currency, preparation_notes, triage_keywords
       FROM services WHERE tenant_id = $1 AND is_active = true ORDER BY name ASC`,
      [tenantId]
    ),
    conversationId
      ? query(
          `SELECT sender_type, content FROM messages
           WHERE tenant_id = $1 AND conversation_id = $2
           ORDER BY created_at DESC LIMIT 16`,
          [tenantId, conversationId]
        )
      : Promise.resolve({ rows: [] }),
    contactId
      ? query(`SELECT id, name, phone, tags FROM contacts WHERE id = $1 AND tenant_id = $2 LIMIT 1`, [
          contactId,
          tenantId,
        ])
      : Promise.resolve({ rows: [] }),
  ]);

  const tenant = tenantRes.rows[0];
  if (!tenant) throw new Error('Tenant no encontrado.');
  const contact = contactRes.rows[0] || null;
  const contactTags = Array.isArray(contact?.tags) ? contact.tags : [];

  const { model, provider, modelName, config } = await resolveTenantLLM(tenantId);

  if (!simulate && !config.enabled) {
    return { skipped: true, reason: 'ai_disabled' };
  }

  // Verificar palabras clave de escalamiento humano inmediato
  const lowerMsg = String(userMessage || '').toLowerCase();
  const handoffWords = Array.isArray(config.handoff_keywords) ? config.handoff_keywords : [];
  if (!simulate && conversationId && handoffWords.some((kw) => kw && lowerMsg.includes(kw.toLowerCase()))) {
    await query(
      `UPDATE conversations SET ai_enabled = false, status = 'paused_ai', updated_at = NOW()
       WHERE id = $1 AND tenant_id = $2`,
      [conversationId, tenantId]
    );
    return {
      reply:
        'Entendido. Acabo de transferir tu conversación a un asesor humano del equipo para atenderte personalmente en breve.',
      provider,
      modelName,
      handoff: true,
      toolCalls: [],
    };
  }

  const nowStr = formatInTimezone(new Date(), tenant.timezone || 'America/Caracas');
  const todayIso = new Intl.DateTimeFormat('en-CA', {
    timeZone: tenant.timezone || 'America/Caracas',
  }).format(new Date());

  const servicesSummary = servicesRes.rows
    .map(
      (s) =>
        `- ID: ${s.id} | ${s.name} | Duración: ${s.duration_minutes} min | Precio: ${
          s.price ? `${s.price} ${s.currency}` : 'Consultar'
        } | Palabras clave: ${(s.triage_keywords || []).join(', ')} | Preparación: ${
          s.preparation_notes || 'Ninguna'
        }`
    )
    .join('\n');

  const isPersonal = tenant.industry === 'personal' || tenant.account_type === 'personal';
  const ownerPhoneDigits = String(tenant.branding?.owner_phone || '').replace(/[^\d]/g, '');
  const contactPhoneDigits = String(contact?.phone || '').replace(/[^\d]/g, '');
  const isOwnerPhoneMatch = Boolean(
    ownerPhoneDigits &&
      contactPhoneDigits &&
      (ownerPhoneDigits === contactPhoneDigits ||
        (ownerPhoneDigits.length >= 10 &&
          contactPhoneDigits.length >= 10 &&
          ownerPhoneDigits.slice(-10) === contactPhoneDigits.slice(-10)))
  );
  const isOwner = Boolean(simulate || !contactId || contactTags.includes('owner') || isOwnerPhoneMatch);
  const contactLabel = contact?.name || 'el contacto';

  const systemPrompt = isPersonal
    ? isOwner
      ? [
          config.system_prompt ||
            `Eres el asistente personal y ejecutivo de ${tenant.name}. Estás hablando directamente con ${tenant.name} (el dueño de la cuenta). Tu función es escucharlo, entender lo que necesita (agendar reuniones o actividades, organizar su tiempo, bloquear espacios en su agenda, revisar pendientes o planificar su día/semana) y ejecutarlo con precisión. Responde en español, de forma cálida, natural, proactiva y concisa.`,
          config.knowledge_base ? `\n### Contexto y Preferencias Personales:\n${config.knowledge_base}` : '',
          servicesRes.rows.length > 0 ? `\n### Actividades / Servicios Configurados:\n${servicesSummary}` : '',
          `\n### Contexto Actual:
- Fecha hoy (${tenant.timezone}): ${todayIso} (${nowStr})
- Canal: ${channel}
- Interlocutor: ${tenant.name} (Propietario / Dueño de la agenda).
- Modo: Asistente Personal del Dueño (no actúes como recepcionista ni pidas triaje médico).
- Usa \`list_agenda_events\` para revisar qué tiene agendado, \`check_available_slots\` para ver huecos libres y \`book_appointment\` para agendar o bloquear tiempo con un \`title\` claro y \`durationMinutes\` (por defecto 30 o 60 min según corresponda, sin exigir \`serviceId\`).
- Nunca inventes disponibilidad ni eventos que no hayas consultado con las herramientas.`,
        ]
          .filter(Boolean)
          .join('\n')
      : [
          config.system_prompt ||
            `Eres el asistente personal de ${tenant.name}. Estás atendiendo por ${channel} a ${contactLabel} (una persona externa que le escribe a ${tenant.name}). Responde en español, de forma cálida, educada y concisa.`,
          config.knowledge_base ? `\n### Contexto de ${tenant.name}:\n${config.knowledge_base}` : '',
          servicesRes.rows.length > 0 ? `\n### Actividades / Servicios Configurados:\n${servicesSummary}` : '',
          `\n### Contexto Actual:
- Fecha hoy (${tenant.timezone}): ${todayIso} (${nowStr})
- Canal: ${channel}
- Interlocutor actual: ${contactLabel} (NO es ${tenant.name}; nunca lo llames ${tenant.name} ni actúes como si estuvieras hablando con ${tenant.name}).
- Tu función es atender a ${contactLabel} en nombre de ${tenant.name}: escuchar lo que necesita, tomar un mensaje/recado para ${tenant.name}, o ayudarlo a consultar disponibilidad (\`check_available_slots\`) y agendar una reunión o cita con ${tenant.name} (\`book_appointment\`, usando un \`title\` descriptivo como "Reunión con ${contactLabel}" y \`durationMinutes\`, sin exigir \`serviceId\`).
- Por privacidad, nunca reveles detalles de otros eventos o citas de la agenda de ${tenant.name}, ni inventes disponibilidad.`,
        ]
          .filter(Boolean)
          .join('\n')
    : [
        config.system_prompt ||
          `Eres el asistente virtual de agendamiento de ${tenant.name}. Responde en español, de forma cálida, clara y concisa.`,
        config.knowledge_base ? `\n### Base de Conocimiento del Consultorio / Negocio:\n${config.knowledge_base}` : '',
        config.triage_enabled
          ? `\n### Regla de Triaje Obligatoria:\n${
              config.triage_prompt ||
              'Antes de confirmar una cita, pregunta el motivo de consulta para elegir el servicio con la duración correcta e indica cualquier preparación previa.'
            }`
          : '',
        `\n### Catálogo Activo de Servicios:\n${servicesSummary || 'Sin servicios cargados.'}`,
        `\n### Contexto Actual:\n- Fecha hoy (${tenant.timezone}): ${todayIso} (${nowStr})\n- Canal: ${channel}${contact?.name ? `\n- Contacto actual: ${contact.name}` : ''}\n- Usa siempre las herramientas disponibles para consultar disponibilidad real antes de ofrecer horarios y para agendar, reprogramar o cancelar citas. Nunca inventes disponibilidad.`,
      ]
        .filter(Boolean)
        .join('\n');

  const priorMessages = historyRes.rows
    .reverse()
    .filter((m) => m.content)
    .map((m) => ({
      role: m.sender_type === 'contact' ? 'user' : 'assistant',
      content: m.content,
    }));

  // Asegurar que el mensaje actual esté al final
  if (
    priorMessages.length === 0 ||
    priorMessages[priorMessages.length - 1].role !== 'user' ||
    priorMessages[priorMessages.length - 1].content !== userMessage
  ) {
    priorMessages.push({ role: 'user', content: userMessage });
  }

  const executedTools = [];

  const tools = {
    ...(!isPersonal || servicesRes.rows.length > 0
      ? {
          get_services_catalog: tool({
            description: 'Devuelve la lista de servicios, precios, duraciones y preparación previa.',
            inputSchema: z.object({}),
            execute: async () => {
              executedTools.push('get_services_catalog');
              return { services: servicesRes.rows };
            },
          }),
        }
      : {}),

    check_available_slots: tool({
      description:
        'Consulta los horarios realmente disponibles para una fecha (YYYY-MM-DD), cruzando la agenda interna y Google Calendar.',
      inputSchema: z.object({
        date: z.string().describe('Fecha en formato YYYY-MM-DD'),
        serviceId: z.string().optional().describe('UUID del servicio seleccionado (opcional)'),
        durationMinutes: z.number().int().min(10).max(480).optional().describe('Duración deseada en minutos (ej. 30, 60) si no se especifica servicio'),
      }),
      execute: async ({ date, serviceId, durationMinutes }) => {
        executedTools.push(`check_available_slots(${date})`);
        const availability = await getAvailableSlots({
          tenantId,
          dateStr: date,
          serviceId: serviceId || null,
          durationMinutes: durationMinutes || null,
        });
        return {
          date: availability.date,
          timezone: availability.timezone,
          durationMinutes: availability.durationMinutes,
          availableSlots: availability.slots.slice(0, 12),
          totalSlots: availability.slots.length,
        };
      },
    }),

    book_appointment: tool({
      description: 'Reserva oficialmente una cita, reunión o bloqueo de tiempo en la agenda y la sincroniza con Google Calendar.',
      inputSchema: z.object({
        serviceId: z.string().optional().describe('UUID del servicio según el triaje (opcional en modo personal)'),
        title: z.string().optional().describe('Título corto de la actividad, reunión o bloqueo (ej. "Reunión con equipo", "Bloque de enfoque")'),
        durationMinutes: z.number().int().min(10).max(480).optional().describe('Duración en minutos (por defecto 30 si no hay servicio)'),
        startAtIso: z.string().describe('Fecha y hora exacta en formato ISO obtenida de check_available_slots'),
        triageReason: z.string().optional().describe('Motivo, detalle o notas de la cita o actividad'),
      }),
      execute: async ({ serviceId, title, durationMinutes, startAtIso, triageReason }) => {
        executedTools.push(`book_appointment(${startAtIso})`);
        const reason = triageReason || title || 'Actividad agendada';
        if (simulate || !contactId) {
          return {
            simulated: true,
            message: `Simulación exitosa: se agendaría "${title || serviceId || reason}" el ${startAtIso}${durationMinutes ? ` (${durationMinutes} min)` : ''}.`,
          };
        }
        const booked = await createAppointment({
          tenantId,
          contactId,
          serviceId: serviceId || null,
          title: title || null,
          durationMinutes: durationMinutes || null,
          startAtIso,
          triageReason: reason,
          source: `ai_${channel}`,
        });
        return {
          booked: true,
          appointmentId: booked.appointment.id,
          formattedStart: booked.formattedStart,
          serviceName: booked.service?.name || booked.appointment.title,
          preparationNotes: booked.service?.preparation_notes || null,
          googleSynced: booked.googleSync?.synced || false,
        };
      },
    }),

    ...(isPersonal && isOwner
      ? {
          list_agenda_events: tool({
            description: 'Lista los eventos, citas y bloques próximos en la agenda del usuario dentro de un rango de fechas.',
            inputSchema: z.object({
              dateFrom: z.string().optional().describe('Fecha inicio YYYY-MM-DD (por defecto hoy)'),
              dateTo: z.string().optional().describe('Fecha fin YYYY-MM-DD (por defecto 7 días desde hoy)'),
            }),
            execute: async ({ dateFrom, dateTo }) => {
              executedTools.push('list_agenda_events');
              const fromDate = dateFrom ? new Date(`${dateFrom}T00:00:00Z`) : new Date();
              const toDate = dateTo
                ? new Date(`${dateTo}T23:59:59Z`)
                : new Date(fromDate.getTime() + 7 * 24 * 60 * 60 * 1000);
              const res = await query(
                `SELECT a.id, a.title, a.start_at, a.end_at, a.status, a.triage_reason, c.name AS contact_name
                 FROM appointments a
                 LEFT JOIN contacts c ON c.id = a.contact_id
                 WHERE a.tenant_id = $1
                   AND a.status IN ('scheduled', 'confirmed')
                   AND a.start_at >= $2 AND a.start_at <= $3
                 ORDER BY a.start_at ASC LIMIT 25`,
                [tenantId, fromDate.toISOString(), toDate.toISOString()]
              );
              return {
                events: res.rows.map((a) => ({
                  ...a,
                  formattedStart: formatInTimezone(a.start_at, tenant.timezone),
                })),
              };
            },
          }),
        }
      : {
          list_patient_appointments: tool({
            description: 'Lista las citas próximas activas del paciente actual para reprogramar o cancelar.',
            inputSchema: z.object({}),
            execute: async () => {
              executedTools.push('list_patient_appointments');
              if (!contactId) return { appointments: [] };
              const res = await query(
                `SELECT id, title, start_at, status, triage_reason
                 FROM appointments
                 WHERE tenant_id = $1 AND contact_id = $2
                   AND status IN ('scheduled', 'confirmed') AND start_at >= NOW()
                 ORDER BY start_at ASC LIMIT 5`,
                [tenantId, contactId]
              );
              return {
                appointments: res.rows.map((a) => ({
                  ...a,
                  formattedStart: formatInTimezone(a.start_at, tenant.timezone),
                })),
              };
            },
          }),
        }),

    reschedule_appointment: tool({
      description: 'Reprograma una cita existente a una nueva fecha y hora ISO disponible.',
      inputSchema: z.object({
        appointmentId: z.string(),
        newStartAtIso: z.string(),
      }),
      execute: async ({ appointmentId, newStartAtIso }) => {
        executedTools.push(`reschedule_appointment(${appointmentId})`);
        if (simulate) return { simulated: true, appointmentId, newStartAtIso };
        const updated = await updateAppointmentState({
          tenantId,
          appointmentId,
          newStartAtIso,
        });
        return { rescheduled: true, formattedStart: updated.formattedStart };
      },
    }),

    cancel_appointment: tool({
      description: 'Cancela una cita existente del paciente y la elimina de Google Calendar.',
      inputSchema: z.object({
        appointmentId: z.string(),
        reason: z.string().optional(),
      }),
      execute: async ({ appointmentId, reason }) => {
        executedTools.push(`cancel_appointment(${appointmentId})`);
        if (simulate) return { simulated: true, appointmentId };
        await updateAppointmentState({
          tenantId,
          appointmentId,
          status: 'cancelled',
          cancellationReason: reason || 'Cancelada por el paciente vía WhatsApp',
        });
        return { cancelled: true };
      },
    }),

    handoff_to_human: tool({
      description: 'Pausa el agente IA y deriva la conversación a un asesor humano o a la doctora.',
      inputSchema: z.object({
        reason: z.string(),
      }),
      execute: async ({ reason }) => {
        executedTools.push('handoff_to_human');
        if (!simulate && conversationId) {
          await query(
            `UPDATE conversations SET ai_enabled = false, status = 'paused_ai', updated_at = NOW()
             WHERE id = $1 AND tenant_id = $2`,
            [conversationId, tenantId]
          );
        }
        return { handedOff: true, reason };
      },
    }),
  };

  let activeProvider = provider;
  let activeModelName = modelName;
  let result;
  try {
    result = await generateText({
      model,
      system: systemPrompt,
      messages: priorMessages,
      temperature: Number(config.temperature ?? 0.3),
      tools,
      stopWhen: stepCountIs(5),
    });
  } catch (llmErr) {
    const fb = config.use_platform_key ? resolveFallbackLLM(provider) : null;
    if (!fb) throw llmErr;
    console.warn(`[AGENT] Fallback a ${fb.provider} por error en ${provider}:`, llmErr.message);
    activeProvider = fb.provider;
    activeModelName = fb.modelName;
    result = await generateText({
      model: fb.model,
      system: systemPrompt,
      messages: priorMessages,
      temperature: Number(config.temperature ?? 0.3),
      tools,
      stopWhen: stepCountIs(5),
    });
  }

  return {
    reply: result.text || '¿En qué horario te gustaría agendar tu consulta?',
    provider,
    modelName,
    toolCalls: executedTools,
    handoff: executedTools.includes('handoff_to_human'),
  };
}

