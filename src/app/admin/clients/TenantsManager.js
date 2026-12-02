'use client';

import { useState } from 'react';
import {
  Plus,
  Trash2,
  Sliders,
  CheckCircle2,
  XCircle,
  Sparkles,
  Calendar,
  X,
  Wrench,
  Save,
  Bot,
  Activity,
} from 'lucide-react';
import SpotlightCard from '@/components/ui/SpotlightCard';
import SquishSwitch from '@/components/ui/SquishSwitch';
import MunirixTopToast from '@/components/ui/MunirixTopToast';
import { MODULE_CATALOG, INDUSTRY_PRESETS, normalizeModules } from '@/lib/modules';

const TIMEZONES = [
  'America/Caracas',
  'America/Bogota',
  'America/Mexico_City',
  'America/Lima',
  'America/Santiago',
  'America/Argentina/Buenos_Aires',
  'America/New_York',
  'Europe/Madrid',
];

export default function TenantsManager({ initialTenants }) {
  const [tenants, setTenants] = useState(initialTenants || []);
  const [toast, setToast] = useState(null);
  const [confirmDialog, setConfirmDialog] = useState(null);
  const [editingTenant, setEditingTenant] = useState(null);
  const [inspectTenant, setInspectTenant] = useState(null);
  const [inspectTab, setInspectTab] = useState('general');
  const [inspectLoading, setInspectLoading] = useState(false);
  const [inspectSaving, setInspectSaving] = useState(false);
  const [inspectData, setInspectData] = useState(null);
  const [inspectForm, setInspectForm] = useState(null);
  const [analysisQuestion, setAnalysisQuestion] = useState('');
  const [analyzing, setAnalyzing] = useState(false);
  const [analysisResult, setAnalysisResult] = useState(null);
  const [showCreate, setShowCreate] = useState(false);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState('');

  const [form, setForm] = useState({
    name: '',
    slug: '',
    industry: 'dermatology',
    timezone: 'America/Caracas',
    ai_provider: 'gemini',
    ai_model: 'gemini-2.5-flash',
    enabled_modules: INDUSTRY_PRESETS.dermatology.defaultModules,
    adminName: '',
    adminEmail: '',
    adminPassword: '',
  });

  const refreshTenants = async () => {
    const res = await fetch('/api/admin/tenants', { cache: 'no-store' });
    if (res.ok) {
      const data = await res.json();
      setTenants(data.tenants || []);
    }
  };

  const openInspector = async (tenant) => {
    if (inspectTenant?.id === tenant.id) {
      setInspectTenant(null);
      return;
    }
    setEditingTenant(null);
    setInspectTenant(tenant);
    setInspectTab('general');
    setInspectLoading(true);
    setAnalysisResult(null);
    try {
      const res = await fetch(`/api/admin/tenants/${tenant.id}`, { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok) {
        setToast({ type: 'error', title: 'Error', message: data.error || 'No se pudo cargar la configuración.' });
        setInspectTenant(null);
        return;
      }
      setInspectData(data);
      setInspectForm({
        name: data.tenant.name || '',
        account_type: data.tenant.account_type || (data.tenant.industry === 'personal' ? 'personal' : 'business'),
        industry: data.tenant.industry || 'general',
        timezone: data.tenant.timezone || 'America/Caracas',
        owner_phone: data.tenant.branding?.owner_phone || '',
        onboarding_completed: Boolean(data.tenant.onboarding_completed),
        bot_enabled: data.whatsappConfig?.bot_enabled ?? true,
        evolution_instance: data.whatsappConfig?.evolution_instance || data.tenant.slug || '',
        ai_enabled: data.aiConfig?.enabled ?? true,
        ai_provider: data.aiConfig?.provider || 'gemini',
        ai_model: data.aiConfig?.model || 'gemini-3.8-flash',
        temperature: Number(data.aiConfig?.temperature ?? 0.3),
        triage_enabled: data.aiConfig?.triage_enabled ?? true,
        triage_prompt: data.aiConfig?.triage_prompt || '',
        system_prompt: data.aiConfig?.system_prompt || '',
        knowledge_base: data.aiConfig?.knowledge_base || '',
        handoff_keywords: Array.isArray(data.aiConfig?.handoff_keywords)
          ? data.aiConfig.handoff_keywords.join(', ')
          : '',
      });
    } catch {
      setToast({ type: 'error', title: 'Error de red', message: 'No se pudo consultar el tenant.' });
      setInspectTenant(null);
    } finally {
      setInspectLoading(false);
    }
  };

  const saveInspector = async () => {
    if (!inspectTenant || !inspectForm) return;
    setInspectSaving(true);
    try {
      const res = await fetch(`/api/admin/tenants/${inspectTenant.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: inspectForm.name,
          account_type: inspectForm.account_type,
          industry: inspectForm.industry,
          timezone: inspectForm.timezone,
          onboarding_completed: inspectForm.onboarding_completed,
          branding: {
            owner_phone: String(inspectForm.owner_phone || '').replace(/[^\d]/g, ''),
          },
          aiConfig: {
            enabled: inspectForm.ai_enabled,
            provider: inspectForm.ai_provider,
            model: inspectForm.ai_model,
            temperature: Number(inspectForm.temperature ?? 0.3),
            triage_enabled: inspectForm.triage_enabled,
            triage_prompt: inspectForm.triage_prompt,
            system_prompt: inspectForm.system_prompt,
            knowledge_base: inspectForm.knowledge_base,
            handoff_keywords: inspectForm.handoff_keywords,
          },
          whatsappConfig: {
            bot_enabled: inspectForm.bot_enabled,
            evolution_instance: inspectForm.evolution_instance,
          },
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setToast({ type: 'error', title: 'Error al guardar', message: data.error || 'No se pudo guardar.' });
        return;
      }
      await refreshTenants();
      setToast({ type: 'success', title: 'Soporte guardado', message: `Configuración de ${inspectForm.name} actualizada.` });
    } catch {
      setToast({ type: 'error', title: 'Error de red', message: 'No se pudo conectar al servidor.' });
    } finally {
      setInspectSaving(false);
    }
  };

  const runAiAnalysis = async () => {
    if (!inspectTenant) return;
    setAnalyzing(true);
    try {
      const res = await fetch(`/api/admin/tenants/${inspectTenant.id}/analyze`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: analysisQuestion }),
      });
      const data = await res.json();
      if (!res.ok) {
        setToast({ type: 'error', title: 'Error en análisis IA', message: data.error || 'No se pudo analizar.' });
        return;
      }
      setAnalysisResult(data);
    } catch {
      setToast({ type: 'error', title: 'Error de red', message: 'No se pudo ejecutar el análisis.' });
    } finally {
      setAnalyzing(false);
    }
  };

  const handleIndustryChange = (industry) => {
    const preset = INDUSTRY_PRESETS[industry] || INDUSTRY_PRESETS.general;
    setForm((prev) => ({
      ...prev,
      industry,
      enabled_modules: preset.defaultModules,
    }));
  };

  const toggleFormModule = (key) => {
    setForm((prev) => {
      const exists = prev.enabled_modules.includes(key);
      return {
        ...prev,
        enabled_modules: exists
          ? prev.enabled_modules.filter((m) => m !== key)
          : [...prev.enabled_modules, key],
      };
    });
  };

  const handleCreate = async (e) => {
    e.preventDefault();
    setSaving(true);
    setFeedback('');
    try {
      const res = await fetch('/api/admin/tenants', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback(data.error || 'Error creando organización');
      } else {
        setShowCreate(false);
        setForm({
          name: '',
          slug: '',
          industry: 'dermatology',
          timezone: 'America/Caracas',
          ai_provider: 'gemini',
          ai_model: 'gemini-2.5-flash',
          enabled_modules: INDUSTRY_PRESETS.dermatology.defaultModules,
          adminName: '',
          adminEmail: '',
          adminPassword: '',
        });
        await refreshTenants();
        setFeedback('Organización creada con sus módulos y configuración base.');
      }
    } finally {
      setSaving(false);
    }
  };

  const handleToggleModuleForTenant = async (tenant, moduleKey, checked) => {
    const current = normalizeModules(tenant.enabled_modules);
    const next = checked
      ? Array.from(new Set([...current, moduleKey]))
      : current.filter((m) => m !== moduleKey);

    setTenants((prev) =>
      prev.map((t) => (t.id === tenant.id ? { ...t, enabled_modules: next } : t))
    );
    if (editingTenant?.id === tenant.id) {
      setEditingTenant((prev) => ({ ...prev, enabled_modules: next }));
    }

    await fetch(`/api/admin/tenants/${tenant.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled_modules: next }),
    });
  };

  const handleToggleStatus = async (tenant) => {
    const nextStatus = tenant.status === 'active' ? 'suspended' : 'active';
    const res = await fetch(`/api/admin/tenants/${tenant.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: nextStatus }),
    });
    if (res.ok) {
      await refreshTenants();
    }
  };

  const handleDelete = (tenant) => {
    setConfirmDialog({
      tone: 'danger',
      title: `Eliminar "${tenant.name}"`,
      message: 'Se eliminarán permanentemente todos sus datos aislados en PostgreSQL y su instancia en Evolution API.',
      confirmLabel: 'Sí, eliminar todo',
      onConfirm: async () => {
        setConfirmDialog(null);
        const res = await fetch(`/api/admin/tenants/${tenant.id}`, { method: 'DELETE' });
        if (res.ok) {
          if (editingTenant?.id === tenant.id) setEditingTenant(null);
          await refreshTenants();
          setToast({ type: 'success', message: `Espacio "${tenant.name}" e instancia eliminados correctamente.` });
        } else {
          setToast({ type: 'error', message: 'No se pudo eliminar el cliente.' });
        }
      },
    });
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
      <MunirixTopToast
        toast={toast}
        onCloseToast={() => setToast(null)}
        confirmDialog={confirmDialog}
        onCancelConfirm={() => setConfirmDialog(null)}
      />
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'flex-end',
          gap: '1rem',
          flexWrap: 'wrap',
        }}
      >
        <div>
          <h1 style={{ fontSize: '1.85rem', fontWeight: 700, marginBottom: '0.35rem' }}>
            Clientes & Feature Flags
          </h1>
          <p style={{ color: 'var(--text-secondary)', fontSize: '0.92rem' }}>
            Administra organizaciones, verticales activas y módulos por cliente en tiempo real.
          </p>
        </div>

        <button
          type="button"
          className="hc-btn hc-btn-primary"
          onClick={() => setShowCreate((v) => !v)}
        >
          <Plus size={17} />
          <span>Nuevo Tenant</span>
        </button>
      </div>

      {feedback && (
        <div
          style={{
            padding: '0.8rem 1rem',
            borderRadius: '12px',
            background: 'rgba(99, 102, 241, 0.14)',
            border: '1px solid rgba(99, 102, 241, 0.35)',
            color: '#c7d2fe',
            fontSize: '0.875rem',
          }}
        >
          {feedback}
        </div>
      )}

      {showCreate && (
        <SpotlightCard
          spotlightColor="#6366F1"
          intensity={0.14}
          borderGlow={0.55}
          style={{ padding: '1.65rem', borderRadius: '16px', backgroundColor: '#111520' }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.25rem' }}>
            <h2 style={{ fontSize: '1.2rem', fontWeight: 600 }}>Crear Organización (Tenant)</h2>
            <button type="button" className="hc-btn" onClick={() => setShowCreate(false)}>
              <X size={16} />
            </button>
          </div>

          <form onSubmit={handleCreate} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '1rem' }}>
            <div>
              <label style={{ display: 'block', fontSize: '0.8rem', color: 'var(--text-secondary)', marginBottom: '0.35rem' }}>
                Nombre del Consultorio / Empresa *
              </label>
              <input
                className="hc-input"
                required
                placeholder="Ej. Dra. Sofía Méndez Dermatología"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '0.8rem', color: 'var(--text-secondary)', marginBottom: '0.35rem' }}>
                Slug (opcional, se genera automático)
              </label>
              <input
                className="hc-input"
                placeholder="dra-sofia-derma"
                value={form.slug}
                onChange={(e) => setForm({ ...form, slug: e.target.value })}
              />
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '0.8rem', color: 'var(--text-secondary)', marginBottom: '0.35rem' }}>
                Vertical / Industria
              </label>
              <select
                className="hc-select"
                value={form.industry}
                onChange={(e) => handleIndustryChange(e.target.value)}
              >
                {Object.entries(INDUSTRY_PRESETS).map(([key, preset]) => (
                  <option key={key} value={key}>
                    {preset.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '0.8rem', color: 'var(--text-secondary)', marginBottom: '0.35rem' }}>
                Zona Horaria
              </label>
              <select
                className="hc-select"
                value={form.timezone}
                onChange={(e) => setForm({ ...form, timezone: e.target.value })}
              >
                {TIMEZONES.map((tz) => (
                  <option key={tz} value={tz}>
                    {tz}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '0.8rem', color: 'var(--text-secondary)', marginBottom: '0.35rem' }}>
                Proveedor LLM Inicial
              </label>
              <select
                className="hc-select"
                value={form.ai_provider}
                onChange={(e) => {
                  const provider = e.target.value;
                  const modelMap = {
                    gemini: 'gemini-2.5-flash',
                    deepseek: 'deepseek-chat',
                    openai: 'gpt-4o-mini',
                    anthropic: 'claude-3-5-haiku-latest',
                  };
                  setForm({ ...form, ai_provider: provider, ai_model: modelMap[provider] });
                }}
              >
                <option value="gemini">Google Gemini</option>
                <option value="deepseek">DeepSeek</option>
                <option value="openai">OpenAI</option>
                <option value="anthropic">Anthropic Claude</option>
              </select>
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '0.8rem', color: 'var(--text-secondary)', marginBottom: '0.35rem' }}>
                Correo Admin del Tenant (opcional)
              </label>
              <input
                className="hc-input"
                type="email"
                placeholder="doctora@clinica.com"
                value={form.adminEmail}
                onChange={(e) => setForm({ ...form, adminEmail: e.target.value })}
              />
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '0.8rem', color: 'var(--text-secondary)', marginBottom: '0.35rem' }}>
                Nombre Admin del Tenant
              </label>
              <input
                className="hc-input"
                placeholder="Dra. Sofía Méndez"
                value={form.adminName}
                onChange={(e) => setForm({ ...form, adminName: e.target.value })}
              />
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '0.8rem', color: 'var(--text-secondary)', marginBottom: '0.35rem' }}>
                Contraseña Inicial
              </label>
              <input
                className="hc-input"
                type="password"
                placeholder="Mínimo 8 caracteres"
                value={form.adminPassword}
                onChange={(e) => setForm({ ...form, adminPassword: e.target.value })}
              />
            </div>

            <div style={{ gridColumn: '1 / -1' }}>
              <label style={{ display: 'block', fontSize: '0.8rem', color: 'var(--text-secondary)', marginBottom: '0.6rem' }}>
                Módulos Activables (`enabled_modules`)
              </label>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.55rem' }}>
                {MODULE_CATALOG.map((mod) => {
                  const active = form.enabled_modules.includes(mod.key);
                  return (
                    <button
                      key={mod.key}
                      type="button"
                      onClick={() => toggleFormModule(mod.key)}
                      className={`hc-pill ${active ? 'hc-pill-indigo' : ''}`}
                      style={{ cursor: 'pointer', padding: '0.4rem 0.85rem' }}
                    >
                      <span>{mod.label}</span>
                      {mod.phase > 1 && <span style={{ opacity: 0.65 }}>F{mod.phase}</span>}
                    </button>
                  );
                })}
              </div>
            </div>

            <div style={{ gridColumn: '1 / -1', display: 'flex', justifyContent: 'flex-end', gap: '0.75rem' }}>
              <button type="button" className="hc-btn" onClick={() => setShowCreate(false)}>
                Cancelar
              </button>
              <button type="submit" className="hc-btn hc-btn-primary" disabled={saving}>
                {saving ? 'Creando...' : 'Crear Tenant y Sembrar Servicios'}
              </button>
            </div>
          </form>
        </SpotlightCard>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(340px, 1fr))', gap: '1.15rem' }}>
        {tenants.map((tenant) => {
          const modules = normalizeModules(tenant.enabled_modules);
          const preset = INDUSTRY_PRESETS[tenant.industry] || INDUSTRY_PRESETS.general;
          return (
            <SpotlightCard
              key={tenant.id}
              spotlightColor={tenant.status === 'active' ? '#6366F1' : '#FB7185'}
              intensity={0.14}
              borderGlow={0.5}
              style={{ padding: '1.4rem', borderRadius: '16px', backgroundColor: '#111520' }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '0.75rem', marginBottom: '0.85rem' }}>
                <div>
                  <h3 style={{ fontSize: '1.1rem', fontWeight: 700 }}>{tenant.name}</h3>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginTop: '0.3rem', flexWrap: 'wrap' }}>
                    <span className="hc-pill">{tenant.slug}</span>
                    <span className="hc-pill hc-pill-cyan">{preset.label}</span>
                  </div>
                </div>
                <span className={`hc-pill ${tenant.status === 'active' ? 'hc-pill-emerald' : 'hc-pill-coral'}`}>
                  {tenant.status === 'active' ? <CheckCircle2 size={13} /> : <XCircle size={13} />}
                  {tenant.status === 'active' ? 'Activo' : 'Suspendido'}
                </span>
              </div>

              <div
                className="tabular"
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(3, 1fr)',
                  gap: '0.6rem',
                  padding: '0.75rem',
                  borderRadius: '10px',
                  background: 'rgba(7,8,10,0.65)',
                  border: '1px solid var(--border-hairline)',
                  marginBottom: '0.9rem',
                  fontSize: '0.8rem',
                }}
              >
                <div>
                  <div style={{ color: 'var(--text-muted)' }}>Usuarios</div>
                  <strong style={{ fontSize: '1rem' }}>{tenant.users_count ?? 0}</strong>
                </div>
                <div>
                  <div style={{ color: 'var(--text-muted)' }}>Contactos</div>
                  <strong style={{ fontSize: '1rem' }}>{tenant.contacts_count ?? 0}</strong>
                </div>
                <div>
                  <div style={{ color: 'var(--text-muted)' }}>Citas</div>
                  <strong style={{ fontSize: '1rem' }}>{tenant.appointments_count ?? 0}</strong>
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', fontSize: '0.78rem', color: 'var(--text-secondary)', marginBottom: '0.9rem', flexWrap: 'wrap' }}>
                <span className="hc-pill hc-pill-indigo">
                  <Sparkles size={12} /> {tenant.ai_provider || 'gemini'} / {tenant.ai_model || 'gemini-2.5-flash'}
                </span>
                <span className={`hc-pill ${tenant.google_status === 'connected' ? 'hc-pill-emerald' : ''}`}>
                  <Calendar size={12} /> {tenant.google_status === 'connected' ? 'Google Sync' : 'Sin Google'}
                </span>
              </div>

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem', marginBottom: '1rem' }}>
                {modules.map((m) => (
                  <span key={m} className="hc-pill" style={{ fontSize: '0.72rem' }}>
                    {MODULE_CATALOG.find((c) => c.key === m)?.shortLabel || m}
                  </span>
                ))}
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', borderTop: '1px solid var(--border-hairline)', paddingTop: '0.85rem', flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', gap: '0.4rem' }}>
                  <button
                    type="button"
                    className="hc-btn"
                    style={{ padding: '0.45rem 0.75rem', fontSize: '0.8rem' }}
                    onClick={() => openInspector(tenant)}
                  >
                    <Wrench size={14} />
                    <span>Soporte / IA</span>
                  </button>
                  <button
                    type="button"
                    className="hc-btn"
                    style={{ padding: '0.45rem 0.75rem', fontSize: '0.8rem' }}
                    onClick={() => {
                      setInspectTenant(null);
                      setEditingTenant(editingTenant?.id === tenant.id ? null : tenant);
                    }}
                  >
                    <Sliders size={14} />
                    <span>Módulos</span>
                  </button>
                </div>
                <div style={{ display: 'flex', gap: '0.45rem' }}>
                  <button
                    type="button"
                    className="hc-btn"
                    style={{ padding: '0.45rem 0.75rem', fontSize: '0.8rem' }}
                    onClick={() => handleToggleStatus(tenant)}
                  >
                    {tenant.status === 'active' ? 'Suspender' : 'Reactivar'}
                  </button>
                  <button
                    type="button"
                    className="hc-btn hc-btn-danger"
                    style={{ padding: '0.45rem 0.65rem' }}
                    onClick={() => handleDelete(tenant)}
                    title="Eliminar Tenant"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>
            </SpotlightCard>
          );
        })}
      </div>

      {editingTenant && (
        <SpotlightCard
          spotlightColor="#22D3EE"
          intensity={0.14}
          borderGlow={0.6}
          style={{ padding: '1.65rem', borderRadius: '16px', backgroundColor: '#111520' }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.2rem' }}>
            <div>
              <h2 style={{ fontSize: '1.2rem', fontWeight: 700 }}>
                Feature Flags — {editingTenant.name}
              </h2>
              <p style={{ color: 'var(--text-secondary)', fontSize: '0.85rem' }}>
                Los cambios se guardan inmediatamente y actualizan el menú y permisos API del tenant.
              </p>
            </div>
            <button type="button" className="hc-btn" onClick={() => setEditingTenant(null)}>
              <X size={16} />
            </button>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(290px, 1fr))', gap: '0.9rem' }}>
            {MODULE_CATALOG.map((mod) => {
              const checked = normalizeModules(editingTenant.enabled_modules).includes(mod.key);
              return (
                <div
                  key={mod.key}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: '1rem',
                    padding: '0.95rem 1rem',
                    borderRadius: '12px',
                    background: 'rgba(7,8,10,0.7)',
                    border: '1px solid var(--border-hairline)',
                  }}
                >
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                      <strong style={{ fontSize: '0.9rem' }}>{mod.label}</strong>
                      {mod.comingSoon && <span className="hc-pill hc-pill-amber">Fase {mod.phase}</span>}
                    </div>
                    <p style={{ color: 'var(--text-secondary)', fontSize: '0.78rem', marginTop: '0.25rem', lineHeight: 1.4 }}>
                      {mod.description}
                    </p>
                  </div>
                  <SquishSwitch
                    checked={checked}
                    onChange={(next) => handleToggleModuleForTenant(editingTenant, mod.key, next)}
                    width={52}
                    height={28}
                    radius={14}
                    trackColor="#232836"
                    trackOnColor={mod.accent}
                    thumbColor="#94a3b8"
                    thumbOnColor="#07080a"
                    ariaLabel={`Activar ${mod.label}`}
                  />
                </div>
              );
            })}
          </div>
        </SpotlightCard>
      )}

      {inspectTenant && (
        <SpotlightCard
          spotlightColor="#8B5CF6"
          intensity={0.14}
          borderGlow={0.6}
          style={{ padding: '1.65rem', borderRadius: '16px', backgroundColor: '#111520' }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '1rem', marginBottom: '1.1rem', flexWrap: 'wrap' }}>
            <div>
              <h2 style={{ fontSize: '1.2rem', fontWeight: 700 }}>
                Soporte, Prompt & Análisis IA — {inspectTenant.name}
              </h2>
              <p style={{ color: 'var(--text-secondary)', fontSize: '0.85rem' }}>
                Inspecciona y corrige la configuración, edita el prompt del agente o ejecuta un diagnóstico con IA.
              </p>
            </div>
            <div style={{ display: 'flex', gap: '0.5rem' }}>
              {inspectForm && (
                <button
                  type="button"
                  className="hc-btn hc-btn-primary"
                  disabled={inspectSaving}
                  onClick={saveInspector}
                >
                  <Save size={15} />
                  <span>{inspectSaving ? 'Guardando...' : 'Guardar Cambios'}</span>
                </button>
              )}
              <button type="button" className="hc-btn" onClick={() => setInspectTenant(null)}>
                <X size={16} />
              </button>
            </div>
          </div>

          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '1.2rem' }}>
            {[
              { id: 'general', label: 'Cuenta & WhatsApp' },
              { id: 'prompt', label: 'Prompt & IA' },
              { id: 'analysis', label: 'Análisis con IA' },
              { id: 'logs', label: 'Logs & Mensajes' },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                className={`hc-btn ${inspectTab === t.id ? 'hc-btn-primary' : ''}`}
                style={{ padding: '0.45rem 0.9rem', fontSize: '0.82rem' }}
                onClick={() => setInspectTab(t.id)}
              >
                {t.label}
              </button>
            ))}
          </div>

          {inspectLoading || !inspectForm ? (
            <p style={{ color: 'var(--text-secondary)', fontSize: '0.9rem' }}>Cargando configuración del tenant...</p>
          ) : (
            <>
              {inspectTab === 'general' && (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))', gap: '1rem' }}>
                  <div>
                    <label style={{ display: 'block', fontSize: '0.78rem', color: 'var(--text-secondary)', marginBottom: '0.3rem' }}>
                      Nombre del Espacio
                    </label>
                    <input
                      className="hc-input"
                      value={inspectForm.name}
                      onChange={(e) => setInspectForm({ ...inspectForm, name: e.target.value })}
                    />
                  </div>
                  <div>
                    <label style={{ display: 'block', fontSize: '0.78rem', color: 'var(--text-secondary)', marginBottom: '0.3rem' }}>
                      Tipo de Cuenta
                    </label>
                    <select
                      className="hc-select"
                      value={inspectForm.account_type}
                      onChange={(e) => setInspectForm({ ...inspectForm, account_type: e.target.value })}
                    >
                      <option value="business">Negocio / Empresa</option>
                      <option value="personal">Agente Personal</option>
                    </select>
                  </div>
                  <div>
                    <label style={{ display: 'block', fontSize: '0.78rem', color: 'var(--text-secondary)', marginBottom: '0.3rem' }}>
                      Vertical / Industria
                    </label>
                    <select
                      className="hc-select"
                      value={inspectForm.industry}
                      onChange={(e) => setInspectForm({ ...inspectForm, industry: e.target.value })}
                    >
                      {Object.entries(INDUSTRY_PRESETS).map(([key, preset]) => (
                        <option key={key} value={key}>{preset.label}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label style={{ display: 'block', fontSize: '0.78rem', color: 'var(--text-secondary)', marginBottom: '0.3rem' }}>
                      Zona Horaria
                    </label>
                    <select
                      className="hc-select"
                      value={inspectForm.timezone}
                      onChange={(e) => setInspectForm({ ...inspectForm, timezone: e.target.value })}
                    >
                      {TIMEZONES.map((tz) => (
                        <option key={tz} value={tz}>{tz}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label style={{ display: 'block', fontSize: '0.78rem', color: 'var(--text-secondary)', marginBottom: '0.3rem' }}>
                      Teléfono Personal del Dueño (owner_phone)
                    </label>
                    <input
                      className="hc-input"
                      placeholder="Ej: 584121234567"
                      value={inspectForm.owner_phone}
                      onChange={(e) => setInspectForm({ ...inspectForm, owner_phone: e.target.value })}
                    />
                  </div>
                  <div>
                    <label style={{ display: 'block', fontSize: '0.78rem', color: 'var(--text-secondary)', marginBottom: '0.3rem' }}>
                      Instancia Evolution API
                    </label>
                    <input
                      className="hc-input"
                      value={inspectForm.evolution_instance}
                      onChange={(e) => setInspectForm({ ...inspectForm, evolution_instance: e.target.value })}
                    />
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', paddingTop: '1.2rem' }}>
                    <input
                      id="insp-bot-enabled"
                      type="checkbox"
                      checked={inspectForm.bot_enabled}
                      onChange={(e) => setInspectForm({ ...inspectForm, bot_enabled: e.target.checked })}
                    />
                    <label htmlFor="insp-bot-enabled" style={{ fontSize: '0.85rem' }}>
                      Bot de WhatsApp Activo
                    </label>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', paddingTop: '1.2rem' }}>
                    <input
                      id="insp-onb-done"
                      type="checkbox"
                      checked={inspectForm.onboarding_completed}
                      onChange={(e) => setInspectForm({ ...inspectForm, onboarding_completed: e.target.checked })}
                    />
                    <label htmlFor="insp-onb-done" style={{ fontSize: '0.85rem' }}>
                      Onboarding Completado
                    </label>
                  </div>
                </div>
              )}

              {inspectTab === 'prompt' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '0.9rem' }}>
                    <div>
                      <label style={{ display: 'block', fontSize: '0.78rem', color: 'var(--text-secondary)', marginBottom: '0.3rem' }}>
                        Proveedor IA
                      </label>
                      <select
                        className="hc-select"
                        value={inspectForm.ai_provider}
                        onChange={(e) => setInspectForm({ ...inspectForm, ai_provider: e.target.value })}
                      >
                        <option value="gemini">Google Gemini</option>
                        <option value="deepseek">DeepSeek</option>
                        <option value="openai">OpenAI</option>
                        <option value="anthropic">Anthropic</option>
                      </select>
                    </div>
                    <div>
                      <label style={{ display: 'block', fontSize: '0.78rem', color: 'var(--text-secondary)', marginBottom: '0.3rem' }}>
                        Modelo
                      </label>
                      <input
                        className="hc-input"
                        value={inspectForm.ai_model}
                        onChange={(e) => setInspectForm({ ...inspectForm, ai_model: e.target.value })}
                      />
                    </div>
                    <div>
                      <label style={{ display: 'block', fontSize: '0.78rem', color: 'var(--text-secondary)', marginBottom: '0.3rem' }}>
                        Temperatura ({inspectForm.temperature})
                      </label>
                      <input
                        className="hc-input"
                        type="number"
                        step="0.1"
                        min="0"
                        max="1"
                        value={inspectForm.temperature}
                        onChange={(e) => setInspectForm({ ...inspectForm, temperature: e.target.value })}
                      />
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', paddingTop: '1.2rem' }}>
                      <input
                        id="insp-ai-enabled"
                        type="checkbox"
                        checked={inspectForm.ai_enabled}
                        onChange={(e) => setInspectForm({ ...inspectForm, ai_enabled: e.target.checked })}
                      />
                      <label htmlFor="insp-ai-enabled" style={{ fontSize: '0.85rem' }}>
                        Agente IA Habilitado
                      </label>
                    </div>
                  </div>

                  <div>
                    <label style={{ display: 'block', fontSize: '0.78rem', color: 'var(--text-secondary)', marginBottom: '0.35rem' }}>
                      System Prompt (Instrucciones del Agente)
                    </label>
                    <textarea
                      className="hc-textarea"
                      rows={6}
                      value={inspectForm.system_prompt}
                      onChange={(e) => setInspectForm({ ...inspectForm, system_prompt: e.target.value })}
                    />
                  </div>

                  <div>
                    <label style={{ display: 'block', fontSize: '0.78rem', color: 'var(--text-secondary)', marginBottom: '0.35rem' }}>
                      Base de Conocimiento (Precios, ubicación, reglas)
                    </label>
                    <textarea
                      className="hc-textarea"
                      rows={4}
                      value={inspectForm.knowledge_base}
                      onChange={(e) => setInspectForm({ ...inspectForm, knowledge_base: e.target.value })}
                    />
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
                    <div>
                      <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.8rem', marginBottom: '0.35rem' }}>
                        <input
                          type="checkbox"
                          checked={inspectForm.triage_enabled}
                          onChange={(e) => setInspectForm({ ...inspectForm, triage_enabled: e.target.checked })}
                        />
                        <span>Regla de Triaje Activa</span>
                      </label>
                      <input
                        className="hc-input"
                        placeholder="Prompt de triaje personalizado..."
                        value={inspectForm.triage_prompt}
                        onChange={(e) => setInspectForm({ ...inspectForm, triage_prompt: e.target.value })}
                      />
                    </div>
                    <div>
                      <label style={{ display: 'block', fontSize: '0.78rem', color: 'var(--text-secondary)', marginBottom: '0.35rem' }}>
                        Palabras clave de escalamiento (separadas por coma)
                      </label>
                      <input
                        className="hc-input"
                        value={inspectForm.handoff_keywords}
                        onChange={(e) => setInspectForm({ ...inspectForm, handoff_keywords: e.target.value })}
                      />
                    </div>
                  </div>
                </div>
              )}

              {inspectTab === 'analysis' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                  <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
                    <input
                      className="hc-input"
                      style={{ flex: 1, minWidth: '260px' }}
                      placeholder="Describe un síntoma o pregunta de soporte (opcional), ej: ¿Por qué responde como negocio si es personal?"
                      value={analysisQuestion}
                      onChange={(e) => setAnalysisQuestion(e.target.value)}
                    />
                    <button
                      type="button"
                      className="hc-btn hc-btn-primary"
                      disabled={analyzing}
                      onClick={runAiAnalysis}
                    >
                      <Bot size={16} />
                      <span>{analyzing ? 'Analizando con IA...' : 'Analizar con IA'}</span>
                    </button>
                  </div>

                  {analysisResult?.analysis && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem', padding: '1rem', borderRadius: '12px', background: 'rgba(7,8,10,0.7)', border: '1px solid var(--border-hairline)' }}>
                      <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
                        Modelo utilizado: {analysisResult.provider} / {analysisResult.modelName}
                      </div>
                      <div>
                        <strong style={{ fontSize: '0.9rem' }}>Diagnóstico</strong>
                        <p style={{ fontSize: '0.86rem', color: 'var(--text-secondary)', marginTop: '0.3rem', lineHeight: 1.5 }}>
                          {analysisResult.analysis.summary}
                        </p>
                      </div>
                      {Array.isArray(analysisResult.analysis.issues) && analysisResult.analysis.issues.length > 0 && (
                        <div>
                          <strong style={{ fontSize: '0.9rem', color: '#f59e0b' }}>Problemas detectados</strong>
                          <ul style={{ marginTop: '0.35rem', paddingLeft: '1.2rem', fontSize: '0.84rem', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                            {analysisResult.analysis.issues.map((item, idx) => (
                              <li key={idx}>{item}</li>
                            ))}
                          </ul>
                        </div>
                      )}
                      {Array.isArray(analysisResult.analysis.recommendations) && analysisResult.analysis.recommendations.length > 0 && (
                        <div>
                          <strong style={{ fontSize: '0.9rem', color: '#10b981' }}>Recomendaciones</strong>
                          <ul style={{ marginTop: '0.35rem', paddingLeft: '1.2rem', fontSize: '0.84rem', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                            {analysisResult.analysis.recommendations.map((item, idx) => (
                              <li key={idx}>{item}</li>
                            ))}
                          </ul>
                        </div>
                      )}
                      {analysisResult.analysis.suggestedPrompt && (
                        <div>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.35rem' }}>
                            <strong style={{ fontSize: '0.9rem', color: '#22d3ee' }}>Prompt Sugerido</strong>
                            <button
                              type="button"
                              className="hc-btn"
                              style={{ padding: '0.35rem 0.7rem', fontSize: '0.78rem' }}
                              onClick={() => {
                                setInspectForm((prev) => ({ ...prev, system_prompt: analysisResult.analysis.suggestedPrompt }));
                                setInspectTab('prompt');
                                setToast({ type: 'success', title: 'Prompt aplicado al editor', message: 'Revisa el prompt y presiona "Guardar Cambios".' });
                              }}
                            >
                              Aplicar al Editor de Prompt
                            </button>
                          </div>
                          <pre style={{ whiteSpace: 'pre-wrap', fontSize: '0.8rem', background: '#07080c', padding: '0.75rem', borderRadius: '8px', color: '#cbd5e1' }}>
                            {analysisResult.analysis.suggestedPrompt}
                          </pre>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {inspectTab === 'logs' && inspectData && (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: '1rem' }}>
                  <div>
                    <h3 style={{ fontSize: '0.9rem', fontWeight: 600, marginBottom: '0.5rem', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                      <Activity size={15} /> Últimos Webhooks ({inspectData.recentWebhookLogs?.length || 0})
                    </h3>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem', maxHeight: '280px', overflowY: 'auto' }}>
                      {(inspectData.recentWebhookLogs || []).map((log) => (
                        <div key={log.id} style={{ padding: '0.55rem', borderRadius: '8px', background: 'rgba(7,8,10,0.7)', fontSize: '0.76rem' }}>
                          <div style={{ color: '#22d3ee', fontWeight: 600 }}>
                            {log.channel} · {log.event_type}
                          </div>
                          <div style={{ color: 'var(--text-muted)', marginTop: '0.2rem', wordBreak: 'break-word' }}>
                            {log.payload_preview}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                  <div>
                    <h3 style={{ fontSize: '0.9rem', fontWeight: 600, marginBottom: '0.5rem' }}>
                      Últimos Mensajes ({inspectData.recentMessages?.length || 0})
                    </h3>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem', maxHeight: '280px', overflowY: 'auto' }}>
                      {(inspectData.recentMessages || []).map((msg) => (
                        <div key={msg.id} style={{ padding: '0.55rem', borderRadius: '8px', background: 'rgba(7,8,10,0.7)', fontSize: '0.78rem' }}>
                          <div style={{ color: msg.sender_type === 'contact' ? '#10b981' : '#8b5cf6', fontWeight: 600 }}>
                            {msg.sender_type === 'contact' ? `${msg.contact_name || msg.contact_phone || 'Contacto'}` : 'Agente IA'} ({msg.message_type})
                          </div>
                          <div style={{ color: 'var(--text-secondary)', marginTop: '0.2rem' }}>{msg.content}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </>
          )}
        </SpotlightCard>
      )}
    </div>
  );
}

