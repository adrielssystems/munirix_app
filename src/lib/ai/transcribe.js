import { query } from '../db.js';
import { decryptSecret } from '../crypto.js';

function cleanMimeType(mimeType) {
  const base = String(mimeType || 'audio/ogg').split(';')[0].trim().toLowerCase();
  if (!base) return 'audio/ogg';
  return base;
}

function extensionForMime(mime) {
  if (mime.includes('ogg') || mime.includes('opus')) return 'ogg';
  if (mime.includes('mp4') || mime.includes('m4a')) return 'm4a';
  if (mime.includes('mpeg') || mime.includes('mp3')) return 'mp3';
  if (mime.includes('wav')) return 'wav';
  if (mime.includes('webm')) return 'webm';
  return 'ogg';
}

async function resolveAudioKeys(tenantId) {
  let geminiKey = process.env.GEMINI_API_KEY || '';
  let openaiKey = process.env.OPENAI_API_KEY || '';

  if (tenantId) {
    try {
      const res = await query(
        `SELECT provider, use_platform_key, api_key_encrypted, provider_keys_encrypted
         FROM tenant_ai_configs
         WHERE tenant_id = $1 LIMIT 1`,
        [tenantId]
      );
      const cfg = res.rows[0];
      if (cfg && cfg.use_platform_key === false) {
        const vault = cfg.provider_keys_encrypted || {};
        if (vault.gemini) geminiKey = decryptSecret(vault.gemini) || geminiKey;
        if (vault.openai) openaiKey = decryptSecret(vault.openai) || openaiKey;
        if (cfg.provider === 'gemini' && cfg.api_key_encrypted) {
          geminiKey = decryptSecret(cfg.api_key_encrypted) || geminiKey;
        }
        if (cfg.provider === 'openai' && cfg.api_key_encrypted) {
          openaiKey = decryptSecret(cfg.api_key_encrypted) || openaiKey;
        }
      }
    } catch (err) {
      console.warn('[AUDIO TRANSCRIBE] Error leyendo tenant_ai_configs:', err.message);
    }
  }

  return { geminiKey, openaiKey };
}

async function transcribeWithGemini(apiKey, base64Data, mimeType) {
  const models = ['gemini-3.8-flash', 'gemini-2.5-flash'];
  for (const model of models) {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [
              {
                parts: [
                  {
                    inline_data: {
                      mime_type: mimeType,
                      data: base64Data,
                    },
                  },
                  {
                    text: 'Transcribe literalmente este mensaje de voz en su idioma original (principalmente español). Devuelve únicamente el texto transcrito, sin explicaciones, sin comillas ni prefijos. Si el audio está vacío, es solo ruido o es ininteligible, responde exactamente [AUDIO_ININTELIGIBLE].',
                  },
                ],
              },
            ],
            generationConfig: { temperature: 0 },
          }),
        }
      );

      if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        console.warn(`[AUDIO TRANSCRIBE] Gemini (${model}) HTTP ${res.status}:`, errBody.slice(0, 200));
        continue;
      }

      const data = await res.json();
      const text = data?.candidates?.[0]?.content?.parts
        ?.map((p) => p.text || '')
        .join('')
        .trim();

      if (text) return { text, provider: `gemini:${model}` };
    } catch (err) {
      console.warn(`[AUDIO TRANSCRIBE] Error con Gemini (${model}):`, err.message);
    }
  }
  return null;
}

async function transcribeWithOpenAI(apiKey, base64Data, mimeType) {
  try {
    const buffer = Buffer.from(base64Data, 'base64');
    const ext = extensionForMime(mimeType);
    const form = new FormData();
    form.append('file', new Blob([buffer], { type: mimeType }), `voice.${ext}`);
    form.append('model', 'whisper-1');
    form.append('language', 'es');

    const res = await fetch('https://api.openai.com/v1/audio/transcriptions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}` },
      body: form,
    });

    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      console.warn(`[AUDIO TRANSCRIBE] OpenAI Whisper HTTP ${res.status}:`, errBody.slice(0, 200));
      return null;
    }

    const data = await res.json();
    const text = String(data?.text || '').trim();
    if (text) return { text, provider: 'openai:whisper-1' };
  } catch (err) {
    console.warn('[AUDIO TRANSCRIBE] Error con OpenAI Whisper:', err.message);
  }
  return null;
}

/**
 * Transcribe un audio en base64 usando Gemini multimodal (primario) o OpenAI Whisper (fallback).
 */
export async function transcribeAudio({ tenantId, base64Data, mimeType = 'audio/ogg' }) {
  if (!base64Data) return null;
  const cleanMime = cleanMimeType(mimeType);
  const { geminiKey, openaiKey } = await resolveAudioKeys(tenantId);

  if (geminiKey) {
    const gemRes = await transcribeWithGemini(geminiKey, base64Data, cleanMime);
    if (gemRes) return gemRes;
  }

  if (openaiKey) {
    const oaiRes = await transcribeWithOpenAI(openaiKey, base64Data, cleanMime);
    if (oaiRes) return oaiRes;
  }

  return null;
}
