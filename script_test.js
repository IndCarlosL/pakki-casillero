// Abre un archivo guardado como base64 data-URL usando Blob (evita bloqueo de Chrome)
function openBase64File(dataUrl, fileName) {
    try {
        const [header, b64] = dataUrl.split(',');
        const mime = header.match(/:(.*?);/)[1];
        const bin = atob(b64);
        const arr = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
        const blob = new Blob([arr], { type: mime });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.target = '_blank';
        a.rel = 'noopener';
        if (fileName) a.download = fileName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(url), 10000);
    } catch(e) {
        alert('No se pudo abrir el archivo. Intenta de nuevo.');
    }
}

async function openPrealertFile(preId) {
    const pre = (state.prealerts || []).find(p => String(p.id) === String(preId));
    if (!pre) return;
    // Archivo nuevo en Storage → abrir URL directo
    if (pre.invoiceFileUrl) { window.open(pre.invoiceFileUrl, '_blank'); return; }
    // Archivo viejo en base64 → cargar solo ese registro bajo demanda
    if (useSupabase) {
        const { data } = await supabaseClient.from('prealerts')
            .select('invoiceFileData,invoiceFileName').eq('id', preId).single();
        if (data?.invoiceFileData) openBase64File(data.invoiceFileData, data.invoiceFileName || pre.invoiceFileName);
    } else if (pre.invoiceFileData) {
        openBase64File(pre.invoiceFileData, pre.invoiceFileName);
    }
}

async function uploadFileToStorage(file, folderPath) {
    const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
    const path = `${folderPath}/${Date.now()}_${safeName}`;
    const { error } = await supabaseClient.storage.from('facturas').upload(path, file, {
        contentType: file.type,
        upsert: false
    });
    if (error) throw error;
    const { data: urlData } = supabaseClient.storage.from('facturas').getPublicUrl(path);
    return urlData.publicUrl;
}
async function uploadInvoiceToStorage(file, lockerCode) {
    return uploadFileToStorage(file, `prealerts/${lockerCode}`);
}

// Sanitiza strings para inserción segura en innerHTML
function sanitize(str) {
    if (str == null) return '';
    return String(str).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
}

// Muestra/oculta el campo de texto cuando se selecciona "Otro" en transportadora
function toggleCarrierOther(selectId, inputId) {
    const sel = document.getElementById(selectId);
    const inp = document.getElementById(inputId);
    if (!sel || !inp) return;
    const isOther = sel.value === 'Otro';
    inp.style.display = isOther ? 'block' : 'none';
    inp.required = isOther;
    if (!isOther) inp.value = '';
}

// Devuelve el valor real de transportadora (texto libre si eligió "Otro")
function resolveCarrier(selectId, inputId) {
    const sel = document.getElementById(selectId);
    const inp = document.getElementById(inputId);
    if (sel && sel.value === 'Otro' && inp) {
        const custom = inp.value.trim();
        if (!custom) { inp.setCustomValidity('Ingresa el nombre de la transportadora.'); inp.reportValidity(); return null; }
        inp.setCustomValidity('');
        return custom;
    }
    return sel ? sel.value : '';
}

// Muestra popup informativo al seleccionar tipo de envío en Miami
function showShippingTypeInfo(type) {
    if (!type) return;

    const SHIPPING_INFO = {
        'Persona Natural': {
            title: 'Casillero Persona Natural',
            color: '#6366f1',
            icon: '🏠',
            items: [
                'Máximo <strong>6 artículos de la misma referencia</strong> por envío.',
                'Peso total del paquete <strong>menor a 110 libras (50 kg)</strong>.',
                'Ninguna arista (lado) del paquete puede superar <strong>150 cm</strong>.',
                'El valor total de los artículos <strong>no debe superar los $2,000 USD</strong>.',
            ],
            note: 'Ideal para compras personales y uso doméstico.'
        },
        'Corporativo': {
            title: 'Casillero Corporativo',
            color: '#f97316',
            icon: '🏢',
            items: [
                'Diseñado para <strong>emprendedores y comerciantes</strong>.',
                'Permite <strong>consolidación de mercancía</strong> de múltiples proveedores.',
                '<strong>Sin límite de peso ni dimensiones</strong>.',
                '<strong>Tarifas preferenciales</strong> con sistema de consolidación internacional.',
                '<strong>Sin IVA ni Arancel</strong> · Cotización a la medida según volumen.',
            ],
            note: 'Ideal para negocios, reventas e importaciones frecuentes.'
        }
    };

    const info = SHIPPING_INFO[type];
    if (!info) return;

    const titleEl = document.getElementById('msti-title');
    const bodyEl  = document.getElementById('msti-body');
    if (!titleEl || !bodyEl) return;

    titleEl.innerHTML = `${info.icon} ${info.title}`;

    const itemsHtml = info.items.map(i =>
        `<li style="margin-bottom:0.5rem; line-height:1.5;">${i}</li>`
    ).join('');

    bodyEl.innerHTML = `
        <div style="border-left:4px solid ${info.color}; padding:0.75rem 1rem; background:var(--bg-app); border-radius:0 8px 8px 0; margin-bottom:1rem;">
            <p style="font-size:0.85rem; font-weight:600; color:${info.color}; margin-bottom:0.5rem;">Condiciones del servicio</p>
            <ul style="margin:0; padding-left:1.25rem; font-size:0.85rem; color:var(--text-primary);">
                ${itemsHtml}
            </ul>
        </div>
        <p style="font-size:0.8rem; color:var(--text-muted); text-align:center;">${info.note}</p>
    `;

    // Compatibilidad: funciona tanto para admin (app) como para cliente (clientApp)
    const appObj = typeof app !== 'undefined' ? app : (typeof clientApp !== 'undefined' ? clientApp : null);
    if (appObj) appObj.openModal('modal-shipping-type-info');
}

// TRM live cacheada al iniciar (datos.gov.co + margen $300)
let _liveTRM = null;

// Formatea un valor USD a COP usando la TRM live del dashboard
function fmtCOP(usdVal) {
    const trm = _liveTRM || (state && state.settings && state.settings.trm) || 4000;
    return `$${Math.round(usdVal * trm).toLocaleString('es-CO')} COP`;
}

// ── EMAILJS: Notificaciones por correo ──────────────────────────────────────
// Crea tu cuenta en https://www.emailjs.com y completa estos tres valores.
// Ver instrucciones en: README del proyecto.
const EMAILJS_SERVICE_ID  = 'TU_SERVICE_ID';   // ej: 'service_abc123'
const EMAILJS_TEMPLATE_ID = 'TU_TEMPLATE_ID';  // ej: 'template_xyz789'
const EMAILJS_PUBLIC_KEY  = 'TU_PUBLIC_KEY';   // ej: 'aBcDeFgHiJkLmNoP'

const FIXED_NOTIFICATION_EMAILS = 'info@yotraigo.com,administrativo@yotraigo.com,gerencia@yotraigo.com';

async function sendQuoteNotification(req, amount, commission, total, notes) {
    const clientUser  = (state.users || []).find(u => u.lockerCode === req.lockerCode);
    const clientEmail = clientUser ? clientUser.email : '';
    const toEmails    = clientEmail ? `${clientEmail},${FIXED_NOTIFICATION_EMAILS}` : FIXED_NOTIFICATION_EMAILS;
    const notesLine   = notes ? `\nObservaciones: ${notes}` : '';
    const body = `Hola ${req.clientName} (${req.lockerCode}),\n\nTienes una cotización lista para tu solicitud.\n\nProducto: ${req.productName}\nTienda: ${req.store || ''}\nCosto artículo: $${amount.toFixed(2)} USD\nComisión: $${commission.toFixed(2)} USD\nTotal a pagar: $${total.toFixed(2)} USD${notesLine}\n\nIngresa a tu casillero para aceptar o rechazar la cotización.\n\n— Equipo Pakki Global Express`;
    const subject = `Pakki · Cotización disponible — ${req.productName}`;
    try {
        const params = new URLSearchParams({ action: 'email', to: toEmails, subject, body: encodeURIComponent(body) });
        fetch(`${DRIVE_BRIDGE_URL}?${params.toString()}`, { mode: 'no-cors' }).catch(() => {});
    } catch (err) {
        console.warn('Error enviando notificación de cotización:', err);
    }
}

async function sendStatusNotification(req, newStatus) {
    const clientUser = (state.users || []).find(u => u.lockerCode === req.lockerCode);
    const clientEmail = clientUser ? clientUser.email : '';
    const toEmails = clientEmail ? `${clientEmail},${FIXED_NOTIFICATION_EMAILS}` : FIXED_NOTIFICATION_EMAILS;

    const statusMessages = {
        'Pendiente':  'Tu solicitud está pendiente de revisión.',
        'En Proceso': 'Tu solicitud está siendo procesada por nuestro equipo.',
        'Completado': 'Tu solicitud ha sido completada exitosamente.',
        'Cancelado':  'Tu solicitud ha sido cancelada. Contáctanos para más información.'
    };

    const date = new Date().toLocaleDateString('es-CO', { dateStyle: 'long' });
    const body = `Hola ${req.clientName} (${req.lockerCode}),\n\n${statusMessages[newStatus] || ''}\n\nProducto: ${req.productName}\nTienda: ${req.store || ''}\nNuevo estado: ${newStatus}\nFecha: ${date}\n\n— Equipo Pakki Global Express`;
    const subject = `Pakki · ${newStatus} — ${req.productName}`;

    try {
        const params = new URLSearchParams({ action: 'email', to: toEmails, subject, body: encodeURIComponent(body) });
        fetch(`${DRIVE_BRIDGE_URL}?${params.toString()}`, { mode: 'no-cors' }).catch(() => {});
        console.log('Notificación enviada a:', toEmails);
    } catch (err) {
        console.warn('Error enviando notificación:', err);
    }
}

// CONFIGURACIÓN DE CONEXIÓN CON SUPABASE
// Reemplaza los siguientes valores con la URL y la Clave Anónima de tu proyecto de Supabase.
// Si dejas estos valores por defecto, la aplicación funcionará automáticamente en MODO DE PRUEBA LOCAL (usando LocalStorage).
// URL del Apps Script para guardar facturas en Google Drive.
// Pega aquí la URL que obtienes al desplegar el script "Pakki Drive Bridge".
const DRIVE_BRIDGE_URL = "https://script.google.com/macros/s/AKfycbwtQBGxPEVTjEGmrVkiaWTJwLmfluRNqr8QTFdNeWmBtvXzTMrkvCJi1qmkGIgSoCxPEA/exec";

const SUPABASE_URL = "https://lgxxhcewflxailjthwwp.supabase.co";
const SUPABASE_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImxneHhoY2V3Zmx4YWlsanRod3dwIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYzMDQyNDUsImV4cCI6MjExMTg4MDI0NX0.WnbDdreqqBiqf56fMTmGT9C9QB6QcsTy0fBS-pIyyE8";

// ── Email service (Google Apps Script Web App) ──
// Pega aquí la URL del despliegue después de publicar pakki-email-service.gs
const APPS_SCRIPT_EMAIL_URL = 'https://script.google.com/macros/s/AKfycbw_IOfmniGEnouhR8kiw9NImOr0QfexPnqMYvb2ZkPnEBisY-qLnjoqtyWd_GcZ064/exec';

async function sendEmail(payload) {
    if (!APPS_SCRIPT_EMAIL_URL) return;
    try {
        await fetch(APPS_SCRIPT_EMAIL_URL, {
            method: 'POST',
            mode: 'no-cors',
            headers: { 'Content-Type': 'text/plain' },
            body: JSON.stringify(payload)
        });
    } catch (e) {
        console.warn('sendEmail error:', e);
    }
}

let useSupabase = false;
let supabaseClient = null;

// Validar si el usuario ya configuró sus credenciales de Supabase
if (SUPABASE_URL !== "PON_AQUI_TU_SUPABASE_URL" && SUPABASE_KEY !== "PON_AQUI_TU_SUPABASE_ANON_KEY" && typeof supabase !== 'undefined') {
    useSupabase = true;
    supabaseClient = supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
}

// ── Multi-tenant: detectar agencia y cargar config ───────────────
function detectAgencySlug() {
    const params = new URLSearchParams(window.location.search);
    if (params.get('agency')) return params.get('agency');
    const host = window.location.hostname;
    const parts = host.split('.');
    if (parts.length >= 3 && parts[0] !== 'www' && parts[0] !== 'localhost') return parts[0];
    const seg = window.location.pathname.split('/').filter(Boolean)[0];
    if (seg && !seg.includes('.html')) return seg;
    return 'pakki';
}

// Ocultar logo Pakki de inmediato si la URL pertenece a otra agencia
;(function() {
    const slug = detectAgencySlug();
    if (slug !== 'pakki') {
        document.addEventListener('DOMContentLoaded', () => {
            const img = document.querySelector('.sidebar-brand img');
            if (img) img.style.display = 'none';
        });
    }
})();

async function loadAgency() {
    if (!useSupabase) {
        state.agencyId = null;
        state.agency   = { slug: 'pakki', name: 'Pakki Casillero', primaryColor: '#6366f1' };
        _applyAgencyBranding();
        return;
    }
    const slug = detectAgencySlug();
    const { data: agency } = await supabaseClient.from('agencies').select('*').eq('slug', slug).eq('isActive', true).single();
    if (agency) {
        state.agencyId = agency.id;
        state.agency   = agency;
    } else {
        const { data: pakki } = await supabaseClient.from('agencies').select('*').eq('slug', 'pakki').single();
        if (pakki) { state.agencyId = pakki.id; state.agency = pakki; }
    }
    _applyAgencyBranding();
}
function _applyAgencyBranding() {
    const ag = state.agency;
    if (!ag) return;
    const isPakki = ag.slug === 'pakki';
    const color  = ag.primaryColor   || '#6366f1';
    const color2 = ag.secondaryColor || '#818cf8';
    const initial = (ag.name || 'P')[0].toUpperCase();

    // Mobile topbar
    const brandName = document.querySelector('.brand-name');
    if (brandName) brandName.textContent = `${ag.name} · Admin`;
    const brandLogo = document.querySelector('.brand-logo');
    if (brandLogo) brandLogo.textContent = initial;

    // Sidebar logo: imagen para Pakki, inicial de color para otras agencias
    const sidebarBrand = document.querySelector('.sidebar-brand');
    if (sidebarBrand) {
        const img = sidebarBrand.querySelector('img');
        let textLogo = sidebarBrand.querySelector('.agency-text-logo');
        if (isPakki) {
            if (img) img.style.display = '';
            if (textLogo) textLogo.remove();
        } else {
            if (img) img.style.display = 'none';
            if (!textLogo) {
                textLogo = document.createElement('div');
                textLogo.className = 'agency-text-logo';
                sidebarBrand.appendChild(textLogo);
            }
            if (ag.logoUrl) {
                textLogo.innerHTML = `<img src="${ag.logoUrl}" alt="${ag.name}" style="max-width:100%;max-height:60px;object-fit:contain;border-radius:8px;display:block;margin:0 auto 4px;"><span style="display:block;text-align:center;font-size:0.72rem;font-weight:700;color:#fff;opacity:0.9;">${ag.name}</span>`;
                textLogo.style.cssText = `width:100%;border-radius:12px;padding:0.5rem 0.5rem;box-sizing:border-box;background:${color};`;
            } else {
                textLogo.innerHTML = ag.name;
                textLogo.style.cssText = `width:100%;border-radius:12px;display:flex;align-items:center;justify-content:center;padding:0.6rem 0.75rem;box-sizing:border-box;font-size:0.82rem;font-weight:800;color:#fff;background:${color};text-align:center;line-height:1.3;word-break:break-word;`;
            }
        }
    }

    // CSS vars de color
    if (color) {
        document.documentElement.style.setProperty('--primary', color);
        document.documentElement.style.setProperty('--primary-hover', color);
        const hex = color.replace('#','');
        const r = parseInt(hex.substring(0,2),16), g = parseInt(hex.substring(2,4),16), b = parseInt(hex.substring(4,6),16);
        document.documentElement.style.setProperty('--primary-light', `rgba(${r},${g},${b},0.12)`);
        document.documentElement.style.setProperty('--primary-border', `rgba(${r},${g},${b},0.25)`);
    }
    if (color2) document.documentElement.style.setProperty('--secondary', color2);

    // Tab Agencias solo para Pakki master
    const menuAgencias = document.getElementById('menu-agencias');
    if (menuAgencias) menuAgencias.style.display = isPakki ? '' : 'none';
}

// Datos por defecto para modo local (sin Supabase)
const DEFAULT_USER_TYPES = [
    { id: 'cliente',       label: 'Cliente',           description: 'Cliente regular del servicio de casillero', active: true },
    { id: 'emprendedor',   label: 'Emprendedor',        description: 'Plan para emprendedores con tarifas preferenciales', active: true },
    { id: 'aliado',        label: 'Aliado Comercial',   description: 'Aliado o revendedor del servicio', active: true },
    { id: 'administrador', label: 'Administrador',      description: 'Acceso total al panel de administración', active: true }
];
const DEFAULT_TARIFFS = [
    { id: 'tf_c1', user_type_id: 'cliente',       concept: 'Precio por libra',  value: 4.50,  unit: 'USD/lb', description: 'Tarifa estándar' },
    { id: 'tf_c2', user_type_id: 'cliente',       concept: 'Mínimo de libras',  value: 1.0,   unit: 'lbs',   description: 'Peso mínimo cobrable' },
    { id: 'tf_c3', user_type_id: 'cliente',       concept: 'Seguro',            value: 2.0,   unit: '%',     description: 'Sobre valor declarado' },
    { id: 'tf_c4', user_type_id: 'cliente',       concept: 'Costo de manejo',   value: 3.00,  unit: 'USD',   description: 'Cargo fijo por gestión' },
    { id: 'tf_e1', user_type_id: 'emprendedor',   concept: 'Precio por libra',  value: 3.80,  unit: 'USD/lb', description: 'Tarifa preferencial' },
    { id: 'tf_e2', user_type_id: 'emprendedor',   concept: 'Mínimo de libras',  value: 10.0,  unit: 'lbs',   description: 'Peso mínimo cobrable' },
    { id: 'tf_e3', user_type_id: 'emprendedor',   concept: 'Seguro',            value: 1.5,   unit: '%',     description: 'Sobre valor declarado' },
    { id: 'tf_e4', user_type_id: 'emprendedor',   concept: 'Costo de manejo',   value: 0.00,  unit: 'USD',   description: 'Sin cargo de manejo' },
    { id: 'tf_a1', user_type_id: 'aliado',        concept: 'Precio por libra',  value: 3.50,  unit: 'USD/lb', description: 'Tarifa especial aliado' },
    { id: 'tf_a2', user_type_id: 'aliado',        concept: 'Mínimo de libras',  value: 10.0,  unit: 'lbs',   description: 'Peso mínimo cobrable' },
    { id: 'tf_a3', user_type_id: 'aliado',        concept: 'Seguro',            value: 1.0,   unit: '%',     description: 'Sobre valor declarado' },
    { id: 'tf_a4', user_type_id: 'aliado',        concept: 'Costo de manejo',   value: 0.00,  unit: 'USD',   description: 'Sin cargo de manejo' }
];

// Core Application State
let state = {
    agencyId: null,
    agency: null,
    users: [],
    prealerts: [],
    packages: [],
    purchaseRequests: [],
    userTypes: [],
    tariffs: [],
    settings: {
        baseRatePerLb: 4.50,
        handlingFee: 3.00,
        insurancePercent: 2.0,
        fuelSurchargePercent: 5.0,
        vatThresholdUsd: 200,
        vatPercent: 19,
        trm: 4000,
        cotizFletePrimeraLb: 5,
        cotizFleteAdicionalLb: 3.50,
        cotizIvaPercent: 19,
        cotizArancelPercent: 10,
        cotizSeguroPercent: 2,
        cotizDomicilioUsd: 4,
        cotizServicioCompraPercent: 5,
        cotizCorpLbUsd: 8,
        cotizCorpMinLbs: 10
    }
};

// Seed Data for initial load
const SEED_USERS = [
    { id: "usr_1", name: "Carlos Mario Restrepo", email: "carlos.restrepo@gmail.com", phone: "+57 312 456 7890", doc: "1017283948", city: "Medellín", address: "Calle 10 # 43C - 12 Apto 402", lockerCode: "PK-5012-US", dateCreated: "2026-05-15" },
    { id: "usr_2", name: "Diana Carolina Gómez", email: "diana.gomez@hotmail.com", phone: "+57 320 987 6543", doc: "52839405", city: "Bogotá", address: "Carrera 15 # 85 - 20 Torres del Parque", lockerCode: "PK-5013-US", dateCreated: "2026-05-18" },
    { id: "usr_3", name: "Andrés Felipe Novoa", email: "andres.novoa@yahoo.com", phone: "+57 315 222 3344", doc: "1032485930", city: "Cali", address: "Avenida 6 Norte # 23 - 45", lockerCode: "PK-5014-US", dateCreated: "2026-05-20" },
    { id: "usr_4", name: "María Camila Velez", email: "camila.velez@outlook.com", phone: "+57 310 555 4433", doc: "1040392817", city: "Barranquilla", address: "Calle 79 # 51B - 88", lockerCode: "PK-5015-US", dateCreated: "2026-05-22" }
];

const SEED_PREALERTS = [
    { id: "pre_1", lockerCode: "PK-5012-US", tracking: "1Z999AA10123049581", carrier: "UPS", value: 120.00, description: "Zapatos Nike Air Max", invoiceName: "factura_nike_120.pdf", status: "Recibido", dateCreated: "2026-05-25" },
    { id: "pre_2", lockerCode: "PK-5013-US", tracking: "USPS94001112023948590", carrier: "USPS", value: 45.50, description: "Libro De Cocina Francesa y Taza", invoiceName: "amazon_receipt.pdf", status: "Pendiente", dateCreated: "2026-06-01" },
    { id: "pre_3", lockerCode: "PK-5012-US", tracking: "TBA882940294029", carrier: "Amazon Log", value: 249.99, description: "Auriculares Inalámbricos Sony WH1000XM4", invoiceName: "amazon_wh.pdf", status: "Recibido", dateCreated: "2026-06-02" },
    { id: "pre_4", lockerCode: "PK-5015-US", tracking: "774920492049", carrier: "FedEx", value: 89.90, description: "Vestido de baño y Ropa de Playa", invoiceName: "shein_invoice.pdf", status: "Pendiente", dateCreated: "2026-06-08" }
];

const SEED_PACKAGES = [
    {
        id: "pkg_1",
        tracking: "1Z999AA10123049581",
        lockerCode: "PK-5012-US",
        carrier: "UPS",
        weightLbs: 3.5,
        widthIn: 12,
        heightIn: 8,
        lengthIn: 10,
        value: 120.00,
        description: "Zapatos Nike Air Max",
        status: "Listo para Entrega",
        dateReceived: "2026-05-28",
        invoiceStatus: "Pendiente"
    },
    {
        id: "pkg_2",
        tracking: "TBA882940294029",
        lockerCode: "PK-5012-US",
        carrier: "Amazon Log",
        weightLbs: 1.2,
        widthIn: 9,
        heightIn: 3,
        lengthIn: 9,
        value: 249.99,
        description: "Auriculares Inalámbricos Sony WH1000XM4",
        status: "En Bodega Miami",
        dateReceived: "2026-06-05",
        invoiceStatus: "Pendiente"
    },
    {
        id: "pkg_3",
        tracking: "1Z555EE80234509123",
        lockerCode: "PK-5014-US",
        carrier: "UPS",
        weightLbs: 12.0,
        widthIn: 16,
        heightIn: 16,
        lengthIn: 16,
        value: 180.00,
        description: "Monitor Portátil de 15 pulgadas y Cables (Sin Prealerta)",
        status: "En Tránsito a Colombia",
        dateReceived: "2026-06-03",
        invoiceStatus: "Pagado"
    }
];

// Helper: Save State (Soporte local)
function saveStateLocal() {
    localStorage.setItem('pakki_locker_state', JSON.stringify(state));
}

// Helper: Load State — siempre desde Supabase; localStorage solo si no hay credenciales
let _loadStateRunning = false;

function _loadCachedState() {
    // Muestra datos del caché local inmediatamente mientras llega Supabase
    const saved = localStorage.getItem('pakki_locker_state_cache');
    if (saved) {
        try {
            const cached = JSON.parse(saved);
            if (cached.users)    state.users    = cached.users;
            if (cached.prealerts) state.prealerts = cached.prealerts;
            if (cached.packages)  state.packages  = cached.packages;
            if (cached.purchaseRequests) state.purchaseRequests = cached.purchaseRequests;
            if (cached.userTypes && cached.userTypes.length) state.userTypes = cached.userTypes;
            if (cached.tariffs)   state.tariffs   = cached.tariffs;
            if (cached.providers) state.providers  = cached.providers;
            if (cached.settings)  state.settings   = cached.settings;
        } catch(e) {}
    }
}

async function loadState() {
    if (_loadStateRunning) return; // evitar llamadas concurrentes
    _loadStateRunning = true;
    try {
    if (useSupabase) {
        try {
            // Pakki master ve todo; otras agencias ven solo sus registros
            const isMaster = state.agency && state.agency.slug === 'pakki';
            const aid = isMaster ? null : state.agencyId;

            let usersQ = supabaseClient.from('users').select('*');
            if (aid) usersQ = usersQ.eq('agencyId', aid);
            const { data: users, error: errUsers } = await usersQ;
            if (errUsers) throw errUsers;

            // Excluir invoiceFileData (base64 pesado) — se carga bajo demanda al hacer clic en "Ver"
            let preQ = supabaseClient.from('prealerts')
                .select('id,lockerCode,tracking,carrier,value,description,invoiceName,status,dateCreated,store,weightLbs,deliveryCity,shippingType,invoiceFileName,invoiceFileUrl,deliveryAddress,observations');
            if (aid) preQ = preQ.eq('agencyId', aid);
            const { data: prealerts, error: errPrealerts } = await preQ;
            if (errPrealerts) throw errPrealerts;

            let pkgQ = supabaseClient.from('packages')
                .select('id,lockerCode,tracking,status,carrier,description,weightLbs,lengthIn,widthIn,heightIn,value,dateReceived,invoiceStatus,trm,domicilioCOP,freightOverride,handlingOverride,insuranceOverride,fuelOverride,taxOverride,paymentProofFileName,paymentProofFileUrl,store,outboundCarrier,outboundGuide,paymentStatus,paymentId');
            if (aid) pkgQ = pkgQ.eq('agencyId', aid);
            const { data: packages, error: errPackages } = await pkgQ;
            if (errPackages) throw errPackages;

            // Solo el registro global de settings
            const { data: settingsRow,    error: errSettings }  = await supabaseClient.from('settings').select('*').eq('id','global').single();
            if (errSettings && errSettings.code !== 'PGRST116') throw errSettings;
            const settings = settingsRow ? [settingsRow] : [];

            // Excluir purchaseInvoiceFileData (base64 pesado) — se carga bajo demanda
            let prQ = supabaseClient.from('purchase_requests')
                .select('id,lockerCode,clientName,dateCreated,status,url,productName,characteristics,quantity,store,estimatedWeightLbs,buyerName,deliveryCity,insure,purchaseInvoiceFileName,purchaseInvoiceDriveUrl,purchaseInvoiceDriveFileName,quoteAmount,quoteCommission,quoteTotal,quoteNotes,quoteDate,quoteStatus');
            if (aid) prQ = prQ.eq('agencyId', aid);
            const { data: purchaseRequests } = await prQ;
            const { data: userTypes }        = await supabaseClient.from('user_types').select('*').order('label');
            const { data: tariffs }          = await supabaseClient.from('tariffs').select('*');
            let provQ = supabaseClient.from('providers').select('*').order('nombre');
            if (aid) provQ = provQ.eq('agencyId', aid);
            const { data: providers } = await provQ;

            // Actualizar state con datos frescos de Supabase
            state.users            = users            || [];
            state.prealerts        = prealerts        || [];
            state.packages         = packages         || [];
            state.purchaseRequests = purchaseRequests || [];
            state.userTypes        = (userTypes && userTypes.length) ? userTypes : DEFAULT_USER_TYPES;
            state.tariffs          = tariffs || [];
            state.providers        = providers || [];
            state._supabaseError   = null;

            if (settings && settings.length > 0) {
                state.settings = settings.find(s => s.id === 'global') || settings[0];
            }

            // Guardar caché local para carga instantánea en el próximo acceso
            try { localStorage.setItem('pakki_locker_state_cache', JSON.stringify(state)); } catch(e) {}

        } catch (error) {
            console.error("Error cargando datos desde Supabase:", error.message);
            // Mantener datos existentes en state — NO limpiar
            state._supabaseError = error.message;
        }
    } else {
        // Modo sin Supabase: localStorage con datos mínimos vacíos
        const saved = localStorage.getItem('pakki_locker_state');
        if (saved) {
            state = JSON.parse(saved);
            if (!state.purchaseRequests) state.purchaseRequests = [];
            if (!state.userTypes || !state.userTypes.length) state.userTypes = DEFAULT_USER_TYPES;
            if (!state.tariffs) state.tariffs = DEFAULT_TARIFFS;
        } else {
            state.users            = [];
            state.prealerts        = [];
            state.packages         = [];
            state.userTypes        = DEFAULT_USER_TYPES;
            state.tariffs          = DEFAULT_TARIFFS;
            saveStateLocal();
        }
    }
    } finally { _loadStateRunning = false; }
}

// Estado de ordenamiento y paginación de la tabla de casilleros
let lockersSort       = { col: 'name', dir: 'asc' };
let lockersPagination = { page: 1, perPage: 10 };

// Estado de ordenamiento y paginación de la tabla de prealertas
let prealartsSort       = { col: 'dateCreated', dir: 'desc' };
let prealertsPagination = { page: 1, perPage: 10 };

// Core Controller Object
const app = {
    _autoRefreshTimer: null,
    init: async function() {
        await loadAgency();
        await loadState();
        _liveTRM = await getLiveTRM();
        this.setupNavigation();
        this.setupEventListeners();
        this.renderAll();
        // Auto-refresh cada 2 minutos (inicia 90s después para no pisar el loadState inicial)
        if (this._autoRefreshTimer) clearInterval(this._autoRefreshTimer);
        setTimeout(() => {
            this._autoRefreshTimer = setInterval(async () => {
                if (document.visibilityState !== 'hidden') {
                    await loadState();
                    this.renderAll();
                }
            }, 2 * 60 * 1000);
        }, 90 * 1000);
        
        // Show banner about Supabase status
        this.renderSupabaseStatusBanner();

        // Show current date formatted
        const options = { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' };
        document.getElementById('current-date').textContent = new Date().toLocaleDateString('es-ES', options);

        // Mostrar TRM en el header (ya está cacheada arriba)
        loadTRM('trm-display');
    },

    renderSupabaseStatusBanner: function() {
        const container = document.getElementById('alerts-container');
        const banner = document.createElement('div');
        banner.className = 'alert';
        if (useSupabase && state._supabaseError) {
            banner.className += ' alert-danger';
            banner.innerHTML = `<strong>Error de conexión con Supabase:</strong> ${state._supabaseError}. Los datos mostrados están vacíos. Recarga la página para reintentar.`;
        } else {
            return; // Sin banner cuando todo está OK
        }
        container.insertBefore(banner, container.firstChild);
    },

    // Navigation Tabs logic
    setupNavigation: function() {
        const menuItems = document.querySelectorAll('.menu-item');
        menuItems.forEach(item => {
            item.addEventListener('click', (e) => {
                e.preventDefault();
                const tabId = item.getAttribute('data-tab');
                this.switchTab(tabId);
            });
        });
    },

    switchTab: async function(tabId) {
        // Toggle Sidebar active status
        document.querySelectorAll('.menu-item').forEach(m => m.classList.remove('active'));
        const activeMenuItem = document.querySelector(`.menu-item[data-tab="${tabId}"]`);
        if (activeMenuItem) activeMenuItem.classList.add('active');

        // Toggle Tab Panel
        document.querySelectorAll('.tab-content').forEach(panel => panel.classList.remove('active'));
        const targetPanel = document.getElementById(tabId);
        if (targetPanel) {
            targetPanel.classList.add('active');
            
            // Custom titles and description based on tab
            const headerTitle = document.getElementById('page-title');
            const headerSub = document.getElementById('page-subtitle');
            
            if (tabId === 'tab-dashboard') {
                headerTitle.textContent = "Resumen del Sistema";
                headerSub.textContent = "Panel de operaciones y métricas generales del casillero.";
            } else if (tabId === 'tab-usuarios') {
                headerTitle.textContent = "Registrar Clientes";
                headerSub.textContent = "Agrega nuevos clientes y crea sus casilleros virtuales en segundos.";
            } else if (tabId === 'tab-casillero-list') {
                headerTitle.textContent = "Listado de Casilleros";
                headerSub.textContent = "Visualiza y administra todos los casilleros asignados.";
            } else if (tabId === 'tab-prealertas') {
                headerTitle.textContent = "Gestión de Prealertas";
                headerSub.textContent = "Prealertas cargadas por los usuarios para avisar la llegada de compras.";
            } else if (tabId === 'tab-bodega') {
                headerTitle.textContent = "Bodega de Miami (Recepción)";
                headerSub.textContent = "Check-in de paquetes recibidos, peso, medidas e historial de estado.";
                this.renderPendingPrealertsList();
            } else if (tabId === 'tab-prefacturacion') {
                headerTitle.textContent = "Prefacturación y Lógica";
                headerSub.textContent = "Liquidaciones automáticas de fletes e impuestos e ingresos de caja.";
            } else if (tabId === 'tab-purchase-requests') {
                headerTitle.textContent = "Compramos por Ti";
                headerSub.textContent = "Solicitudes de compra enviadas por los clientes desde el portal.";
            } else if (tabId === 'tab-cotizador') {
                headerTitle.textContent = "Cotizador de Envíos";
                headerSub.textContent = "Genera cotizaciones estimadas de costos de importación por casillero.";
            } else if (tabId === 'tab-tipos-usuario') {
                headerTitle.textContent = "Tipos de Usuario";
                headerSub.textContent = "Administra los tipos de cuenta disponibles y sus características.";
            } else if (tabId === 'tab-tarifas') {
                headerTitle.textContent = "Tarifas por Tipo de Usuario";
                headerSub.textContent = "Configura las tarifas aplicadas a cada tipo de cliente. Los cambios aplican en futuros cálculos.";
            } else if (tabId === 'tab-agencias') {
                headerTitle.textContent = "Panel Master · Agencias";
                headerSub.textContent = "Gestiona las agencias white-label de la plataforma Pakki.";
                await this.renderAgencias();
                return;
            }

            this.renderAll();
        }
    },

    // Event Listeners for Forms and interactions
    setupEventListeners: function() {
        // Register User Form
        document.getElementById('form-register-user').addEventListener('submit', (e) => {
            e.preventDefault();
            this.handleRegisterUser();
        });

        // (form-register-prealert uses onsubmit inline in ops.html — no listener needed here)
        // (check-in now handled via modal — form-checkin-modal uses onsubmit inline)

        // Edit Config Logic Form
        document.getElementById('form-config-logic').addEventListener('submit', (e) => {
            e.preventDefault();
            this.handleSaveConfig();
        });

        // Live Search Filters
        document.getElementById('search-lockers').addEventListener('input', (e) => {
            lockersPagination.page = 1;
            this.renderLockersList(e.target.value.trim());
        });

        // search-packages usa autocomplete propio (initPackagesSearch), no listener aquí

        document.getElementById('filter-packages-status').addEventListener('change', () => {
            this.renderPackagesList();
        });

        document.getElementById('filter-prealert-status').addEventListener('change', () => {
            prealertsPagination.page = 1;
            this.renderPrealertsList();
        });

        document.getElementById('search-prealerts').addEventListener('input', () => {
            prealertsPagination.page = 1;
            this.renderPrealertsList();
        });

        const _spPending = document.getElementById('search-pending-prealerts');
        if (_spPending) _spPending.addEventListener('input', () => this.renderPendingPrealertsList());

        const _sbilling = document.getElementById('search-billing');
        if (_sbilling) _sbilling.addEventListener('input', () => this.renderBillingList());
        const _fbilling = document.getElementById('filter-billing-status');
        if (_fbilling) _fbilling.addEventListener('change', () => this.renderBillingList());
        const _fagency = document.getElementById('filter-billing-agency');
        if (_fagency) _fagency.addEventListener('change', () => this.renderBillingList());

        // Status update modal submit
        document.getElementById('form-update-status').addEventListener('submit', (e) => {
            e.preventDefault();
            this.handleUpdateStatusSubmit();
        });

        // Cotizador config form
        document.getElementById('form-cotizador-config').addEventListener('submit', (e) => {
            e.preventDefault();
            this.handleSaveCotizadorConfig();
        });

        // Filter purchase requests by status
        document.getElementById('filter-pr-status').addEventListener('change', () => {
            this.renderPurchaseRequestsList();
        });

        // Tipos de usuario form
        document.getElementById('form-user-type').addEventListener('submit', (e) => {
            e.preventDefault();
            this.handleSaveUserType();
        });

        // Tarifas form
        document.getElementById('form-tariff').addEventListener('submit', (e) => {
            e.preventDefault();
            this.handleSaveTariff();
        });
    },

    // Show dynamic notification alerts
    showAlert: function(message, type = 'success') {
        const container = document.getElementById('alerts-container');
        const alert = document.createElement('div');
        alert.className = `alert alert-${type}`;
        alert.innerHTML = `
            <span>${message}</span>
            <button style="margin-left: auto; background:none; border:none; cursor:pointer; font-weight:bold; color:inherit;" onclick="this.parentElement.remove()">&times;</button>
        `;
        container.appendChild(alert);
        
        // Auto remove after 5 seconds
        setTimeout(() => {
            alert.style.opacity = '0';
            alert.style.transition = 'opacity 0.5s ease';
            setTimeout(() => alert.remove(), 500);
        }, 5000);
    },

    // BUSINESS LOGIC: Calculate Invoicing details for a package
    calculatePackageInvoicing: function(pkg) {
        // Para el admin, buscar la agencia del paquete y aplicar sus tarifas
        const pkgAgency = pkg.agencyId
            ? (this._agencies || []).find(a => a.id === pkg.agencyId)
            : (state.agency || null);
        const agencySettings = pkgAgency && pkgAgency.settings ? pkgAgency.settings : {};
        const s = { ...state.settings, ...agencySettings };

        const volWeight = parseFloat(((pkg.lengthIn * pkg.widthIn * pkg.heightIn) / 166).toFixed(2));
        const chargeableWeight = parseFloat((pkg.weightLbs || 0).toFixed(2));

        // Flete: primera libra + adicionales
        const primeraLbRate   = s.cotizFletePrimeraLb   || 5;
        const adicionalLbRate = s.cotizFleteAdicionalLb  || 3.50;
        const w = chargeableWeight;
        const freightCalc = w <= 0 ? 0
            : w <= 1 ? primeraLbRate
            : primeraLbRate + (w - 1) * adicionalLbRate;

        // Seguro: opcional (default $0, admin override por paquete)
        const insuranceCalc = 0;

        // Combustible: eliminado
        const fuelCalc = 0;

        // IVA + Arancel: automático si valor > umbral
        const ivaPercent     = s.cotizIvaPercent    !== undefined ? s.cotizIvaPercent    : 19;
        const arancelPercent = s.cotizArancelPercent !== undefined ? s.cotizArancelPercent : 10;
        const aplicaImpuestos = pkg.value >= (s.vatThresholdUsd || 200);
        const taxCalc = aplicaImpuestos ? pkg.value * ((ivaPercent + arancelPercent) / 100) : 0;

        // Manejo/handling: eliminado (domicilio es campo abierto COP por paquete)
        const handlingCalc = 0;

        // Use override if explicitly saved on the package, otherwise use auto-calc
        const freight  = pkg.freightOverride  != null ? pkg.freightOverride  : parseFloat(freightCalc.toFixed(2));
        const insurance= pkg.insuranceOverride!= null ? pkg.insuranceOverride: parseFloat(insuranceCalc.toFixed(2));
        const fuel     = pkg.fuelOverride     != null ? pkg.fuelOverride     : parseFloat(fuelCalc.toFixed(2));
        const tax      = pkg.taxOverride      != null ? pkg.taxOverride      : parseFloat(taxCalc.toFixed(2));
        const handling = pkg.handlingOverride != null ? pkg.handlingOverride : parseFloat(handlingCalc.toFixed(2));

        const grandTotal = freight + insurance + fuel + tax + handling;

        return {
            volWeight, chargeableWeight,
            primeraLbRate, adicionalLbRate,
            freight:   parseFloat(freight.toFixed(2)),
            insurance: parseFloat(insurance.toFixed(2)),
            fuel:      parseFloat(fuel.toFixed(2)),
            tax:       parseFloat(tax.toFixed(2)),
            handling:  parseFloat(handling.toFixed(2)),
            total:     parseFloat(grandTotal.toFixed(2)),
            // expose auto-calcs so the UI can show "calculated" placeholders
            freightCalc:   parseFloat(freightCalc.toFixed(2)),
            insuranceCalc: parseFloat(insuranceCalc.toFixed(2)),
            fuelCalc:      parseFloat(fuelCalc.toFixed(2)),
            taxCalc:       parseFloat(taxCalc.toFixed(2)),
            handlingCalc:  parseFloat(handlingCalc.toFixed(2)),
            aplicaImpuestos, ivaPercent, arancelPercent
        };
    },

    // ─── TIPOS DE USUARIO ────────────────────────────────────────────────────
    renderUserTypeSelect: function() {
        const sel = document.getElementById('user-type');
        if (!sel) return;
        const current = sel.value;
        sel.innerHTML = '';
        const types = state.userTypes.length ? state.userTypes : DEFAULT_USER_TYPES;
        types.filter(t => t.active !== false).forEach(t => {
            const opt = document.createElement('option');
            opt.value = t.id;
            opt.textContent = t.label;
            if (t.id === current || (!current && t.id === 'cliente')) opt.selected = true;
            sel.appendChild(opt);
        });
    },

    renderUserTypesList: function() {
        const tbody = document.getElementById('table-user-types-body');
        if (!tbody) return;
        tbody.innerHTML = '';
        const types = state.userTypes.length ? state.userTypes : DEFAULT_USER_TYPES;
        if (!types.length) {
            tbody.innerHTML = `<tr><td colspan="5" style="text-align:center; color:var(--text-muted);">No hay tipos configurados.</td></tr>`;
            return;
        }
        types.forEach(t => {
            const tr = document.createElement('tr');
            tr.innerHTML = `
                <td><code style="background:var(--bg-app); padding:2px 8px; border-radius:4px; font-size:0.85rem;">${t.id}</code></td>
                <td><strong>${t.label}</strong></td>
                <td style="color:var(--text-muted); font-size:0.85rem;">${t.description || '—'}</td>
                <td><span class="badge ${t.active !== false ? 'badge-success' : 'badge-secondary'}">${t.active !== false ? 'Sí' : 'No'}</span></td>
                <td style="white-space:nowrap;">
                    <button class="btn btn-secondary btn-sm" onclick="app.editUserType('${t.id}')">Editar</button>
                    <button class="btn btn-sm" style="background:#fee2e2; color:#991b1b; margin-left:4px;" onclick="app.deleteUserType('${t.id}')">Eliminar</button>
                </td>
            `;
            tbody.appendChild(tr);
        });
    },

    handleSaveUserType: async function() {
        const editId = document.getElementById('ut-edit-id').value.trim();
        const id = document.getElementById('ut-id').value.trim().toLowerCase().replace(/\s+/g, '-');
        const label = document.getElementById('ut-label').value.trim();
        const description = document.getElementById('ut-desc').value.trim();
        if (!id || !label) return;
        const record = { id, label, description, active: true };
        if (useSupabase) {
            try {
                if (editId) {
                    const { error } = await supabaseClient.from('user_types').update({ label, description }).eq('id', editId);
                    if (error) throw error;
                } else {
                    const { error } = await supabaseClient.from('user_types').insert([record]);
                    if (error) throw error;
                }
            } catch (err) { this.showAlert(`Error: ${err.message}`, 'danger'); return; }
        } else {
            saveStateLocal();
        }
        if (editId) {
            const idx = state.userTypes.findIndex(t => t.id === editId);
            if (idx >= 0) state.userTypes[idx] = { ...state.userTypes[idx], label, description };
        } else {
            if (!state.userTypes.find(t => t.id === id)) state.userTypes.push(record);
        }
        this.renderUserTypesList();
        this.renderUserTypeSelect();
        this.renderTariffTypeFilterSelect();
        this.resetUserTypeForm();
        this.showAlert(`Tipo "${label}" guardado exitosamente.`, 'success');
    },

    editUserType: function(id) {
        const t = (state.userTypes.length ? state.userTypes : DEFAULT_USER_TYPES).find(t => t.id === id);
        if (!t) return;
        document.getElementById('ut-edit-id').value = t.id;
        document.getElementById('ut-id').value = t.id;
        document.getElementById('ut-id').disabled = true;
        document.getElementById('ut-label').value = t.label;
        document.getElementById('ut-desc').value = t.description || '';
        document.getElementById('btn-ut-submit').textContent = 'Actualizar Tipo';
        document.getElementById('tab-tipos-usuario').scrollIntoView({ behavior: 'smooth', block: 'start' });
    },

    resetUserTypeForm: function() {
        document.getElementById('form-user-type').reset();
        document.getElementById('ut-edit-id').value = '';
        document.getElementById('ut-id').disabled = false;
        document.getElementById('btn-ut-submit').textContent = 'Guardar Tipo';
    },

    deleteUserType: async function(id) {
        if (!confirm(`¿Eliminar el tipo "${id}"? Se eliminarán también sus tarifas asociadas.`)) return;
        if (useSupabase) {
            const { error } = await supabaseClient.from('user_types').delete().eq('id', id);
            if (error) { this.showAlert(`Error: ${error.message}`, 'danger'); return; }
        }
        state.userTypes = state.userTypes.filter(t => t.id !== id);
        state.tariffs   = state.tariffs.filter(t => t.user_type_id !== id);
        if (!useSupabase) saveStateLocal();
        this.renderUserTypesList();
        this.renderUserTypeSelect();
        this.renderTariffTypeFilterSelect();
        this.showAlert('Tipo de usuario eliminado.', 'success');
    },

    // ─── TARIFAS ─────────────────────────────────────────────────────────────
    renderTariffTypeFilterSelect: function() {
        const sel = document.getElementById('tariff-type-filter');
        if (!sel) return;
        const current = sel.value;
        sel.innerHTML = '<option value="">-- Selecciona tipo --</option>';
        const types = state.userTypes.length ? state.userTypes : DEFAULT_USER_TYPES;
        types.forEach(t => {
            const opt = document.createElement('option');
            opt.value = t.id;
            opt.textContent = t.label;
            if (t.id === current) opt.selected = true;
            sel.appendChild(opt);
        });
    },

    renderTariffsList: function() {
        const container = document.getElementById('tariffs-list-container');
        if (!container) return;
        const typeId = document.getElementById('tariff-type-filter').value;
        if (!typeId) {
            container.innerHTML = `<p style="color:var(--text-muted); text-align:center; padding:2rem;">Selecciona un tipo de usuario para ver sus tarifas.</p>`;
            return;
        }
        const tariffs = state.tariffs.filter(t => t.user_type_id === typeId);
        const typeName = (state.userTypes.find(t => t.id === typeId) || {}).label || typeId;
        if (!tariffs.length) {
            container.innerHTML = `<p style="color:var(--text-muted); text-align:center; padding:2rem;">No hay tarifas para <strong>${typeName}</strong>. Usa el formulario para agregar la primera.</p>`;
            return;
        }
        container.innerHTML = `
            <div style="margin-bottom:0.75rem; font-size:0.85rem; color:var(--text-muted);">
                Tarifas para: <strong style="color:var(--primary);">${typeName}</strong>
            </div>
            <div class="table-container">
                <table>
                    <thead><tr><th>Concepto</th><th style="text-align:right;">Valor</th><th>Unidad</th><th>Descripción</th><th>Acciones</th></tr></thead>
                    <tbody>
                        ${tariffs.map(t => `
                            <tr>
                                <td><strong>${t.concept}</strong></td>
                                <td style="text-align:right; font-weight:600; color:var(--primary);">${parseFloat(t.value).toLocaleString('es-CO', {minimumFractionDigits: 2, maximumFractionDigits: 4})}</td>
                                <td><code style="background:var(--bg-app); padding:2px 6px; border-radius:4px; font-size:0.8rem;">${t.unit || '—'}</code></td>
                                <td style="color:var(--text-muted); font-size:0.85rem;">${t.description || '—'}</td>
                                <td style="white-space:nowrap;">
                                    <button class="btn btn-secondary btn-sm" onclick="app.editTariff('${t.id}')">Editar</button>
                                    <button class="btn btn-sm" style="background:#fee2e2; color:#991b1b; margin-left:4px;" onclick="app.deleteTariff('${t.id}')">Eliminar</button>
                                </td>
                            </tr>`).join('')}
                    </tbody>
                </table>
            </div>`;
    },

    handleSaveTariff: async function() {
        const editId    = document.getElementById('tf-edit-id').value.trim();
        const userTypeId= document.getElementById('tariff-type-filter').value;
        const concept   = document.getElementById('tf-concept').value.trim();
        const value     = parseFloat(document.getElementById('tf-value').value);
        const unit      = document.getElementById('tf-unit').value.trim();
        const description = document.getElementById('tf-desc').value.trim();
        if (!userTypeId) { this.showAlert('Selecciona un tipo de usuario primero.', 'warning'); return; }
        if (!concept || isNaN(value)) { this.showAlert('Completa el concepto y el valor.', 'warning'); return; }
        if (useSupabase) {
            try {
                if (editId) {
                    const { error } = await supabaseClient.from('tariffs').update({ concept, value, unit, description }).eq('id', editId);
                    if (error) throw error;
                } else {
                    const { error } = await supabaseClient.from('tariffs').insert([{ user_type_id: userTypeId, concept, value, unit, description }]);
                    if (error) throw error;
                }
            } catch (err) { this.showAlert(`Error: ${err.message}`, 'danger'); return; }
        }
        if (editId) {
            const idx = state.tariffs.findIndex(t => t.id === editId);
            if (idx >= 0) state.tariffs[idx] = { ...state.tariffs[idx], concept, value, unit, description };
        } else {
            state.tariffs.push({ id: `tf_${Date.now()}`, user_type_id: userTypeId, concept, value, unit, description });
        }
        if (!useSupabase) saveStateLocal();
        this.renderTariffsList();
        this.resetTariffForm();
        this.showAlert(`Tarifa "${concept}" guardada.`, 'success');
    },

    editTariff: function(id) {
        const t = state.tariffs.find(t => t.id === id);
        if (!t) return;
        document.getElementById('tf-edit-id').value    = t.id;
        document.getElementById('tariff-type-filter').value = t.user_type_id;
        document.getElementById('tf-concept').value   = t.concept;
        document.getElementById('tf-value').value     = t.value;
        document.getElementById('tf-unit').value      = t.unit || '';
        document.getElementById('tf-desc').value      = t.description || '';
        document.getElementById('btn-tf-submit').textContent = 'Actualizar Tarifa';
        this.renderTariffsList();
    },

    resetTariffForm: function() {
        document.getElementById('form-tariff').reset();
        document.getElementById('tf-edit-id').value = '';
        document.getElementById('btn-tf-submit').textContent = 'Guardar Tarifa';
    },

    deleteTariff: async function(id) {
        if (!confirm('¿Eliminar esta tarifa?')) return;
        if (useSupabase) {
            const { error } = await supabaseClient.from('tariffs').delete().eq('id', id);
            if (error) { this.showAlert(`Error: ${error.message}`, 'danger'); return; }
        }
        state.tariffs = state.tariffs.filter(t => t.id !== id);
        if (!useSupabase) saveStateLocal();
        this.renderTariffsList();
        this.showAlert('Tarifa eliminada.', 'success');
    },

    // RENDER FUNCTIONS
    renderAll: function() {
        this.renderMetrics();
        this.renderDashboardRecent();
        this.renderProviders();
        this.renderBodegasAdmin();
        this.renderUserDropdowns();
        this.initPackagesSearch();
        this.renderLockersList();
        this.renderPrealertsList();
        this.renderPackagesList();
        this.renderPendingPrealertsList();
        this._initBillingAgencyFilter();
        this.renderBillingList();
        this.renderConfigInputs();
        this.renderCotizadorConfig();
        this.renderPurchaseRequestsList();
        this.renderUserTypeSelect();
        this.renderTariffTypeFilterSelect();
    },

    renderMetrics: function() {
        // Active lockers count
        document.getElementById('metric-lockers').textContent = state.users.length;
        
        // Pending prealerts count
        const pendingPrealerts = state.prealerts.filter(p => p.status === 'Pendiente').length;
        document.getElementById('metric-prealerts').textContent = pendingPrealerts;
        
        // Packages in warehouse count
        const whPackages = state.packages.filter(p => p.status === 'En Bodega Miami').length;
        document.getElementById('metric-packages').textContent = whPackages;

        // Packages in Bogotá warehouse
        const bogotaEl = document.getElementById('metric-bogota');
        if (bogotaEl) bogotaEl.textContent = state.packages.filter(p => p.status === 'En Bodega Bogotá').length;

        // Pending payment (packages not marked paid)
        const pendingPayEl = document.getElementById('metric-pending-payment');
        if (pendingPayEl) pendingPayEl.textContent = state.packages.filter(p => p.invoiceStatus !== 'Pagado').length;
        
        // Monthly Revenue Calculation (sum of paid invoices + projected pending)
        let totalRevenue = 0;
        state.packages.forEach(pkg => {
            const pricing = this.calculatePackageInvoicing(pkg);
            totalRevenue += pricing.total;
        });
        
        const revenueUsd = totalRevenue.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        const revenueCop = Math.round(totalRevenue * (_liveTRM || state.settings.trm || 4000)).toLocaleString('es-CO');
        document.getElementById('metric-revenue').innerHTML = `$${revenueUsd} USD<br><small style="font-size:0.7em; opacity:0.75; font-weight:500;">≈ $${revenueCop} COP</small>`;

        // ── Menu badges ──────────────────────────────────────────
        const badgePre = document.getElementById('badge-prealertas');
        if (badgePre) {
            if (pendingPrealerts > 0) {
                badgePre.textContent = pendingPrealerts;
                badgePre.style.display = 'inline-block';
            } else {
                badgePre.style.display = 'none';
            }
        }
        const pendingPurchases = (state.purchaseRequests || []).filter(r => r.status === 'Pendiente').length;
        const badgeComp = document.getElementById('badge-compras');
        if (badgeComp) {
            if (pendingPurchases > 0) {
                badgeComp.textContent = pendingPurchases;
                badgeComp.style.display = 'inline-block';
            } else {
                badgeComp.style.display = 'none';
            }
        }

        // ── Home notifications panel ──────────────────────────────
        const notifPanel = document.getElementById('admin-home-notifications');
        if (notifPanel) {
            const items = [];
            if (pendingPrealerts > 0) {
                items.push(`<div style="display:flex; align-items:center; justify-content:space-between; padding:0.6rem 0.9rem; background:#fef2f2; border:1px solid #fecaca; border-radius:8px; cursor:pointer;" onclick="app.switchTab('tab-prealertas')">
                    <span style="font-size:0.85rem; color:#991b1b;">🔔 <strong>${pendingPrealerts}</strong> prealerta${pendingPrealerts>1?'s':''} pendiente${pendingPrealerts>1?'s':''} de revisar</span>
                    <span style="font-size:0.75rem; color:#ef4444; font-weight:600;">Ver →</span>
                </div>`);
            }
            if (pendingPurchases > 0) {
                items.push(`<div style="display:flex; align-items:center; justify-content:space-between; padding:0.6rem 0.9rem; background:#fffbeb; border:1px solid #fde68a; border-radius:8px; cursor:pointer;" onclick="app.switchTab('tab-purchase-requests')">
                    <span style="font-size:0.85rem; color:#92400e;">🛒 <strong>${pendingPurchases}</strong> solicitud${pendingPurchases>1?'es':''} de compra pendiente${pendingPurchases>1?'s':''}</span>
                    <span style="font-size:0.75rem; color:#f59e0b; font-weight:600;">Ver →</span>
                </div>`);
            }
            notifPanel.style.display = items.length ? 'flex' : 'none';
            notifPanel.innerHTML = items.join('');
        }
    },

    openRevenueChart: function() {
        const now = new Date();
        const year = now.getFullYear();
        const month = now.getMonth(); // 0-indexed
        const daysInMonth = new Date(year, month + 1, 0).getDate();
        const monthName = now.toLocaleDateString('es-CO', { month: 'long', year: 'numeric' });

        // Build per-day buckets
        const countByDay = Array(daysInMonth).fill(0);
        const revenueByDay = Array(daysInMonth).fill(0);

        state.packages.forEach(pkg => {
            const d = new Date(pkg.dateReceived + 'T00:00:00');
            if (d.getFullYear() === year && d.getMonth() === month) {
                const dayIdx = d.getDate() - 1;
                countByDay[dayIdx]++;
                revenueByDay[dayIdx] += this.calculatePackageInvoicing(pkg).total;
            }
        });

        const totalPkgs = countByDay.reduce((a, b) => a + b, 0);
        const totalRev = revenueByDay.reduce((a, b) => a + b, 0);
        const peakDay = countByDay.indexOf(Math.max(...countByDay)) + 1;
        const labels = Array.from({ length: daysInMonth }, (_, i) => `${i + 1}`);

        document.getElementById('revenue-chart-title').textContent = `Ingresos de ${monthName.charAt(0).toUpperCase() + monthName.slice(1)}`;
        document.getElementById('chart-stat-pkgs').textContent = totalPkgs;
        document.getElementById('chart-stat-revenue').textContent = `$${totalRev.toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
        document.getElementById('chart-stat-peak').textContent = totalPkgs > 0 ? `Día ${peakDay}` : '—';

        this.openModal('modal-revenue-chart');

        // Destroy previous chart instance if exists
        if (this._revenueChart) { this._revenueChart.destroy(); this._revenueChart = null; }

        const ctx = document.getElementById('revenue-chart-canvas').getContext('2d');
        this._revenueChart = new Chart(ctx, {
            data: {
                labels,
                datasets: [
                    {
                        type: 'bar',
                        label: 'Paquetes recibidos',
                        data: countByDay,
                        backgroundColor: 'rgba(99,102,241,0.75)',
                        borderRadius: 4,
                        yAxisID: 'yCount',
                        order: 2
                    },
                    {
                        type: 'line',
                        label: 'Valor facturado (USD)',
                        data: revenueByDay,
                        borderColor: '#10b981',
                        backgroundColor: 'rgba(16,185,129,0.1)',
                        borderWidth: 2.5,
                        pointRadius: 4,
                        pointBackgroundColor: '#10b981',
                        fill: true,
                        tension: 0.35,
                        yAxisID: 'yRevenue',
                        order: 1
                    }
                ]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                interaction: { mode: 'index', intersect: false },
                plugins: {
                    legend: { position: 'top' },
                    tooltip: {
                        callbacks: {
                            label: ctx => ctx.dataset.label.includes('USD')
                                ? ` $${ctx.raw.toLocaleString('en-US', { minimumFractionDigits: 2 })} USD`
                                : ` ${ctx.raw} paquete${ctx.raw !== 1 ? 's' : ''}`
                        }
                    }
                },
                scales: {
                    x: { grid: { display: false }, ticks: { font: { size: 11 } } },
                    yCount: {
                        type: 'linear',
                        position: 'left',
                        title: { display: true, text: 'Paquetes', font: { size: 11 } },
                        ticks: { stepSize: 1, precision: 0 },
                        grid: { color: 'rgba(0,0,0,0.05)' }
                    },
                    yRevenue: {
                        type: 'linear',
                        position: 'right',
                        title: { display: true, text: 'USD', font: { size: 11 } },
                        ticks: { callback: v => `$${v}` },
                        grid: { drawOnChartArea: false }
                    }
                }
            }
        });
    },

    renderDashboardRecent: function() {
        const tbody = document.getElementById('dashboard-recent-packages');
        tbody.innerHTML = '';
        
        // Get last 5 received packages sorted by most recent
        const sortedPackages = [...state.packages].reverse().slice(0, 5);
        
        if (sortedPackages.length === 0) {
            tbody.innerHTML = `<tr><td colspan="5" style="text-align:center; color:var(--text-muted);">No hay paquetes registrados en bodega.</td></tr>`;
            return;
        }
        
        sortedPackages.forEach(pkg => {
            let badgeClass = 'badge-neutral';
            if (pkg.status === 'En Bodega Miami') badgeClass = 'badge-warning';
            if (pkg.status === 'En Tránsito a Colombia') badgeClass = 'badge-info';
            if (pkg.status === 'En Bodega Bogotá') badgeClass = 'badge-bodega-bog';
            if (pkg.status === 'Listo para Entrega') badgeClass = 'badge-success';
            if (pkg.status === 'Entregado') badgeClass = 'badge-success';
            
            const tr = document.createElement('tr');
            tr.innerHTML = `
                <td>${pkg.dateReceived}</td>
                <td><strong style="color:var(--primary);">${pkg.lockerCode}</strong></td>
                <td>${pkg.tracking}</td>
                <td>${pkg.weightLbs} lbs</td>
                <td><span class="badge ${badgeClass}">${pkg.status}</span></td>
            `;
            tbody.appendChild(tr);
        });
    },

    renderUserDropdowns: function() {
        this.initLockerAutocomplete();
    },

    initLockerAutocomplete: function() {
        const searchInput = document.getElementById('prealert-locker-search');
        const hiddenInput = document.getElementById('prealert-locker');
        const dropdown    = document.getElementById('prealert-locker-dropdown');
        const clearBtn    = document.getElementById('prealert-locker-clear');
        if (!searchInput) return;

        const markSelected = (selected) => {
            if (selected) {
                searchInput.style.borderColor = 'var(--success)';
                if (clearBtn) clearBtn.style.display = 'block';
            } else {
                searchInput.style.borderColor = '';
                if (clearBtn) clearBtn.style.display = 'none';
            }
        };

        const showResults = (query) => {
            dropdown.innerHTML = '';
            const q = query.toLowerCase().trim();
            if (!q) { dropdown.style.display = 'none'; return; }

            const results = state.users.filter(u =>
                (u.active !== false) && (
                    (u.name       || '').toLowerCase().includes(q) ||
                    (u.doc        || '').toLowerCase().includes(q) ||
                    (u.lockerCode || '').toLowerCase().includes(q) ||
                    (u.email      || '').toLowerCase().includes(q)
                )
            ).slice(0, 10);

            if (!results.length) {
                dropdown.innerHTML = `<div style="padding:0.7rem 1rem; color:var(--text-muted); font-size:0.85rem;">Sin resultados para "<strong>${query}</strong>"</div>`;
                dropdown.style.display = 'block';
                return;
            }

            const highlight = (text, q) => {
                if (!text) return '—';
                const idx = text.toLowerCase().indexOf(q);
                if (idx === -1) return text;
                return text.slice(0, idx) + `<mark style="background:#fef08a; border-radius:2px; padding:0 1px;">${text.slice(idx, idx + q.length)}</mark>` + text.slice(idx + q.length);
            };

            results.forEach(u => {
                const item = document.createElement('div');
                item.style.cssText = 'padding:0.6rem 1rem; cursor:pointer; border-bottom:1px solid var(--border-color); transition:background 0.1s;';
                item.innerHTML = `
                    <div style="display:flex; align-items:center; gap:0.6rem;">
                        <span style="font-weight:700; color:var(--primary); font-size:0.88rem; white-space:nowrap;">${highlight(u.lockerCode, q)}</span>
                        <span style="font-size:0.88rem; color:var(--text-main); font-weight:600;">${highlight(u.name, q)}</span>
                    </div>
                    <div style="font-size:0.78rem; color:var(--text-muted); margin-top:2px;">
                        ${u.doc ? 'Doc: ' + highlight(u.doc, q) + ' &nbsp;·&nbsp; ' : ''}${u.city || ''}
                    </div>`;
                item.addEventListener('mouseover', () => item.style.background = '#f1f5f9');
                item.addEventListener('mouseout',  () => item.style.background = '');
                item.addEventListener('mousedown', (e) => {
                    e.preventDefault();
                    searchInput.value = `${u.lockerCode} — ${u.name}`;
                    hiddenInput.value = u.lockerCode;
                    dropdown.style.display = 'none';
                    markSelected(true);
                });
                dropdown.appendChild(item);
            });

            const lastItem = dropdown.lastElementChild;
            if (lastItem) lastItem.style.borderBottom = 'none';
            dropdown.style.display = 'block';
        };

        // Evitar listeners duplicados al reinicializar
        if (searchInput._autocompleteReady) return;
        searchInput._autocompleteReady = true;

        searchInput.addEventListener('input', (e) => {
            hiddenInput.value = '';
            markSelected(false);
            showResults(e.target.value);
        });

        searchInput.addEventListener('focus', () => {
            if (searchInput.value && !hiddenInput.value) showResults(searchInput.value);
        });

        searchInput.addEventListener('blur', () => {
            setTimeout(() => { dropdown.style.display = 'none'; }, 180);
        });
    },

    clearLockerSearch: function() {
        const s = document.getElementById('prealert-locker-search');
        const h = document.getElementById('prealert-locker');
        const d = document.getElementById('prealert-locker-dropdown');
        const c = document.getElementById('prealert-locker-clear');
        if (s) { s.value = ''; s.style.borderColor = ''; s.focus(); }
        if (h) h.value = '';
        if (d) d.style.display = 'none';
        if (c) c.style.display = 'none';
    },

    renderLockersList: function(searchQuery = '') {
        const tbody = document.getElementById('table-lockers-body');
        tbody.innerHTML = '';

        // Reset checkboxes y bulk bar
        const selectAllChk = document.getElementById('chk-select-all-lockers');
        if (selectAllChk) { selectAllChk.checked = false; selectAllChk.indeterminate = false; }
        const bulkBar = document.getElementById('lockers-bulk-bar');
        if (bulkBar) bulkBar.style.display = 'none';

        // 1. Filtrar
        const query = (searchQuery || '').toLowerCase();
        let filtered = state.users.filter(u =>
            (u.name       || '').toLowerCase().includes(query) ||
            (u.email      || '').toLowerCase().includes(query) ||
            (u.lockerCode || '').toLowerCase().includes(query) ||
            (u.doc        || '').toLowerCase().includes(query)
        );

        // 2. Ordenar
        const col = lockersSort.col;
        const dir = lockersSort.dir === 'asc' ? 1 : -1;
        filtered.sort((a, b) => {
            const va = (a[col] || '').toString().toLowerCase();
            const vb = (b[col] || '').toString().toLowerCase();
            return va < vb ? -dir : va > vb ? dir : 0;
        });

        // 3. Actualizar indicadores de orden en cabeceras
        document.querySelectorAll('#table-lockers-head th[data-sort-col]').forEach(th => {
            const icon = th.querySelector('.sort-icon');
            if (!icon) return;
            if (th.dataset.sortCol === col) {
                icon.textContent = lockersSort.dir === 'asc' ? ' ↑' : ' ↓';
                icon.style.color = 'var(--primary)';
            } else {
                icon.textContent = ' ↕';
                icon.style.color = 'var(--text-muted)';
            }
        });

        const total = filtered.length;
        const paginationEl = document.getElementById('lockers-pagination');

        if (total === 0) {
            tbody.innerHTML = `<tr><td colspan="9" style="text-align:center; padding:2rem; color:var(--text-muted);">No se encontraron casilleros con el criterio de búsqueda.</td></tr>`;
            if (paginationEl) paginationEl.innerHTML = '';
            return;
        }

        // 4. Paginar
        const perPage = lockersPagination.perPage;
        const totalPages = Math.ceil(total / perPage);
        if (lockersPagination.page > totalPages) lockersPagination.page = totalPages;
        if (lockersPagination.page < 1) lockersPagination.page = 1;
        const start = (lockersPagination.page - 1) * perPage;
        const pageData = filtered.slice(start, start + perPage);

        // 5. Renderizar filas de la página actual
        const types = state.userTypes.length ? state.userTypes : DEFAULT_USER_TYPES;
        const typeColors = { cliente: '#6366f1', emprendedor: '#f97316', aliado: '#10b981', administrador: '#ef4444' };
        const isMasterView = state.agency && state.agency.slug === 'pakki';
        const thAgency = document.getElementById('th-locker-agency');
        if (thAgency) thAgency.style.display = isMasterView ? '' : 'none';

        pageData.forEach(u => {
            const currentType = u.userType || 'cliente';
            const typeColor = typeColors[currentType] || '#64748b';
            const isInactive = u.active === false;
            const agencyInfo = isMasterView
                ? (this._agencies || []).find(a => a.id === u.agencyId)
                : null;
            const agencyBadge = agencyInfo
                ? `<span style="font-size:0.72rem; font-weight:700; padding:1px 8px; border-radius:20px; background:${agencyInfo.primaryColor||'#6366f1'}22; color:${agencyInfo.primaryColor||'#6366f1'}; border:1px solid ${agencyInfo.primaryColor||'#6366f1'}44;">${agencyInfo.name}</span>`
                : '<span style="color:var(--text-muted);font-size:0.78rem;">—</span>';
            const tr = document.createElement('tr');
            if (isInactive) tr.style.cssText = 'opacity:0.45; background:#f8fafc;';
            tr.innerHTML = `
                <td style="text-align:center;">
                    <input type="checkbox" class="locker-chk" data-user-id="${u.id}"
                           onchange="app.updateLockersSelection()"
                           style="width:16px; height:16px; accent-color:var(--primary); cursor:pointer;">
                </td>
                <td>
                    <button onclick="app.openLockerModal('${u.id}')"
                            style="background:none; border:none; padding:0; cursor:pointer; color:var(--primary); font-weight:700; font-size:1.05rem; text-decoration:underline dotted; text-underline-offset:3px;"
                            title="Editar casillero">${u.lockerCode}</button>
                </td>
                <td>
                    <strong>${u.name}</strong>
                    ${u.clientType === 'corporativo' ? '<span style="margin-left:0.4rem; background:#ede9fe; color:#7c3aed; font-size:0.68rem; font-weight:700; padding:1px 7px; border-radius:20px; vertical-align:middle;">CORP</span>' : ''}
                </td>
                <td class="col-hide-500">${u.doc || '—'}</td>
                <td class="col-hide-700">${u.email}</td>
                <td class="col-hide-900">${u.phone || '—'}</td>
                <td class="col-hide-700">${u.city || '—'}</td>
                <td>
                    <select data-user-id="${u.id}" onchange="app.changeLockerType('${u.id}', this.value)"
                            style="font-size:0.82rem; padding:3px 8px; border-radius:20px; border:1.5px solid ${typeColor}; background:${typeColor}22; color:${typeColor}; font-weight:600; cursor:pointer; outline:none; appearance:auto;">
                        ${types.map(t => `<option value="${t.id}" ${t.id === currentType ? 'selected' : ''}>${t.label}</option>`).join('')}
                    </select>
                </td>
                <td class="col-hide-900">${u.dateCreated || '—'}</td>
                ${isMasterView ? `<td class="col-hide-700">${agencyBadge}</td>` : ''}
            `;
            tbody.appendChild(tr);
        });

        // 6. Renderizar paginador
        this.renderLockersPagination(total, totalPages, start, perPage);
    },

    sortLockers: function(th) {
        const col = th.dataset.sortCol;
        if (lockersSort.col === col) {
            lockersSort.dir = lockersSort.dir === 'asc' ? 'desc' : 'asc';
        } else {
            lockersSort.col = col;
            lockersSort.dir = 'asc';
        }
        lockersPagination.page = 1;
        this.renderLockersList(document.getElementById('search-lockers').value.trim());
    },

    setLockersPerPage: function(n) {
        lockersPagination.perPage = n;
        lockersPagination.page = 1;
        this.renderLockersList(document.getElementById('search-lockers').value.trim());
    },

    goToLockersPage: function(page) {
        const perPage = lockersPagination.perPage;
        const total = state.users.length;
        const totalPages = Math.ceil(total / perPage);
        if (page < 1 || page > totalPages) return;
        lockersPagination.page = page;
        this.renderLockersList(document.getElementById('search-lockers').value.trim());
        document.getElementById('tab-casillero-list').scrollIntoView({ behavior: 'smooth', block: 'start' });
    },

    renderLockersPagination: function(total, totalPages, start, perPage) {
        const container = document.getElementById('lockers-pagination');
        if (!container) return;
        if (totalPages <= 1) { container.innerHTML = `<span style="font-size:0.82rem; color:var(--text-muted);">${total} casillero${total !== 1 ? 's' : ''} en total</span>`; return; }

        const page = lockersPagination.page;
        const end  = Math.min(start + perPage, total);

        // Botones de páginas con elipsis
        let btns = '';
        for (let i = 1; i <= totalPages; i++) {
            const show = i === 1 || i === totalPages || (i >= page - 1 && i <= page + 1);
            const isEllipsisBefore = i === page - 2 && page - 2 > 1;
            const isEllipsisAfter  = i === page + 2 && page + 2 < totalPages;
            if (isEllipsisBefore || isEllipsisAfter) { btns += `<span style="color:var(--text-muted); padding:0 2px; font-size:0.85rem;">…</span>`; continue; }
            if (!show) continue;
            const active = i === page;
            btns += `<button onclick="app.goToLockersPage(${i})"
                style="min-width:30px; padding:4px 8px; border-radius:6px;
                       border:1px solid ${active ? 'var(--primary)' : 'var(--border-color)'};
                       background:${active ? 'var(--primary)' : 'white'};
                       color:${active ? 'white' : 'var(--text-main)'};
                       font-size:0.82rem; font-weight:${active ? '700' : '500'};
                       cursor:${active ? 'default' : 'pointer'};">${i}</button>`;
        }

        const btnStyle = (disabled) => `padding:4px 10px; border-radius:6px; border:1px solid var(--border-color); background:white; font-size:0.82rem; cursor:${disabled ? 'default' : 'pointer'}; opacity:${disabled ? '0.35' : '1'};`;

        container.innerHTML = `
            <span style="font-size:0.82rem; color:var(--text-muted);">
                Mostrando <strong>${start + 1}–${end}</strong> de <strong>${total}</strong> casilleros
            </span>
            <div style="display:flex; align-items:center; gap:0.35rem; flex-wrap:wrap;">
                <button onclick="app.goToLockersPage(1)" ${page<=1?'disabled':''} style="${btnStyle(page<=1)}" title="Primera">«</button>
                <button onclick="app.goToLockersPage(${page-1})" ${page<=1?'disabled':''} style="${btnStyle(page<=1)}" title="Anterior">‹</button>
                ${btns}
                <button onclick="app.goToLockersPage(${page+1})" ${page>=totalPages?'disabled':''} style="${btnStyle(page>=totalPages)}" title="Siguiente">›</button>
                <button onclick="app.goToLockersPage(${totalPages})" ${page>=totalPages?'disabled':''} style="${btnStyle(page>=totalPages)}" title="Última">»</button>
            </div>`;
    },

    updateLockersSelection: function() {
        const checked = document.querySelectorAll('.locker-chk:checked');
        const all     = document.querySelectorAll('.locker-chk');
        const bar     = document.getElementById('lockers-bulk-bar');
        const countEl = document.getElementById('lockers-selected-count');
        const selectAllChk = document.getElementById('chk-select-all-lockers');
        const n = checked.length;

        bar.style.display = n > 0 ? 'flex' : 'none';
        if (countEl) countEl.textContent = `${n} casillero${n !== 1 ? 's' : ''} seleccionado${n !== 1 ? 's' : ''}`;
        if (selectAllChk) {
            selectAllChk.checked = n === all.length && n > 0;
            selectAllChk.indeterminate = n > 0 && n < all.length;
        }

        // Populate bulk type select if empty
        const bulkSel = document.getElementById('bulk-type-select');
        if (bulkSel && bulkSel.options.length <= 1) {
            const types = state.userTypes.length ? state.userTypes : DEFAULT_USER_TYPES;
            types.forEach(t => {
                const opt = document.createElement('option');
                opt.value = t.id;
                opt.textContent = t.label;
                bulkSel.appendChild(opt);
            });
        }
    },

    selectAllLockers: function(checked) {
        document.querySelectorAll('.locker-chk').forEach(c => c.checked = checked);
        this.updateLockersSelection();
    },

    clearLockersSelection: function() {
        document.querySelectorAll('.locker-chk').forEach(c => c.checked = false);
        const selectAllChk = document.getElementById('chk-select-all-lockers');
        if (selectAllChk) { selectAllChk.checked = false; selectAllChk.indeterminate = false; }
        document.getElementById('lockers-bulk-bar').style.display = 'none';
    },

    changeLockerType: async function(userId, newType) {
        if (!newType) return;
        if (useSupabase) {
            const { error } = await supabaseClient.from('users').update({ userType: newType }).eq('id', userId);
            if (error) { this.showAlert(`Error al actualizar: ${error.message}`, 'danger'); return; }
        } else {
            const u = state.users.find(u => u.id === userId);
            if (u) u.userType = newType;
            saveStateLocal();
        }
        // Update in local state without full reload
        const u = state.users.find(u => u.id === userId);
        if (u) u.userType = newType;
        // Re-color the select that just changed
        const sel = document.querySelector(`select[data-user-id="${userId}"]`);
        const typeColors = { cliente: '#6366f1', emprendedor: '#f97316', aliado: '#10b981', administrador: '#ef4444' };
        const c = typeColors[newType] || '#64748b';
        if (sel) { sel.style.borderColor = c; sel.style.background = c + '22'; sel.style.color = c; }
        this.showAlert('Tipo de usuario actualizado.', 'success');
    },

    applyBulkLockerType: async function() {
        const selected = [...document.querySelectorAll('.locker-chk:checked')].map(c => c.dataset.userId);
        const newType  = document.getElementById('bulk-type-select').value;
        if (!selected.length) { this.showAlert('Selecciona al menos un casillero.', 'warning'); return; }
        if (!newType) { this.showAlert('Selecciona un tipo de usuario para aplicar.', 'warning'); return; }
        const typeName = ((state.userTypes.length ? state.userTypes : DEFAULT_USER_TYPES).find(t => t.id === newType) || {}).label || newType;
        if (!confirm(`¿Asignar el tipo "${typeName}" a ${selected.length} casillero(s)?`)) return;
        if (useSupabase) {
            const { error } = await supabaseClient.from('users').update({ userType: newType }).in('id', selected);
            if (error) { this.showAlert(`Error: ${error.message}`, 'danger'); return; }
            selected.forEach(id => { const u = state.users.find(u => u.id === id); if (u) u.userType = newType; });
        } else {
            selected.forEach(id => { const u = state.users.find(u => u.id === id); if (u) u.userType = newType; });
            saveStateLocal();
        }
        this.renderLockersList(document.getElementById('search-lockers').value.trim());
        this.showAlert(`Tipo "${typeName}" asignado a ${selected.length} casillero(s) exitosamente.`, 'success');
    },

    // ── Modal Editar / Inactivar Casillero ─────────────────────────────
    openLockerModal: function(userId) {
        const u = state.users.find(u => u.id === userId);
        if (!u) return;

        document.getElementById('edit-locker-id').value = u.id;
        document.getElementById('edit-locker-code-label').textContent = u.lockerCode || '—';
        document.getElementById('edit-locker-date-label').textContent = u.dateCreated || '—';
        document.getElementById('edit-locker-name').value    = u.name    || '';
        document.getElementById('edit-locker-doc').value     = u.doc     || '';
        document.getElementById('edit-locker-email').value   = u.email   || '';
        document.getElementById('edit-locker-phone').value   = u.phone   || '';
        document.getElementById('edit-locker-city').value    = u.city    || '';
        document.getElementById('edit-locker-address').value = u.address || '';

        // Tipo de usuario
        const types = state.userTypes.length ? state.userTypes : DEFAULT_USER_TYPES;
        const typeSelect = document.getElementById('edit-locker-type');
        typeSelect.innerHTML = types.map(t =>
            `<option value="${t.id}" ${t.id === (u.userType || 'cliente') ? 'selected' : ''}>${t.label}</option>`
        ).join('');

        // Acceso corporativo (cotizador)
        document.getElementById('edit-locker-client-type').checked = (u.clientType === 'corporativo');

        // Estado activo / inactivo
        const isActive = u.active !== false;
        const statusLabel = document.getElementById('edit-locker-status-label');
        statusLabel.innerHTML = isActive
            ? `<span style="background:#dcfce7; color:#16a34a; border-radius:20px; padding:2px 10px; font-size:0.78rem; font-weight:600;">Activo</span>`
            : `<span style="background:#fee2e2; color:#dc2626; border-radius:20px; padding:2px 10px; font-size:0.78rem; font-weight:600;">Inactivo</span>`;

        const btnToggle = document.getElementById('btn-inactivate-locker');
        if (isActive) {
            btnToggle.textContent = 'Inactivar casillero';
            btnToggle.style.background = '#fef2f2';
            btnToggle.style.color = '#dc2626';
            btnToggle.style.borderColor = '#fca5a5';
        } else {
            btnToggle.textContent = 'Reactivar casillero';
            btnToggle.style.background = '#f0fdf4';
            btnToggle.style.color = '#16a34a';
            btnToggle.style.borderColor = '#86efac';
        }

        // Selector de agencia (solo para Pakki master)
        const agencyRow = document.getElementById('edit-locker-agency-row');
        const agencySelect = document.getElementById('edit-locker-agency');
        if (agencyRow && state.agency && state.agency.slug === 'pakki') {
            agencyRow.style.display = '';
            const agencies = this._agencies && this._agencies.length ? this._agencies : [];
            if (!agencies.length && useSupabase) {
                supabaseClient.from('agencies').select('id,name,slug').then(({ data }) => {
                    if (data) {
                        this._agencies = data;
                        agencySelect.innerHTML = `<option value="">— Sin agencia —</option>` +
                            data.map(a => `<option value="${a.id}" ${a.id === u.agencyId ? 'selected' : ''}>${a.name}</option>`).join('');
                    }
                });
            } else {
                agencySelect.innerHTML = `<option value="">— Sin agencia —</option>` +
                    agencies.map(a => `<option value="${a.id}" ${a.id === u.agencyId ? 'selected' : ''}>${a.name}</option>`).join('');
            }
        } else if (agencyRow) {
            agencyRow.style.display = 'none';
        }

        // Limpiar mensaje
        const msg = document.getElementById('edit-locker-msg');
        msg.style.display = 'none';

        document.getElementById('modal-edit-locker').classList.add('active');
    },

    handleSaveLockerEdit: async function() {
        const userId  = document.getElementById('edit-locker-id').value;
        const name    = document.getElementById('edit-locker-name').value.trim();
        const email   = document.getElementById('edit-locker-email').value.trim();
        const doc     = document.getElementById('edit-locker-doc').value.trim();
        const phone   = document.getElementById('edit-locker-phone').value.trim();
        const city    = document.getElementById('edit-locker-city').value.trim();
        const address = document.getElementById('edit-locker-address').value.trim();
        const userType  = document.getElementById('edit-locker-type').value;
        const clientType = document.getElementById('edit-locker-client-type').checked ? 'corporativo' : 'natural';

        const showMsg = (text, type) => {
            const el = document.getElementById('edit-locker-msg');
            el.textContent = text;
            el.style.display = 'block';
            el.style.background = type === 'success' ? '#dcfce7' : '#fee2e2';
            el.style.color = type === 'success' ? '#16a34a' : '#dc2626';
        };

        if (!name || !email) { showMsg('Nombre y correo son obligatorios.', 'error'); return; }

        const updates = { name, email, doc, phone, city, address, userType, clientType };

        // Agencia (solo Pakki master)
        const agencyRow = document.getElementById('edit-locker-agency-row');
        if (agencyRow && agencyRow.style.display !== 'none') {
            const selectedAgency = document.getElementById('edit-locker-agency').value;
            updates.agencyId = selectedAgency || null;
        }

        if (useSupabase) {
            const { error } = await supabaseClient.from('users').update(updates).eq('id', userId);
            if (error) { showMsg(`Error al guardar: ${error.message}`, 'error'); return; }
        } else {
            const u = state.users.find(u => u.id === userId);
            if (u) Object.assign(u, updates);
            saveStateLocal();
        }

        const u = state.users.find(u => u.id === userId);
        if (u) Object.assign(u, updates);

        this.closeModal('modal-edit-locker');
        this.renderLockersList(document.getElementById('search-lockers').value.trim());
        this.showAlert('Datos del casillero actualizados correctamente.', 'success');
    },

    handleToggleLockerActive: async function() {
        const userId = document.getElementById('edit-locker-id').value;
        const u = state.users.find(u => u.id === userId);
        if (!u) return;

        const isActive = u.active !== false;
        const newActive = !isActive;
        const accion = newActive ? 'reactivar' : 'inactivar';
        if (!confirm(`¿Deseas ${accion} el casillero ${u.lockerCode}?`)) return;

        if (useSupabase) {
            const { error } = await supabaseClient.from('users').update({ active: newActive }).eq('id', userId);
            if (error) { this.showAlert(`Error: ${error.message}`, 'danger'); return; }
        } else {
            u.active = newActive;
            saveStateLocal();
        }

        u.active = newActive;
        this.closeModal('modal-edit-locker');
        this.renderLockersList(document.getElementById('search-lockers').value.trim());
        this.showAlert(`Casillero ${u.lockerCode} ${newActive ? 'reactivado' : 'inactivado'} correctamente.`, newActive ? 'success' : 'warning');
    },

    renderPrealertsList: function() {
        const tbody = document.getElementById('table-prealerts-body');
        if (!tbody) return;
        tbody.innerHTML = '';

        // 1. Filtrar por estado y búsqueda de texto
        const filterVal = (document.getElementById('filter-prealert-status') || {}).value || 'all';
        const searchQ   = ((document.getElementById('search-prealerts') || {}).value || '').toLowerCase().trim();

        let filtered = state.prealerts.map(p => {
            const user = state.users.find(u => u.lockerCode === p.lockerCode);
            return { ...p, userName: user ? user.name : '' };
        }).filter(p => {
            const matchStatus = filterVal === 'all' || p.status === filterVal;
            const matchSearch = !searchQ ||
                (p.lockerCode  || '').toLowerCase().includes(searchQ) ||
                (p.tracking    || '').toLowerCase().includes(searchQ) ||
                (p.userName    || '').toLowerCase().includes(searchQ) ||
                (p.store       || '').toLowerCase().includes(searchQ);
            return matchStatus && matchSearch;
        });

        // 2. Ordenar
        const col = prealartsSort.col;
        const dir = prealartsSort.dir === 'asc' ? 1 : -1;
        filtered.sort((a, b) => {
            const va = (a[col] != null ? String(a[col]) : '').toLowerCase();
            const vb = (b[col] != null ? String(b[col]) : '').toLowerCase();
            return va < vb ? -dir : va > vb ? dir : 0;
        });

        // 3. Actualizar íconos de orden
        document.querySelectorAll('#table-prealerts-head th[data-sort-col]').forEach(th => {
            const icon = th.querySelector('.sort-icon');
            if (!icon) return;
            if (th.dataset.sortCol === col) {
                icon.textContent = prealartsSort.dir === 'asc' ? ' ↑' : ' ↓';
                icon.style.color = 'var(--primary)';
            } else {
                icon.textContent = ' ↕';
                icon.style.color = 'var(--text-muted)';
            }
        });

        const total = filtered.length;
        const paginationEl = document.getElementById('prealerts-pagination');

        if (total === 0) {
            tbody.innerHTML = `<tr><td colspan="12" style="text-align:center; padding:2rem; color:var(--text-muted);">No hay prealertas en esta categoría.</td></tr>`;
            if (paginationEl) paginationEl.innerHTML = '';
            return;
        }

        // 4. Paginar
        const perPage = prealertsPagination.perPage;
        const totalPages = Math.ceil(total / perPage);
        if (prealertsPagination.page > totalPages) prealertsPagination.page = totalPages;
        if (prealertsPagination.page < 1) prealertsPagination.page = 1;
        const start = (prealertsPagination.page - 1) * perPage;
        const pageData = filtered.slice(start, start + perPage);

        // 5. Renderizar filas
        pageData.forEach(pre => {
            const statusBadge = pre.status === 'Pendiente' ? 'badge-warning' : 'badge-success';
            const fileLink = (pre.invoiceFileUrl || pre.invoiceFileName)
                ? `<a href="#" onclick="openPrealertFile('${pre.id}');return false;" style="color:var(--primary); font-weight:600; white-space:nowrap;">📎 Ver</a>`
                : `<span style="color:var(--text-muted); font-size:0.78rem;">—</span>`;
            const shippingColor = pre.shippingType === 'Corporativo' ? 'var(--secondary)' : 'var(--primary)';

            const shortId = '#' + String(pre.id || '').slice(-6).toUpperCase();
            const tr = document.createElement('tr');
            tr.innerHTML = `
                <td class="col-hide-700 cell-nowrap" style="color:var(--text-muted); font-family:monospace; font-size:0.78rem;">${shortId}</td>
                <td class="col-hide-500 cell-nowrap" style="color:var(--text-muted);">${pre.dateCreated || '—'}</td>
                <td class="cell-nowrap"><strong style="color:var(--primary);">${pre.lockerCode}</strong></td>
                <td style="font-weight:600;">${pre.userName || '—'}</td>
                <td class="cell-tracking" title="${pre.tracking}">${pre.tracking}</td>
                <td class="col-hide-700">${pre.store || '—'}</td>
                <td class="col-hide-900">${pre.carrier || '—'}</td>
                <td class="col-hide-700 cell-nowrap">$${parseFloat(pre.value||0).toFixed(2)}</td>
                <td class="col-hide-700">${pre.deliveryCity || '—'}</td>
                <td class="col-hide-900 cell-nowrap" style="color:${shippingColor}; font-weight:600;">${pre.shippingType || '—'}</td>
                <td><span class="badge ${statusBadge}">${pre.status}</span></td>
                <td class="col-hide-900">${fileLink}</td>
            `;
            tbody.appendChild(tr);
        });

        // 6. Paginador
        this.renderPrealertsPagination(total, totalPages, start, perPage);
    },

    sortPrealerts: function(th) {
        const col = th.dataset.sortCol;
        if (prealartsSort.col === col) {
            prealartsSort.dir = prealartsSort.dir === 'asc' ? 'desc' : 'asc';
        } else {
            prealartsSort.col = col;
            prealartsSort.dir = 'asc';
        }
        prealertsPagination.page = 1;
        this.renderPrealertsList();
    },

    setPrealartsPerPage: function(n) {
        prealertsPagination.perPage = n;
        prealertsPagination.page = 1;
        this.renderPrealertsList();
    },

    goToPrealartsPage: function(page) {
        const total = state.prealerts.length;
        const totalPages = Math.ceil(total / prealertsPagination.perPage) || 1;
        if (page < 1 || page > totalPages) return;
        prealertsPagination.page = page;
        this.renderPrealertsList();
        document.getElementById('tab-prealertas').scrollIntoView({ behavior: 'smooth', block: 'start' });
    },

    renderPrealertsPagination: function(total, totalPages, start, perPage) {
        const container = document.getElementById('prealerts-pagination');
        if (!container) return;
        if (totalPages <= 1) {
            container.innerHTML = `<span style="font-size:0.82rem; color:var(--text-muted);">${total} prealerta${total !== 1 ? 's' : ''} en total</span>`;
            return;
        }
        const page = prealertsPagination.page;
        const end  = Math.min(start + perPage, total);
        let btns = '';
        for (let i = 1; i <= totalPages; i++) {
            const show = i === 1 || i === totalPages || (i >= page - 1 && i <= page + 1);
            if (i === page - 2 && page - 2 > 1) { btns += `<span style="color:var(--text-muted);padding:0 2px;font-size:0.85rem;">…</span>`; continue; }
            if (i === page + 2 && page + 2 < totalPages) { btns += `<span style="color:var(--text-muted);padding:0 2px;font-size:0.85rem;">…</span>`; continue; }
            if (!show) continue;
            const active = i === page;
            btns += `<button onclick="app.goToPrealartsPage(${i})" style="min-width:30px;padding:4px 8px;border-radius:6px;border:1px solid ${active?'var(--primary)':'var(--border-color)'};background:${active?'var(--primary)':'white'};color:${active?'white':'var(--text-main)'};font-size:0.82rem;font-weight:${active?700:500};cursor:${active?'default':'pointer'};">${i}</button>`;
        }
        const bs = (d) => `padding:4px 10px;border-radius:6px;border:1px solid var(--border-color);background:white;font-size:0.82rem;cursor:${d?'default':'pointer'};opacity:${d?'0.35':'1'};`;
        container.innerHTML = `
            <span style="font-size:0.82rem;color:var(--text-muted);">Mostrando <strong>${start+1}–${end}</strong> de <strong>${total}</strong></span>
            <div style="display:flex;align-items:center;gap:0.35rem;flex-wrap:wrap;">
                <button onclick="app.goToPrealartsPage(1)" ${page<=1?'disabled':''} style="${bs(page<=1)}" title="Primera">«</button>
                <button onclick="app.goToPrealartsPage(${page-1})" ${page<=1?'disabled':''} style="${bs(page<=1)}" title="Anterior">‹</button>
                ${btns}
                <button onclick="app.goToPrealartsPage(${page+1})" ${page>=totalPages?'disabled':''} style="${bs(page>=totalPages)}" title="Siguiente">›</button>
                <button onclick="app.goToPrealartsPage(${totalPages})" ${page>=totalPages?'disabled':''} style="${bs(page>=totalPages)}" title="Última">»</button>
            </div>`;
    },

    openNewPrealertModal: function() {
        document.getElementById('form-register-prealert').reset();
        this.clearLockerSearch();
        toggleCarrierOther('prealert-carrier', 'prealert-carrier-other');
        const msg = document.getElementById('new-prealert-msg');
        if (msg) msg.style.display = 'none';
        this.initLockerAutocomplete();
        document.getElementById('modal-new-prealert').classList.add('active');
    },

    closeNewPrealertModal: function() {
        document.getElementById('modal-new-prealert').classList.remove('active');
    },

    initPackagesSearch: function() {
        const searchInput = document.getElementById('search-packages');
        const hiddenInput = document.getElementById('search-packages-locker');
        const dropdown    = document.getElementById('search-packages-dropdown');
        const clearBtn    = document.getElementById('search-packages-clear');
        if (!searchInput || searchInput._pkgSearchReady) return;
        searchInput._pkgSearchReady = true;

        const markSelected = (yes) => {
            searchInput.style.borderColor = yes ? 'var(--success)' : '';
            if (clearBtn) clearBtn.style.display = yes ? 'block' : 'none';
        };

        const highlight = (text, q) => {
            if (!text) return '—';
            const idx = text.toLowerCase().indexOf(q);
            if (idx === -1) return text;
            return text.slice(0, idx) +
                `<mark style="background:#fef08a;border-radius:2px;padding:0 1px;">${text.slice(idx, idx + q.length)}</mark>` +
                text.slice(idx + q.length);
        };

        const showResults = (query) => {
            dropdown.innerHTML = '';
            const q = query.toLowerCase().trim();
            if (!q) { dropdown.style.display = 'none'; return; }

            const results = state.users.filter(u =>
                (u.active !== false) && (
                    (u.name       || '').toLowerCase().includes(q) ||
                    (u.doc        || '').toLowerCase().includes(q) ||
                    (u.lockerCode || '').toLowerCase().includes(q) ||
                    (u.email      || '').toLowerCase().includes(q)
                )
            ).slice(0, 10);

            if (!results.length) {
                // Sin usuario → búsqueda libre (tracking / descripción)
                dropdown.innerHTML = `<div style="padding:0.65rem 1rem; color:var(--text-muted); font-size:0.82rem;">
                    Buscando "<strong>${query}</strong>" en trackings y descripciones…
                    <br><span style="font-size:0.75rem;">Presiona Enter o espera para filtrar.</span></div>`;
                dropdown.style.display = 'block';
                return;
            }

            results.forEach(u => {
                const pkgCount = state.packages.filter(p => p.lockerCode === u.lockerCode).length;
                const item = document.createElement('div');
                item.style.cssText = 'padding:0.55rem 1rem; cursor:pointer; border-bottom:1px solid var(--border-color); transition:background 0.1s;';
                item.innerHTML = `
                    <div style="display:flex; align-items:center; gap:0.6rem;">
                        <span style="font-weight:700; color:var(--primary); font-size:0.85rem; white-space:nowrap;">${highlight(u.lockerCode, q)}</span>
                        <span style="font-size:0.85rem; color:var(--text-main); font-weight:600;">${highlight(u.name, q)}</span>
                        <span style="margin-left:auto; font-size:0.75rem; color:var(--text-muted); white-space:nowrap;">${pkgCount} paquete${pkgCount !== 1 ? 's' : ''}</span>
                    </div>
                    <div style="font-size:0.75rem; color:var(--text-muted); margin-top:1px;">
                        ${u.doc ? 'Doc: ' + highlight(u.doc, q) + '  ·  ' : ''}${u.city || ''}
                    </div>`;
                item.addEventListener('mouseover', () => item.style.background = '#f1f5f9');
                item.addEventListener('mouseout',  () => item.style.background = '');
                item.addEventListener('mousedown', (e) => {
                    e.preventDefault();
                    searchInput.value = `${u.lockerCode} — ${u.name}`;
                    hiddenInput.value = u.lockerCode;
                    dropdown.style.display = 'none';
                    markSelected(true);
                    this.renderPackagesList();
                });
                dropdown.appendChild(item);
            });
            if (dropdown.lastElementChild) dropdown.lastElementChild.style.borderBottom = 'none';
            dropdown.style.display = 'block';
        };

        searchInput.addEventListener('input', (e) => {
            hiddenInput.value = '';
            markSelected(false);
            showResults(e.target.value);
            this.renderPackagesList();
        });
        searchInput.addEventListener('focus', () => {
            if (searchInput.value && !hiddenInput.value) showResults(searchInput.value);
        });
        searchInput.addEventListener('blur', () => {
            setTimeout(() => { dropdown.style.display = 'none'; }, 180);
        });
    },

    clearPackagesSearch: function() {
        const s = document.getElementById('search-packages');
        const h = document.getElementById('search-packages-locker');
        const d = document.getElementById('search-packages-dropdown');
        const c = document.getElementById('search-packages-clear');
        if (s) { s.value = ''; s.style.borderColor = ''; }
        if (h) h.value = '';
        if (d) d.style.display = 'none';
        if (c) c.style.display = 'none';
        this.renderPackagesList();
    },

    renderPackagesList: function() {
        const tbody = document.getElementById('table-packages-body');
        tbody.innerHTML = '';

        const lockerFilter = (document.getElementById('search-packages-locker') || {}).value || '';
        const searchVal    = (document.getElementById('search-packages') || {}).value.trim().toLowerCase();
        const statusVal    = document.getElementById('filter-packages-status').value;

        const filtered = state.packages.filter(pkg => {
            let matchesSearch;
            if (lockerFilter) {
                matchesSearch = pkg.lockerCode === lockerFilter;
            } else {
                const user = state.users.find(u => u.lockerCode === pkg.lockerCode);
                const userName = (user ? user.name : '').toLowerCase();
                matchesSearch = !searchVal ||
                    (pkg.tracking     || '').toLowerCase().includes(searchVal) ||
                    (pkg.lockerCode   || '').toLowerCase().includes(searchVal) ||
                    (pkg.description  || '').toLowerCase().includes(searchVal) ||
                    userName.includes(searchVal);
            }
            const matchesStatus = statusVal === 'all' || pkg.status === statusVal;
            return matchesSearch && matchesStatus;
        });

        if (filtered.length === 0) {
            tbody.innerHTML = `<tr><td colspan="12" style="text-align:center; padding:2rem; color:var(--text-muted);">No se encontraron paquetes registrados.</td></tr>`;
            this.updateBulkBar();
            return;
        }

        // Entregados al final
        filtered.sort((a, b) => (a.status === 'Entregado' ? 1 : 0) - (b.status === 'Entregado' ? 1 : 0));

        filtered.forEach(pkg => {
            const calc = this.calculatePackageInvoicing(pkg);
            const user = state.users.find(u => u.lockerCode === pkg.lockerCode);
            const userName = user ? user.name : '—';

            let badgeClass = 'badge-neutral';
            if (pkg.status === 'En Bodega Miami')          badgeClass = 'badge-warning';
            if (pkg.status === 'En Tránsito a Colombia')   badgeClass = 'badge-info';
            if (pkg.status === 'En Bodega Bogotá')         badgeClass = 'badge-bodega-bog';
            if (pkg.status === 'Nacionalización')           badgeClass = 'badge-danger';
            if (pkg.status === 'Listo para Entrega')        badgeClass = 'badge-success';
            if (pkg.status === 'Entregado')                 badgeClass = 'badge-success';

            const dims = (pkg.lengthIn && pkg.widthIn && pkg.heightIn)
                ? `${pkg.lengthIn}×${pkg.widthIn}×${pkg.heightIn}`
                : '—';

            const tr = document.createElement('tr');
            tr.innerHTML = `
                <td style="text-align:center;">
                    <input type="checkbox" class="pkg-checkbox" data-id="${pkg.id}" style="cursor:pointer;" onchange="app.updateBulkBar()">
                </td>
                <td class="col-hide-900 cell-nowrap" style="color:var(--text-muted);">${pkg.dateReceived || '—'}</td>
                <td class="cell-nowrap"><strong style="color:var(--primary);">${pkg.lockerCode}</strong></td>
                <td style="font-weight:600;">${userName}</td>
                <td>
                    <div class="cell-tracking" title="${pkg.tracking}">${pkg.tracking}</div>
                    <div style="font-size:0.72rem; color:var(--text-muted); margin-top:1px;">${pkg.carrier}</div>
                </td>
                <td class="col-hide-700 cell-nowrap">${pkg.weightLbs} lbs</td>
                <td class="col-hide-900 cell-nowrap">${dims}</td>
                <td class="col-hide-900 cell-nowrap">${calc.volWeight} lbs</td>
                <td class="col-hide-700 cell-nowrap"><strong style="color:var(--secondary);">${calc.chargeableWeight} lbs</strong></td>
                <td class="col-hide-700 cell-nowrap">$${pkg.value.toFixed(2)}</td>
                <td>
                    <span class="badge ${badgeClass}" style="white-space:nowrap; font-size:0.72rem;">${pkg.status}</span>
                    <br>${app._paymentBadge(pkg.paymentStatus)}
                </td>
                <td>
                    <div style="display:flex; gap:0.25rem;">
                        <button class="btn btn-secondary btn-sm" onclick="app.openChangeStatusModal('${pkg.id}')" title="Cambiar Estado">⚙️</button>
                        <button class="btn btn-primary btn-sm" onclick="app.viewInvoiceDetail('${pkg.id}')" title="Ver Prefactura">💵</button>
                        <button class="btn btn-secondary btn-sm" onclick="app.openPaymentModal('${pkg.id}')" title="Registrar Pago">💳</button>
                    </div>
                </td>
            `;
            tbody.appendChild(tr);
        });

        // Wire up select-all checkbox
        const selectAll = document.getElementById('select-all-packages');
        if (selectAll) {
            selectAll.checked = false;
            selectAll.onchange = () => {
                document.querySelectorAll('.pkg-checkbox').forEach(cb => cb.checked = selectAll.checked);
                this.updateBulkBar();
            };
        }
        this.updateBulkBar();
    },

    updateBulkBar: function() {
        const checked = document.querySelectorAll('.pkg-checkbox:checked');
        const bar = document.getElementById('bulk-action-bar');
        const countEl = document.getElementById('bulk-selected-count');
        if (!bar) return;
        if (checked.length > 0) {
            bar.style.display = 'flex';
            countEl.textContent = `${checked.length} paquete${checked.length > 1 ? 's' : ''} seleccionado${checked.length > 1 ? 's' : ''}`;
        } else {
            bar.style.display = 'none';
            document.getElementById('bulk-status-select').value = '';
        }
    },

    clearBulkSelection: function() {
        document.querySelectorAll('.pkg-checkbox').forEach(cb => cb.checked = false);
        const selectAll = document.getElementById('select-all-packages');
        if (selectAll) selectAll.checked = false;
        this.updateBulkBar();
    },

    handleBulkStatusChange: async function() {
        const newStatus = document.getElementById('bulk-status-select').value;
        if (!newStatus) {
            this.showAlert('Selecciona un estado antes de aplicar.', 'warning');
            return;
        }
        const checked = document.querySelectorAll('.pkg-checkbox:checked');
        if (checked.length === 0) return;

        const ids = Array.from(checked).map(cb => cb.dataset.id);

        if (useSupabase) {
            for (const id of ids) {
                await supabaseClient.from('packages').update({ status: newStatus }).eq('id', id);
            }
            ids.forEach(id => { const pkg = state.packages.find(p => p.id === id); if (pkg) pkg.status = newStatus; });
        } else {
            ids.forEach(id => {
                const pkg = state.packages.find(p => p.id === id);
                if (pkg) pkg.status = newStatus;
            });
            saveStateLocal();
        }

        this.showAlert(`Estado actualizado a <strong>${newStatus}</strong> en ${ids.length} paquete${ids.length > 1 ? 's' : ''}.`, 'success');
        ids.forEach(id => { const _bp = state.packages.find(p => p.id === id); if (_bp) { const _bu = (state.users || []).find(u => u.lockerCode === _bp.lockerCode); if (_bu && _bu.email) sendEmail({ tipo: 'estado', email: _bu.email, nombre: _bu.name, tracking: _bp.tracking, description: _bp.description, weight: _bp.weightLbs, status: newStatus }); } });
        this.clearBulkSelection();
        this.renderPackagesList();
        this.renderMetrics();
    },

    renderPendingPrealertsList: function() {
        const tbody = document.getElementById('table-pending-prealerts-body');
        const countEl = document.getElementById('pending-prealerts-count');
        if (!tbody) return;

        const searchQ = ((document.getElementById('search-pending-prealerts') || {}).value || '').toLowerCase().trim();

        let pending = (state.prealerts || []).filter(p => {
            if (p.status !== 'Pendiente') return false;
            if (!searchQ) return true;
            const user = (state.users || []).find(u => u.lockerCode === p.lockerCode);
            return (p.lockerCode || '').toLowerCase().includes(searchQ) ||
                   (p.tracking  || '').toLowerCase().includes(searchQ) ||
                   (user ? user.name.toLowerCase() : '').includes(searchQ) ||
                   (p.store     || '').toLowerCase().includes(searchQ);
        });

        countEl.textContent = `${pending.length} pendiente${pending.length !== 1 ? 's' : ''}`;

        if (pending.length === 0) {
            tbody.innerHTML = `<tr><td colspan="10" style="text-align:center; color:var(--text-muted); padding:1rem;">No hay prealertas pendientes de recepción.</td></tr>`;
            return;
        }

        tbody.innerHTML = '';
        pending.forEach(pre => {
            const user = (state.users || []).find(u => u.lockerCode === pre.lockerCode);
            const clientName = user ? user.name : '—';
            const fileLink = (pre.invoiceFileUrl || pre.invoiceFileName)
                ? `<a href="#" onclick="openPrealertFile('${pre.id}');return false;" title="${pre.invoiceFileName || 'Ver soporte'}" style="color:var(--primary);">📎 Ver</a>`
                : '—';
            const tr = document.createElement('tr');
            tr.innerHTML = `
                <td><strong style="color:var(--primary);">${pre.lockerCode}</strong></td>
                <td style="font-size:0.85rem;">${clientName}</td>
                <td style="font-family:monospace; font-size:0.8rem;">${pre.tracking}</td>
                <td style="font-size:0.85rem;">${pre.store || '—'}</td>
                <td>${pre.carrier || '—'}</td>
                <td style="font-size:0.85rem;">${pre.description}</td>
                <td>$${parseFloat(pre.value || 0).toFixed(2)}</td>
                <td style="font-size:0.85rem;">${pre.deliveryCity || '—'}</td>
                <td>${fileLink}</td>
                <td style="white-space:nowrap; display:flex; gap:0.4rem;">
                    <button class="btn btn-primary btn-sm" onclick="app.loadPrealertIntoCheckin('${pre.id}')">
                        ✏️ Confirmar
                    </button>
                    <button class="btn btn-danger btn-sm" onclick="app.openAnularPrealert('${pre.id}')">
                        🚫 Anular
                    </button>
                </td>
            `;
            tbody.appendChild(tr);
        });
    },

    loadPrealertIntoCheckin: function(preId) {
        const pre = (state.prealerts || []).find(p => p.id === preId);
        if (!pre) return;

        const user = (state.users || []).find(u => u.lockerCode === pre.lockerCode);

        // Fill identification banner
        document.getElementById('mci-prealert-id').value = pre.id;
        document.getElementById('mci-locker-display').textContent = pre.lockerCode;
        document.getElementById('mci-client-display').textContent = user ? user.name : '—';

        // Fill prealert fields
        document.getElementById('mci-tracking').value = pre.tracking || '';
        document.getElementById('mci-store').value = pre.store || '';
        document.getElementById('mci-value').value = pre.value || '';
        document.getElementById('mci-desc').value = pre.description || '';
        document.getElementById('mci-city').value = pre.deliveryCity || '';

        // Carrier
        const knownCarriers = ['Amazon Log', 'UPS', 'FedEx', 'USPS', 'DHL'];
        const carrierVal = pre.carrier || '';
        const mciCarrier = document.getElementById('mci-carrier');
        const mciCarrierOther = document.getElementById('mci-carrier-other');
        if (knownCarriers.includes(carrierVal)) {
            mciCarrier.value = carrierVal;
            mciCarrierOther.style.display = 'none';
            mciCarrierOther.required = false;
            mciCarrierOther.value = '';
        } else if (carrierVal) {
            mciCarrier.value = 'Otro';
            mciCarrierOther.style.display = 'block';
            mciCarrierOther.required = true;
            mciCarrierOther.value = carrierVal;
        } else {
            mciCarrier.value = '';
            mciCarrierOther.style.display = 'none';
            mciCarrierOther.required = false;
        }

        // Existing file
        const fileCurrentDiv = document.getElementById('mci-file-current');
        if (pre.invoiceFileUrl || pre.invoiceFileName) {
            fileCurrentDiv.innerHTML = `<a href="#" onclick="openPrealertFile('${pre.id}');return false;" style="color:var(--primary); font-weight:600;">📎 ${pre.invoiceFileName || 'Ver soporte actual'}</a>`;
        } else {
            fileCurrentDiv.textContent = 'Sin soporte adjunto';
        }
        document.getElementById('mci-file').value = '';

        // Pre-fill weight from prealert; clear dimensions (to be measured at warehouse)
        document.getElementById('mci-weight').value = pre.weightLbs || '';
        ['mci-length', 'mci-width', 'mci-height'].forEach(id => {
            document.getElementById(id).value = '';
        });

        this.openModal('modal-checkin-confirm');
        // Focus weight if empty, otherwise focus the confirm button
        setTimeout(() => {
            const wField = document.getElementById('mci-weight');
            if (!wField.value) wField.focus();
        }, 200);
    },

    _checkinProcessing: false,
    handleCheckinConfirm: async function() {
        if (this._checkinProcessing) return;
        this._checkinProcessing = true;
        const submitBtn = document.querySelector('#form-checkin-modal button[type="submit"]');
        if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = 'Registrando…'; }

        const preId = document.getElementById('mci-prealert-id').value;
        const pre = (state.prealerts || []).find(p => p.id === preId);
        if (!pre) {
            this.showAlert('No se encontró la prealerta. Recarga la página.', 'danger');
            this._checkinProcessing = false;
            if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = '✔ Registrar en Bodega'; }
            return;
        }

        const tracking = document.getElementById('mci-tracking').value.trim();
        const store = document.getElementById('mci-store').value.trim();
        const carrier = resolveCarrier('mci-carrier', 'mci-carrier-other');
        if (!carrier) return;
        const value = parseFloat(document.getElementById('mci-value').value);
        const description = document.getElementById('mci-desc').value.trim();
        const deliveryCity = document.getElementById('mci-city').value;
        const weightLbs = Math.round(parseFloat(document.getElementById('mci-weight').value));
        const lengthIn = parseInt(document.getElementById('mci-length').value) || null;
        const widthIn = parseInt(document.getElementById('mci-width').value) || null;
        const heightIn = parseInt(document.getElementById('mci-height').value) || null;

        // Handle optional new file upload → Supabase Storage / base64 fallback
        let invoiceFileName = pre.invoiceFileName || '';
        let invoiceFileUrl = pre.invoiceFileUrl || '';
        let invoiceFileData = '';
        const fileInput = document.getElementById('mci-file');
        if (fileInput && fileInput.files[0]) {
            const file = fileInput.files[0];
            if (file.size > 5 * 1024 * 1024) {
                this.showAlert('El archivo supera el límite de 5 MB.', 'warning');
                return;
            }
            invoiceFileName = file.name;
            if (useSupabase) {
                try {
                    invoiceFileUrl = await uploadInvoiceToStorage(file, pre.lockerCode);
                } catch (err) {
                    this.showAlert(`Error al subir el archivo: ${err.message}`, 'danger');
                    return;
                }
            } else {
                invoiceFileData = await new Promise(resolve => {
                    const reader = new FileReader();
                    reader.onload = e => resolve(e.target.result);
                    reader.readAsDataURL(file);
                });
            }
        }

        // Check duplicate package
        const pkgExists = state.packages.some(p => p.tracking.toLowerCase() === tracking.toLowerCase());
        if (pkgExists) {
            this.showAlert('Este tracking ya está registrado como paquete en bodega.', 'danger');
            this._checkinProcessing = false;
            if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = '✔ Registrar en Bodega'; }
            return;
        }

        const todayStr = new Date().toISOString().split('T')[0];
        const liveTRM = await getLiveTRM();
        const newPkg = {
            id: `pkg_${Date.now()}`,
            tracking,
            lockerCode: pre.lockerCode,
            store: pre.store || store || '',
            carrier,
            weightLbs,
            widthIn,
            heightIn,
            lengthIn,
            value,
            description,
            status: 'En Bodega Miami',
            dateReceived: todayStr,
            invoiceStatus: 'Pendiente',
            trm: liveTRM,
            agencyId: state.agencyId || undefined
        };

        const updatedPre = { store, carrier, value, description, deliveryCity, invoiceFileName, invoiceFileUrl };
        if (!useSupabase) updatedPre.invoiceFileData = invoiceFileData;

        if (useSupabase) {
            try {
                const { error: errPkg } = await supabaseClient.from('packages').insert([newPkg]);
                if (errPkg) throw errPkg;
                await supabaseClient.from('prealerts').update({ status: 'Recibido', ...updatedPre }).eq('id', preId);
            } catch (err) {
                this.showAlert(`Error al registrar en Supabase: ${err.message}`, 'danger');
                this._checkinProcessing = false;
                if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = '✔ Registrar en Bodega'; }
                return;
            }
        } else {
            state.packages.push(newPkg);
            const idx = state.prealerts.findIndex(p => p.id === preId);
            if (idx !== -1) Object.assign(state.prealerts[idx], { status: 'Recibido', ...updatedPre });
            saveStateLocal();
        }

        await loadState();
        this._checkinProcessing = false;
        if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = '✔ Registrar en Bodega'; }
        this.closeModal('modal-checkin-confirm');
        this.showAlert(`Paquete <strong>${tracking}</strong> registrado en Bodega Miami. Liquidación calculada.`, 'success');
        this.renderAll();
    },

    openAnularPrealert: function(preId) {
        document.getElementById('anular-prealert-id').value = preId;
        document.getElementById('anular-observacion').value = '';
        document.getElementById('anular-obs-error').style.display = 'none';
        this.openModal('modal-anular-prealert');
        setTimeout(() => document.getElementById('anular-observacion').focus(), 150);
    },

    confirmAnularPrealert: async function() {
        const preId = document.getElementById('anular-prealert-id').value;
        const obs = document.getElementById('anular-observacion').value.trim();
        const errEl = document.getElementById('anular-obs-error');

        if (!obs) {
            errEl.style.display = 'block';
            document.getElementById('anular-observacion').focus();
            return;
        }
        errEl.style.display = 'none';

        const btn = document.querySelector('#modal-anular-prealert .btn-danger');
        if (btn) { btn.disabled = true; btn.textContent = 'Anulando...'; }

        try {
            const updates = { status: 'Anulada', observations: obs };
            if (useSupabase) {
                const { error } = await supabaseClient.from('prealerts').update(updates).eq('id', preId);
                if (error) throw error;
            }
            const idx = (state.prealerts || []).findIndex(p => p.id === preId);
            if (idx !== -1) Object.assign(state.prealerts[idx], updates);

            this.closeModal('modal-anular-prealert');
            this.showAlert('Prealerta anulada correctamente.', 'success');
            this.renderAll();
        } catch(e) {
            errEl.textContent = `Error: ${e.message}`;
            errEl.style.display = 'block';
        } finally {
            if (btn) { btn.disabled = false; btn.textContent = 'Confirmar Anulación'; }
        }
    },

    _initBillingAgencyFilter: function() {
        const isMaster = state.agency && state.agency.slug === 'pakki';
        const filterEl = document.getElementById('filter-billing-agency');
        const btnLiq   = document.getElementById('btn-liquidar-agencia');
        const thAgency = document.getElementById('th-billing-agency');
        const summary  = document.getElementById('billing-agency-summary');
        if (!filterEl) return;
        if (!isMaster) {
            filterEl.style.display = 'none';
            if (btnLiq) btnLiq.style.display = 'none';
            if (thAgency) thAgency.style.display = 'none';
            if (summary) summary.style.display = 'none';
            return;
        }
        filterEl.style.display = '';
        if (btnLiq) btnLiq.style.display = '';
        if (thAgency) thAgency.style.display = '';
        // Poblar opciones
        filterEl.innerHTML = '<option value="all">Todas las agencias</option>';
        (this._agencies || []).filter(a => a.slug !== 'pakki').forEach(a => {
            const opt = document.createElement('option');
            opt.value = a.id; opt.textContent = a.name;
            filterEl.appendChild(opt);
        });
        // Resumen por agencia
        if (summary) {
            const agencyTotals = {};
            (state.packages || []).filter(p => p.invoiceStatus !== 'Pagado' && p.agencyId).forEach(pkg => {
                const calc = this.calculatePackageInvoicing(pkg);
                if (!agencyTotals[pkg.agencyId]) agencyTotals[pkg.agencyId] = { count: 0, total: 0 };
                agencyTotals[pkg.agencyId].count++;
                agencyTotals[pkg.agencyId].total += calc.total;
            });
            const cards = (this._agencies || []).filter(a => agencyTotals[a.id]).map(a => {
                const t = agencyTotals[a.id];
                return `<div style="display:inline-flex;align-items:center;gap:0.6rem;background:var(--bg-app);border:1px solid var(--border-color);border-radius:10px;padding:0.5rem 0.9rem;margin:0.25rem;cursor:pointer;" onclick="document.getElementById('filter-billing-agency').value='${a.id}';app.renderBillingList();">
                    <span style="width:10px;height:10px;border-radius:50%;background:${a.primaryColor||'#6366f1'};display:inline-block;"></span>
                    <strong style="font-size:0.85rem;">${a.name}</strong>
                    <span style="font-size:0.78rem;color:var(--text-muted);">${t.count} paq.</span>
                    <span style="font-size:0.88rem;font-weight:700;color:var(--secondary);">$${t.total.toFixed(2)}</span>
                </div>`;
            }).join('');
            summary.style.display = cards ? '' : 'none';
            summary.innerHTML = cards ? `<p style="font-size:0.78rem;color:var(--text-muted);margin:0 0 0.4rem;">Pendiente por agencia — clic para filtrar:</p>${cards}` : '';
        }
    },

    toggleBillingSelectAll: function(checked) {
        document.querySelectorAll('.billing-chk').forEach(c => c.checked = checked);
    },

    openLiquidacionModal: function() {
        const selected = [...document.querySelectorAll('.billing-chk:checked')].map(c => c.dataset.id);
        if (!selected.length) { this.showAlert('Selecciona al menos un paquete para liquidar.', 'warning'); return; }
        const pkgs = selected.map(id => state.packages.find(p => p.id === id)).filter(Boolean);
        const totalUsd = pkgs.reduce((s, p) => s + this.calculatePackageInvoicing(p).total, 0);
        const agencies = [...new Set(pkgs.map(p => p.agencyId).filter(Boolean))];
        const agNames = agencies.map(id => { const a = (this._agencies||[]).find(x=>x.id===id); return a ? a.name : id; }).join(', ');
        document.getElementById('liq-resumen').innerHTML = `
            <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:0.75rem;text-align:center;">
                <div><div style="font-size:1.4rem;font-weight:800;color:var(--primary);">${pkgs.length}</div><div style="font-size:0.75rem;color:var(--text-muted);">Paquetes</div></div>
                <div><div style="font-size:1.4rem;font-weight:800;color:var(--secondary);">$${totalUsd.toFixed(2)}</div><div style="font-size:0.75rem;color:var(--text-muted);">Total USD</div></div>
                <div><div style="font-size:0.9rem;font-weight:700;color:var(--primary);padding-top:0.4rem;">${agNames || '—'}</div><div style="font-size:0.75rem;color:var(--text-muted);">Agencia(s)</div></div>
            </div>`;
        document.getElementById('liq-reference').value = `LIQ-${new Date().toISOString().slice(0,10)}-${Date.now().toString().slice(-4)}`;
        document.getElementById('liq-method').value = '';
        document.getElementById('liq-status').value = 'reportado';
        document.getElementById('liq-notes').value = '';
        this._liqSelectedIds = selected;
        this.openModal('modal-liquidacion');
    },

    saveLiquidacion: async function() {
        const ids      = this._liqSelectedIds || [];
        const status   = document.getElementById('liq-status').value;
        const method   = document.getElementById('liq-method').value || null;
        const reference= document.getElementById('liq-reference').value.trim() || null;
        const notes    = document.getElementById('liq-notes').value.trim() || null;
        if (!ids.length) return;

        const batchId = reference || `LIQ-${Date.now()}`;
        const payments = ids.map(pkgId => {
            const pkg  = state.packages.find(p => p.id === pkgId);
            const calc = this.calculatePackageInvoicing(pkg);
            return {
                id: `PAY-${pkgId}-${Date.now()}`,
                lockerCode: pkg.lockerCode,
                packageId: pkgId,
                agencyId: pkg.agencyId || null,
                amount: calc.total,
                currency: 'USD',
                status,
                method,
                reference: batchId,
                notes,
                reportedAt: status !== 'pendiente' ? new Date().toISOString() : null,
                confirmedAt: status === 'conciliado' ? new Date().toISOString() : null,
            };
        });

        if (useSupabase) {
            const { error: errPay } = await supabaseClient.from('payments').insert(payments);
            if (errPay) { alert(`Error: ${errPay.message}`); return; }
            for (const p of payments) {
                await supabaseClient.from('packages').update({
                    paymentStatus: status,
                    paymentId: p.id,
                    ...(status === 'conciliado' ? { invoiceStatus: 'Pagado' } : {})
                }).eq('id', p.packageId);
            }
        }

        ids.forEach(pkgId => {
            const p = state.packages.find(x => x.id === pkgId);
            if (p) { p.paymentStatus = status; if (status === 'conciliado') p.invoiceStatus = 'Pagado'; }
        });

        this.closeModal('modal-liquidacion');
        this.showAlert(`Liquidación <strong>${batchId}</strong> registrada — ${ids.length} paquetes, estado: ${status}.`, 'success');
        this.renderBillingList();
        this.updateMetrics();
    },

    renderBillingList: function() {
        const tbody = document.getElementById('table-billing-body');
        tbody.innerHTML = '';

        const searchQ      = ((document.getElementById('search-billing')        || {}).value || '').toLowerCase().trim();
        const filterStatus = ((document.getElementById('filter-billing-status') || {}).value || 'all');
        const filterAgency = ((document.getElementById('filter-billing-agency') || {}).value || 'all');
        const isMaster     = state.agency && state.agency.slug === 'pakki';

        let packages = (state.packages || []).filter(pkg => {
            const matchStatus = filterStatus === 'all' || (pkg.invoiceStatus || 'Pendiente') === filterStatus;
            const matchAgency = !isMaster || filterAgency === 'all' || pkg.agencyId === filterAgency;
            const clientUser = (state.users || []).find(u => u.lockerCode === pkg.lockerCode);
            const clientName = clientUser ? (clientUser.name || '').toLowerCase() : '';
            const matchSearch = !searchQ ||
                (pkg.lockerCode || '').toLowerCase().includes(searchQ) ||
                (pkg.tracking   || '').toLowerCase().includes(searchQ) ||
                clientName.includes(searchQ);
            return matchStatus && matchAgency && matchSearch;
        });

        if (packages.length === 0) {
            tbody.innerHTML = `<tr><td colspan="11" style="text-align:center; color:var(--text-muted);">No hay guías facturables aún.</td></tr>`;
            return;
        }

        const isMasterView = state.agency && state.agency.slug === 'pakki';

        packages.forEach(pkg => {
            const calc = this.calculatePackageInvoicing(pkg);
            const paidBadge = pkg.invoiceStatus === 'Pagado' ? 'badge-success' : 'badge-warning';
            const clientUser = (state.users || []).find(u => u.lockerCode === pkg.lockerCode);
            const clientName = clientUser ? clientUser.name : '—';
            const agencyObj  = isMasterView && pkg.agencyId ? (this._agencies||[]).find(a => a.id === pkg.agencyId) : null;
            const agencyCell = isMasterView
                ? `<td style="display:${document.getElementById('th-billing-agency')?.style.display||''};">${agencyObj ? `<span style="font-size:0.75rem;font-weight:700;padding:2px 8px;border-radius:20px;background:${agencyObj.primaryColor||'#6366f1'}22;color:${agencyObj.primaryColor||'#6366f1'};">${agencyObj.name}</span>` : '<span style="color:var(--text-muted);font-size:0.78rem;">Pakki</span>'}</td>`
                : '';

            let statusBadge = 'badge-secondary';
            if (pkg.status === 'En Bodega Miami')          statusBadge = 'badge-warning';
            if (pkg.status === 'En Tránsito a Colombia')   statusBadge = 'badge-info';
            if (pkg.status === 'En Bodega Bogotá')         statusBadge = 'badge-bodega-bog';
            if (pkg.status === 'Nacionalización')          statusBadge = 'badge-danger';
            if (pkg.status === 'Listo para Entrega')       statusBadge = 'badge-success';
            if (pkg.status === 'Entregado')                statusBadge = 'badge-success';

            const tr = document.createElement('tr');
            tr.innerHTML = `
                <td><input type="checkbox" class="billing-chk" data-id="${pkg.id}" style="cursor:pointer;"></td>
                ${agencyCell}
                <td><strong style="color:var(--primary);">${pkg.lockerCode}</strong></td>
                <td style="font-size:0.85rem;">${clientName}</td>
                <td style="font-size:0.8rem; font-family:monospace;">${pkg.tracking}</td>
                <td>$${calc.freight.toFixed(2)}</td>
                <td>$${calc.insurance.toFixed(2)}</td>
                <td>$${calc.tax.toFixed(2)}</td>
                <td>$${(calc.handling + calc.fuel).toFixed(2)}</td>
                <td><strong style="color:var(--secondary); font-size:1rem;">$${calc.total.toFixed(2)} USD</strong><br><small style="color:var(--text-muted); font-size:0.78rem;">${fmtCOP(calc.total)}</small></td>
                <td><span class="badge ${statusBadge}" style="font-size:0.72rem; white-space:nowrap;">${pkg.status || '—'}</span></td>
                <td>
                    <span class="badge ${paidBadge}" style="font-size:0.72rem;">${pkg.invoiceStatus || 'Pendiente'}</span>
                    <br>${app._paymentBadge(pkg.paymentStatus)}
                </td>
                <td>
                    <div style="display:flex; gap:0.25rem; flex-wrap:wrap;">
                        <button class="btn btn-secondary btn-sm" onclick="app.viewInvoiceDetail('${pkg.id}')">Ver Detalle</button>
                        <button class="btn btn-primary btn-sm" onclick="app.openPaymentModal('${pkg.id}')" title="Registrar Pago">💳 Pago</button>
                    </div>
                </td>
            `;
            tbody.appendChild(tr);
        });
    },

    renderConfigInputs: function() {
        const s = state.settings;
        document.getElementById('cfg-primera-lb').value   = s.cotizFletePrimeraLb   || 5;
        document.getElementById('cfg-adicional-lb').value = s.cotizFleteAdicionalLb  || 3.50;
        document.getElementById('cfg-vat-threshold').value = s.vatThresholdUsd || 200;
        document.getElementById('cfg-vat-rate').value = s.vatPercent || 19;
        const trmDisplay = _liveTRM || s.trm || 4000;
        const trmEl = document.getElementById('cfg-trm');
        trmEl.value = trmDisplay;
        trmEl.readOnly = true;
        trmEl.style.background = 'var(--bg-app)';
        trmEl.style.color = 'var(--text-muted)';
        trmEl.title = 'TRM oficial del día + margen de servicio (automática)';
        const ocityEl = document.getElementById('cfg-office-city');
        const oaddrEl = document.getElementById('cfg-office-address');
        if (ocityEl) ocityEl.value = s.officeCity    || '';
        if (oaddrEl) oaddrEl.value = s.officeAddress || '';
    },

    // EVENT HANDLERS
    handleRegisterUser: async function() {
        const name = document.getElementById('user-fullname').value.trim();
        const email = document.getElementById('user-email').value.trim();
        const phone = document.getElementById('user-phone').value.trim();
        const doc = document.getElementById('user-doc').value.trim();
        const city = document.getElementById('user-city').value.trim();
        const address = document.getElementById('user-address').value.trim();
        const userType = document.getElementById('user-type').value || 'cliente';
        
        // Auto-generate locker code: buscar el mayor número PAKKIXXXXX e incrementar
        let maxSequence = 50191; // seed basado en el último código importado
        state.users.forEach(u => {
            const match = (u.lockerCode || '').match(/PAKKI(\d+)/i);
            if (match) {
                const seq = parseInt(match[1]);
                if (seq > maxSequence) maxSequence = seq;
            }
        });
        const lockerCode = `PAKKI${maxSequence + 1}`;
        const todayStr = new Date().toISOString().split('T')[0];
        
        const newUser = {
            id: `usr_${Date.now()}`,
            name,
            email,
            phone,
            doc,
            city,
            address,
            lockerCode,
            userType,
            dateCreated: todayStr,
            agencyId: state.agencyId || undefined
        };
        
        if (useSupabase) {
            try {
                const { error } = await supabaseClient.from('users').insert([newUser]);
                if (error) throw error;
            } catch (err) {
                this.showAlert(`Error al guardar en Supabase: ${err.message}`, 'danger');
                return;
            }
        } else {
            state.users.push(newUser);
            saveStateLocal();
        }
        
        await loadState();
        this.showAlert(`Cliente registrado con éxito. Casillero asignado: <strong>${lockerCode}</strong>`, 'success');
        if (newUser.email) { const _ep = (state.providers || []).find(p => (p.alias||'').toLowerCase().includes('express')); sendEmail({ tipo: 'bienvenida', email: newUser.email, nombre: newUser.name, lockerCode: newUser.lockerCode, address: (_ep && _ep.direccion) ? _ep.direccion : '8524 NW 61st ST, Suite 105 · Miami, FL 33195' }); }
        document.getElementById('form-register-user').reset();
        
        // Redirect to active list to see it
        this.switchTab('tab-casillero-list');
    },

    _registeringPrealert: false,
    handleRegisterPrealert: async function() {
        if (this._registeringPrealert) return;
        this._registeringPrealert = true;
        const submitBtn = document.querySelector('#form-register-prealert button[type="submit"]');
        if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = 'Guardando...'; }
        try {
            await this._doRegisterPrealert();
        } finally {
            this._registeringPrealert = false;
            if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = 'Registrar Prealerta'; }
        }
    },
    _doRegisterPrealert: async function() {
        const lockerCode = document.getElementById('prealert-locker').value;
        const tracking = document.getElementById('prealert-tracking').value.trim();
        const store = document.getElementById('prealert-store').value.trim();
        const carrier = resolveCarrier('prealert-carrier', 'prealert-carrier-other');
        if (!carrier) return;
        const value = parseFloat(document.getElementById('prealert-value').value);
        const _wRaw = parseFloat(document.getElementById('prealert-weight').value);
        const weightLbs = _wRaw ? Math.round(_wRaw) : null;
        const description = document.getElementById('prealert-desc').value.trim();
        const deliveryCity = document.getElementById('prealert-city').value;
        const deliveryAddress = document.getElementById('prealert-delivery-address').value.trim();
        const shippingType = document.getElementById('prealert-shipping-type').value;

        if (value > 2000) {
            alert('⚠️ El Valor Declarado supera los $2,000 USD.\n\nEste envío requiere un cambio de modalidad. Por favor comunícate con Pakki para asistirte.');
            document.getElementById('prealert-value').focus();
            return;
        }
        if (weightLbs && weightLbs > 110) {
            alert('⚠️ El peso supera las 110 Lbs.\n\nEste envío requiere un cambio de modalidad. Por favor comunícate con Pakki para asistirte.');
            document.getElementById('prealert-weight').focus();
            return;
        }

        if (!lockerCode) {
            this.showAlert('Debes seleccionar un casillero de la lista de sugerencias — escribe y haz clic en un resultado.', 'warning');
            document.getElementById('prealert-locker-search').focus();
            return;
        }

        // Handle file upload → Supabase Storage / base64 fallback
        let invoiceFileName = '';
        let invoiceFileUrl = '';
        let invoiceFileData = '';
        const fileInput = document.getElementById('prealert-file');
        if (fileInput && fileInput.files[0]) {
            const file = fileInput.files[0];
            if (file.size > 5 * 1024 * 1024) {
                this.showAlert('El archivo supera el límite de 5 MB. Elige un archivo más pequeño.', 'warning');
                return;
            }
            invoiceFileName = file.name;
            if (useSupabase) {
                try {
                    invoiceFileUrl = await uploadInvoiceToStorage(file, lockerCode);
                } catch (err) {
                    this.showAlert(`Error al subir el archivo: ${err.message}`, 'danger');
                    return;
                }
            } else {
                invoiceFileData = await new Promise(resolve => {
                    const reader = new FileReader();
                    reader.onload = e => resolve(e.target.result);
                    reader.readAsDataURL(file);
                });
            }
        }

        const _now = new Date();
        const _pad = n => String(n).padStart(2, '0');
        const todayStr = `${_now.getFullYear()}-${_pad(_now.getMonth()+1)}-${_pad(_now.getDate())} ${_pad(_now.getHours())}:${_pad(_now.getMinutes())}`;

        const exists = state.prealerts.some(p => p.tracking.toLowerCase() === tracking.toLowerCase());
        if (exists) {
            this.showAlert('Ya existe una prealerta registrada con este número de tracking.', 'danger');
            return;
        }

        const newPre = {
            id: `pre_${Date.now()}`,
            lockerCode,
            tracking,
            store,
            carrier,
            value,
            weightLbs,
            description,
            deliveryCity,
            deliveryAddress,
            shippingType,
            invoiceFileName,
            invoiceFileUrl,
            invoiceFileData: useSupabase ? undefined : invoiceFileData,
            status: "Pendiente",
            dateCreated: todayStr,
            agencyId: state.agencyId || undefined
        };

        if (useSupabase) {
            try {
                const { error } = await supabaseClient.from('prealerts').insert([newPre]);
                if (error) throw error;
            } catch (err) {
                this.showAlert(`Error al guardar prealerta en la nube: ${err.message}`, 'danger');
                return;
            }
        } else {
            state.prealerts.push(newPre);
            saveStateLocal();
        }

        await loadState();
        this.closeNewPrealertModal();
        this.renderPrealertsList();
        this.renderMetrics();
        this.showAlert(`Prealerta para tracking <strong>${tracking}</strong> registrada con éxito.`, 'success');
        const _preUser = (state.users || []).find(u => u.lockerCode === lockerCode);
        if (_preUser && _preUser.email) sendEmail({ tipo: 'prealerta', email: _preUser.email, nombre: _preUser.name, lockerCode, tracking, store, description, value: value || 0, city: deliveryCity });
    },

    handleSaveConfig: async function() {
        const primeraLb   = parseFloat(document.getElementById('cfg-primera-lb').value);
        const adicionalLb = parseFloat(document.getElementById('cfg-adicional-lb').value);
        const vatThreshold = parseFloat(document.getElementById('cfg-vat-threshold').value);
        const vatRate = parseFloat(document.getElementById('cfg-vat-rate').value);
        const trm = _liveTRM || parseFloat(document.getElementById('cfg-trm').value) || 4000;

        const officeCity    = (document.getElementById('cfg-office-city')    || {}).value?.trim() || null;
        const officeAddress = (document.getElementById('cfg-office-address') || {}).value?.trim() || null;

        const newSettings = {
            id: 'global',
            cotizFletePrimeraLb:  primeraLb,
            cotizFleteAdicionalLb: adicionalLb,
            vatThresholdUsd: vatThreshold,
            vatPercent: vatRate,
            trm: trm,
            officeCity,
            officeAddress
        };
        
        if (useSupabase) {
            try {
                const { error } = await supabaseClient.from('settings').upsert([newSettings]);
                if (error) throw error;
            } catch (err) {
                this.showAlert(`Error al guardar configuración en la nube: ${err.message}`, 'danger');
                return;
            }
        } else {
            saveStateLocal();
        }
        state.settings = newSettings;

        this.showAlert('Configuración de lógica y tarifas actualizada. Liquidaciones recalculadas.', 'success');
        this.renderAll();
    },

    // Modal Control Functions
    openModal: function(modalId) {
        document.getElementById(modalId).classList.add('active');
    },

    closeModal: function(modalId) {
        document.getElementById(modalId).classList.remove('active');
    },

    // Change package status
    openChangeStatusModal: function(pkgId) {
        const pkg = state.packages.find(p => p.id === pkgId);
        if (!pkg) return;
        
        document.getElementById('status-package-id').value = pkg.id;
        document.getElementById('status-package-tracking').textContent = pkg.tracking;
        document.getElementById('new-package-status').value = pkg.status;
        
        this.openModal('modal-change-status');
    },

    handleUpdateStatusSubmit: async function() {
        const pkgId = document.getElementById('status-package-id').value;
        const newStatus = document.getElementById('new-package-status').value;
        
        if (useSupabase) {
            try {
                const { error } = await supabaseClient.from('packages').update({ status: newStatus }).eq('id', pkgId);
                if (error) throw error;
            } catch (err) {
                this.showAlert(`Error al actualizar estado en Supabase: ${err.message}`, 'danger');
                return;
            }
        } else {
            saveStateLocal();
        }

        // Actualizar en memoria para ambos paths
        const idx = state.packages.findIndex(p => p.id === pkgId);
        if (idx !== -1) state.packages[idx].status = newStatus;

        this.showAlert('Estado del paquete actualizado.', 'success');
        const _sPkg = state.packages.find(p => p.id === pkgId);
        if (_sPkg) { const _sUser = (state.users || []).find(u => u.lockerCode === _sPkg.lockerCode); if (_sUser && _sUser.email) sendEmail({ tipo: 'estado', email: _sUser.email, nombre: _sUser.name, tracking: _sPkg.tracking, description: _sPkg.description, weight: _sPkg.weightLbs, status: newStatus }); }
        this.closeModal('modal-change-status');
        this.renderAll();
    },

    // Detailed Invoice calculation and presentation
    viewInvoiceDetail: async function(pkgId) {
        const pkg = state.packages.find(p => p.id === pkgId);
        if (!pkg) return;

        const user = state.users.find(u => u.lockerCode === pkg.lockerCode);
        const calc = this.calculatePackageInvoicing(pkg);
        const s = state.settings;
        // TRM live del dashboard (datos.gov.co + margen $300), igual a la que se muestra en el header
        const invoiceTRM = await getLiveTRM();
        const fmt = v => `$${Math.round(v * invoiceTRM).toLocaleString('es-CO')} COP`;

        const body = document.getElementById('modal-invoice-body');
        
        // Set dynamic action for the "Mark as Paid" button in modal footer
        const payBtn = document.getElementById('btn-mark-paid');
        if (pkg.invoiceStatus === 'Pagado') {
            payBtn.textContent = 'Revertir a Pendiente';
            payBtn.className = 'btn btn-secondary';
            payBtn.onclick = () => this.toggleInvoicePayment(pkg.id, 'Pendiente', null, null);
        } else {
            payBtn.textContent = 'Marcar como Pagado / Cobrado';
            payBtn.className = 'btn btn-primary';
            payBtn.onclick = () => this.openPaymentModal(pkg.id);
        }
        
        body.innerHTML = `
            <div class="invoice-detail">
                <div class="invoice-header">
                    <div class="invoice-header-left">
                        <h4>PAKKI LIQUIDACIÓN</h4>
                        <p style="font-size:0.75rem; color:var(--text-muted);">Ref: INV-${pkg.id.split('_')[1]}</p>
                    </div>
                    <div class="invoice-header-right">
                        <span class="badge ${pkg.invoiceStatus === 'Pagado' ? 'badge-success' : 'badge-warning'}">${pkg.invoiceStatus || 'Pendiente'}</span>
                        ${pkg.invoiceStatus === 'Pagado' && (pkg.paymentProofFileUrl || pkg.paymentProofFileData)
                            ? `<p style="margin-top:0.35rem;"><a href="${pkg.paymentProofFileUrl || pkg.paymentProofFileData}" target="_blank" style="font-size:0.75rem; color:var(--success); font-weight:600;">📎 Ver soporte de pago</a></p>`
                            : `<p style="font-size:0.75rem; color:var(--text-muted); margin-top:0.25rem;">Fecha: ${pkg.dateReceived}</p>`}
                    </div>
                </div>
                
                <div>
                    <h5 class="invoice-section-title">Información del Cliente</h5>
                    <div class="invoice-grid">
                        <div class="invoice-grid-item"><span>Nombre:</span> ${user ? user.name : 'N/A'}</div>
                        <div class="invoice-grid-item"><span>Casillero:</span> <strong style="color:var(--primary);">${pkg.lockerCode}</strong></div>
                        <div class="invoice-grid-item"><span>Documento:</span> ${user ? user.doc : 'N/A'}</div>
                        <div class="invoice-grid-item"><span>Ciudad Destino:</span> ${user ? user.city : 'N/A'}</div>
                        <div class="invoice-grid-item" style="grid-column: 1 / -1;"><span>Dirección:</span> ${user ? user.address : 'N/A'}</div>
                    </div>
                </div>

                <div>
                    <h5 class="invoice-section-title">Detalle de la Mercancía</h5>
                    <div class="invoice-grid">
                        <div class="invoice-grid-item"><span>Tracking:</span> ${pkg.tracking}</div>
                        <div class="invoice-grid-item"><span>Transportadora:</span> ${pkg.carrier}</div>
                        ${pkg.store ? `<div class="invoice-grid-item"><span>Tienda:</span> ${pkg.store}</div>` : ''}
                        <div class="invoice-grid-item"><span>Descripción:</span> ${pkg.description}</div>
                        <div class="invoice-grid-item"><span>Valor Declarado:</span> $${pkg.value.toFixed(2)} USD <small style="color:var(--text-muted);">(${fmt(pkg.value)})</small></div>
                    </div>
                </div>

                <div>
                    <h5 class="invoice-section-title">Cálculo de Pesos</h5>
                    <table class="invoice-table">
                        <thead>
                            <tr>
                                <th>Peso Físico (A)</th>
                                <th>Dimensiones (L x A x H)</th>
                                <th>Peso Volumétrico (B) *</th>
                                <th>Peso Liquidable (Max)</th>
                            </tr>
                        </thead>
                        <tbody>
                            <tr>
                                <td>${pkg.weightLbs} Lbs</td>
                                <td>${(pkg.lengthIn && pkg.widthIn && pkg.heightIn) ? `${pkg.lengthIn}" x ${pkg.widthIn}" x ${pkg.heightIn}"` : '—'}</td>
                                <td>${calc.volWeight} Lbs</td>
                                <td><strong style="color:var(--secondary);">${calc.chargeableWeight} Lbs</strong></td>
                            </tr>
                        </tbody>
                    </table>
                    <p style="font-size:0.7rem; color:var(--text-muted); margin-top:0.5rem;">* Fórmula Volumétrica: (Largo x Ancho x Alto) / 166. Factor internacional IATA de carga aérea.</p>
                </div>

                <div>
                    <h5 class="invoice-section-title">Cálculos Logísticos</h5>
                    <div class="invoice-total-section">
                        <div class="invoice-total-row">
                            <span>Flete (${calc.chargeableWeight <= 1 ? '1ª Lb $'+calc.primeraLbRate.toFixed(2) : '1ª Lb $'+calc.primeraLbRate.toFixed(2)+' + '+(calc.chargeableWeight-1).toFixed(0)+' Lbs × $'+calc.adicionalLbRate.toFixed(2)})${pkg.freightOverride != null ? ' <span title="Valor ajustado manualmente" style="color:var(--warning); font-size:0.75em;">✏️</span>' : ''}:</span>
                            <span>$${calc.freight.toFixed(2)} <small style="display:block; color:var(--text-muted); font-size:0.82em;">${fmt(calc.freight)}</small></span>
                        </div>
                        ${calc.insurance > 0 || pkg.insuranceOverride != null ? `
                        <div class="invoice-total-row">
                            <span>Seguro Comercial${pkg.insuranceOverride != null ? ' <span title="Valor ajustado manualmente" style="color:var(--warning); font-size:0.75em;">✏️</span>' : ''}:</span>
                            <span>$${calc.insurance.toFixed(2)} <small style="display:block; color:var(--text-muted); font-size:0.82em;">${fmt(calc.insurance)}</small></span>
                        </div>` : ''}
                        ${calc.fuel > 0 || pkg.fuelOverride != null ? `
                        <div class="invoice-total-row">
                            <span>Recargo Combustible${pkg.fuelOverride != null ? ' <span title="Valor ajustado manualmente" style="color:var(--warning); font-size:0.75em;">✏️</span>' : ''}:</span>
                            <span>$${calc.fuel.toFixed(2)} <small style="display:block; color:var(--text-muted); font-size:0.82em;">${fmt(calc.fuel)}</small></span>
                        </div>` : ''}
                        ${calc.handling > 0 || pkg.handlingOverride != null ? `
                        <div class="invoice-total-row">
                            <span>Cargo Adicional${pkg.handlingOverride != null ? ' <span title="Valor ajustado manualmente" style="color:var(--warning); font-size:0.75em;">✏️</span>' : ''}:</span>
                            <span>$${calc.handling.toFixed(2)} <small style="display:block; color:var(--text-muted); font-size:0.82em;">${fmt(calc.handling)}</small></span>
                        </div>` : ''}
                        <div class="invoice-total-row">
                            <span>IVA + Arancel (${calc.ivaPercent}% + ${calc.arancelPercent}% — ${calc.aplicaImpuestos ? 'Valor ≥ $'+(s.vatThresholdUsd||200)+' USD' : 'Exento < $'+(s.vatThresholdUsd||200)+' USD'})${pkg.taxOverride != null ? ' <span title="Valor ajustado manualmente" style="color:var(--warning); font-size:0.75em;">✏️</span>' : ''}:</span>
                            <span>$${calc.tax.toFixed(2)} <small style="display:block; color:var(--text-muted); font-size:0.82em;">${fmt(calc.tax)}</small></span>
                        </div>
                        ${pkg.domicilioCOP ? `
                        <div class="invoice-total-row">
                            <span>Domicilio (cobro local):</span>
                            <span><strong>$${Math.round(pkg.domicilioCOP).toLocaleString('es-CO')} COP</strong></span>
                        </div>` : ''}
                        <div class="invoice-total-row grand-total">
                            <span>TOTAL A LIQUIDAR:</span>
                            <span>$${calc.total.toFixed(2)} USD<br><span style="font-size:0.88em;">${pkg.domicilioCOP ? `$${(Math.round(calc.total * invoiceTRM) + Math.round(pkg.domicilioCOP)).toLocaleString('es-CO')} COP <small style="font-weight:400; display:block;">${fmt(calc.total)} flete + $${Math.round(pkg.domicilioCOP).toLocaleString('es-CO')} domicilio</small>` : fmt(calc.total)}</span></span>
                        </div>
                    </div>
                    <p style="font-size:0.7rem; color:var(--text-muted); margin-top:0.75rem;">TRM aplicada: <strong>$${invoiceTRM.toLocaleString('es-CO')} COP/USD</strong> · TRM del día (oficial + margen de servicio)</p>
                </div>
                ${(pkg.outboundCarrier || pkg.outboundGuide) ? `
                <div style="margin-top:0.75rem;">
                    <h5 class="invoice-section-title">Despacho Nacional</h5>
                    <div class="invoice-grid">
                        ${pkg.outboundCarrier ? `<div class="invoice-grid-item"><span>Transportadora:</span> ${pkg.outboundCarrier}</div>` : ''}
                        ${pkg.outboundGuide   ? `<div class="invoice-grid-item"><span>Guía Nacional:</span> <strong style="font-family:monospace;">${pkg.outboundGuide}</strong></div>` : ''}
                    </div>
                </div>` : ''}
            </div>
        `;

        this._currentInvoicePkgId = pkgId;
        this.openModal('modal-invoice-detail');
    },

    // Guarda el pkgId activo para que "Editar Datos" sepa qué paquete modificar
    _currentInvoicePkgId: null,

    openEditPackage: function() {
        const pkgId = this._currentInvoicePkgId;
        const pkg = pkgId ? state.packages.find(p => p.id === pkgId) : null;
        if (!pkg) { this.showAlert('No se pudo identificar el paquete.', 'danger'); return; }

        // Identificación
        document.getElementById('edit-pkg-id').value = pkg.id;
        document.getElementById('edit-pkg-locker').textContent = pkg.lockerCode;
        document.getElementById('edit-pkg-date').textContent = pkg.dateReceived || '—';

        // Campos editables
        document.getElementById('edit-pkg-tracking').value = pkg.tracking || '';
        document.getElementById('edit-pkg-value').value = pkg.value || '';
        document.getElementById('edit-pkg-desc').value = pkg.description || '';
        document.getElementById('edit-pkg-weight').value = pkg.weightLbs || '';
        document.getElementById('edit-pkg-length').value = pkg.lengthIn || '';
        document.getElementById('edit-pkg-width').value = pkg.widthIn || '';
        document.getElementById('edit-pkg-height').value = pkg.heightIn || '';
        document.getElementById('edit-pkg-status').value = pkg.status || 'En Bodega Miami';

        // Cargos logísticos: mostrar override si existe, si no dejar vacío (placeholder = Auto)
        const calc = this.calculatePackageInvoicing(pkg);
        document.getElementById('edit-pkg-freight').value   = pkg.freightOverride   != null ? pkg.freightOverride   : '';
        document.getElementById('edit-pkg-handling').value  = pkg.handlingOverride  != null ? pkg.handlingOverride  : '';
        document.getElementById('edit-pkg-insurance').value = pkg.insuranceOverride != null ? pkg.insuranceOverride : '';
        document.getElementById('edit-pkg-fuel').value      = pkg.fuelOverride      != null ? pkg.fuelOverride      : '';
        document.getElementById('edit-pkg-tax').value       = pkg.taxOverride       != null ? pkg.taxOverride       : '';
        // Update placeholders with the current auto-calculated values
        const _fDesc = calc.chargeableWeight <= 1
            ? `$${calc.primeraLbRate} (1ª Lb)`
            : `$${calc.primeraLbRate} + ${(calc.chargeableWeight-1).toFixed(0)}Lbs×$${calc.adicionalLbRate}`;
        document.getElementById('edit-pkg-freight').placeholder   = `Auto (${calc.freightCalc} — ${_fDesc})`;
        document.getElementById('edit-pkg-handling').placeholder  = `Opcional ($0)`;
        document.getElementById('edit-pkg-insurance').placeholder = `Opcional ($0)`;
        document.getElementById('edit-pkg-fuel').placeholder      = `Opcional ($0)`;
        const _taxDesc = calc.taxCalc > 0
            ? `IVA ${calc.ivaPercent}% + Arancel ${calc.arancelPercent}%`
            : `Exento (valor < $${(state.settings.vatThresholdUsd||200)} USD)`;
        document.getElementById('edit-pkg-tax').placeholder = `Auto (${calc.taxCalc} — ${_taxDesc})`;

        // Tienda y despacho
        document.getElementById('edit-pkg-store').value            = pkg.store            || '';
        document.getElementById('edit-pkg-outbound-carrier').value = pkg.outboundCarrier  || '';
        document.getElementById('edit-pkg-outbound-guide').value   = pkg.outboundGuide    || '';

        // Domicilio
        const hasDomicilio = pkg.domicilioCOP != null && pkg.domicilioCOP > 0;
        document.getElementById('edit-pkg-domicilio-toggle').checked = hasDomicilio;
        document.getElementById('edit-pkg-domicilio').value = hasDomicilio ? pkg.domicilioCOP : '';
        document.getElementById('domicilio-amount-wrap').style.display = hasDomicilio ? 'block' : 'none';

        // Transportadora
        const knownCarriers = ['Amazon Log', 'UPS', 'FedEx', 'USPS', 'DHL'];
        const sel = document.getElementById('edit-pkg-carrier');
        const selOther = document.getElementById('edit-pkg-carrier-other');
        const carrierVal = pkg.carrier || '';
        if (knownCarriers.includes(carrierVal)) {
            sel.value = carrierVal;
            selOther.style.display = 'none';
            selOther.required = false;
            selOther.value = '';
        } else if (carrierVal) {
            sel.value = 'Otro';
            selOther.style.display = 'block';
            selOther.required = true;
            selOther.value = carrierVal;
        } else {
            sel.value = '';
            selOther.style.display = 'none';
            selOther.required = false;
        }

        this.openModal('modal-edit-package');
    },

    toggleDomicilio: function() {
        const checked = document.getElementById('edit-pkg-domicilio-toggle').checked;
        const wrap = document.getElementById('domicilio-amount-wrap');
        wrap.style.display = checked ? 'block' : 'none';
        if (!checked) document.getElementById('edit-pkg-domicilio').value = '';
    },

    _editPkgMsg: function(text, type) {
        const el = document.getElementById('edit-pkg-msg');
        if (!el) return;
        el.style.display = 'block';
        el.style.background = type === 'error' ? '#fee2e2' : type === 'warn' ? '#fef9c3' : '#dcfce7';
        el.style.color     = type === 'error' ? '#991b1b' : type === 'warn' ? '#854d0e' : '#166534';
        el.style.border    = `1px solid ${type === 'error' ? '#fca5a5' : type === 'warn' ? '#fde047' : '#86efac'}`;
        el.innerHTML = text;
    },

    handleSavePackageEdit: async function() {
        const msgEl = document.getElementById('edit-pkg-msg');
        if (msgEl) msgEl.style.display = 'none';

        const _valor  = parseFloat(document.getElementById('edit-pkg-value').value) || 0;
        const _peso   = Math.round(parseFloat(document.getElementById('edit-pkg-weight').value) || 0);
        if (_valor > 2000) {
            alert('⚠️ El Valor Declarado supera los $2,000 USD.\n\nEste envío requiere un cambio de modalidad. Por favor comunícate con Pakki para asistirte.');
            document.getElementById('edit-pkg-value').focus();
            return;
        }
        if (_peso > 110) {
            alert('⚠️ El peso supera las 110 Lbs.\n\nEste envío requiere un cambio de modalidad. Por favor comunícate con Pakki para asistirte.');
            document.getElementById('edit-pkg-weight').focus();
            return;
        }

        const pkgId = document.getElementById('edit-pkg-id').value;
        const carrier = resolveCarrier('edit-pkg-carrier', 'edit-pkg-carrier-other');
        if (!carrier) { this._editPkgMsg('Selecciona la transportadora.', 'error'); return; }

        // Helper: parse override — empty string means "restore auto-calc" (null)
        const parseOverride = id => {
            const v = document.getElementById(id).value;
            return v === '' ? null : parseFloat(v);
        };

        // Core fields (columns that always exist in the table)
        const coreUpdates = {
            tracking:    document.getElementById('edit-pkg-tracking').value.trim(),
            carrier,
            value:       parseFloat(document.getElementById('edit-pkg-value').value),
            description: document.getElementById('edit-pkg-desc').value.trim(),
            weightLbs:   _peso,
            lengthIn:    parseInt(document.getElementById('edit-pkg-length').value) || null,
            widthIn:     parseInt(document.getElementById('edit-pkg-width').value) || null,
            heightIn:    parseInt(document.getElementById('edit-pkg-height').value) || null,
            status:      document.getElementById('edit-pkg-status').value
        };

        // Override fields (require ALTER TABLE — columns added separately)
        const overrideUpdates = {
            freightOverride:   parseOverride('edit-pkg-freight'),
            handlingOverride:  parseOverride('edit-pkg-handling'),
            insuranceOverride: parseOverride('edit-pkg-insurance'),
            fuelOverride:      parseOverride('edit-pkg-fuel'),
            taxOverride:       parseOverride('edit-pkg-tax'),
            domicilioCOP:      (() => {
                const on = document.getElementById('edit-pkg-domicilio-toggle').checked;
                if (!on) return null;
                const v = parseFloat(document.getElementById('edit-pkg-domicilio').value);
                return isNaN(v) || v <= 0 ? null : v;
            })(),
            store:           document.getElementById('edit-pkg-store').value.trim() || null,
            outboundCarrier: document.getElementById('edit-pkg-outbound-carrier').value.trim() || null,
            outboundGuide:   document.getElementById('edit-pkg-outbound-guide').value.trim() || null
        };

        // Feedback inmediato en el botón
        const saveBtn = document.querySelector('#form-edit-package button[type="submit"]');
        const origText = saveBtn ? saveBtn.textContent : '';
        if (saveBtn) { saveBtn.disabled = true; saveBtn.textContent = 'Guardando…'; }

        if (useSupabase) {
            // Step 1: campos base (siempre existen en la tabla)
            const { error: e1 } = await supabaseClient.from('packages').update(coreUpdates).eq('id', pkgId);
            if (e1) {
                console.error('Supabase error (core):', e1);
                this._editPkgMsg(`Error al guardar: ${e1.message || e1.details || JSON.stringify(e1)}`, 'error');
                if (saveBtn) { saveBtn.disabled = false; saveBtn.textContent = origText; }
                return;
            }

            // Step 2: columnas nuevas — falla silencioso si no se ha corrido el ALTER TABLE
            const { error: e2 } = await supabaseClient.from('packages').update(overrideUpdates).eq('id', pkgId);
            if (e2) console.warn('Override columns not yet in table:', e2.message);
        }

        // Refrescar solo este paquete desde Supabase para que los cálculos usen datos reales
        const idx = state.packages.findIndex(p => p.id === pkgId);
        if (useSupabase) {
            const { data: fresh } = await supabaseClient.from('packages').select('*').eq('id', pkgId).single();
            if (fresh && idx !== -1) {
                // Merge: aplicar también overrides en memoria si las columnas aún no existen en Supabase
                state.packages[idx] = Object.assign({}, fresh, {
                    freightOverride:   overrideUpdates.freightOverride,
                    handlingOverride:  overrideUpdates.handlingOverride,
                    insuranceOverride: overrideUpdates.insuranceOverride,
                    fuelOverride:      overrideUpdates.fuelOverride,
                    taxOverride:       overrideUpdates.taxOverride,
                    domicilioCOP:      overrideUpdates.domicilioCOP
                });
            }
        } else {
            if (idx !== -1) Object.assign(state.packages[idx], coreUpdates, overrideUpdates);
            saveStateLocal();
        }

        if (saveBtn) { saveBtn.disabled = false; saveBtn.textContent = origText; }
        this.closeModal('modal-edit-package');
        this.showAlert('✔ Datos del paquete actualizados correctamente.', 'success');
        this.viewInvoiceDetail(pkgId);
        this.renderAll();
    },

    openPaymentModal: function(pkgId) {
        document.getElementById('payment-pkg-id').value = pkgId;
        document.getElementById('payment-proof-file').value = '';
        this.openModal('modal-payment-proof');
    },

    handleConfirmPayment: async function() {
        const pkgId = document.getElementById('payment-pkg-id').value;
        const fileInput = document.getElementById('payment-proof-file');

        let paymentProofFileName = '';
        let paymentProofFileUrl = '';

        if (fileInput && fileInput.files[0]) {
            const file = fileInput.files[0];
            if (file.size > 5 * 1024 * 1024) {
                this.showAlert('El archivo supera el límite de 5 MB.', 'warning');
                return;
            }
            paymentProofFileName = file.name;
            if (useSupabase) {
                const pkg = (state.packages || []).find(p => p.id === pkgId);
                const lc = pkg ? pkg.lockerCode : 'unknown';
                try {
                    paymentProofFileUrl = await uploadFileToStorage(file, `payment-proofs/${lc}`);
                } catch (err) {
                    this.showAlert(`Error al subir comprobante: ${err.message}`, 'danger');
                    return;
                }
            } else {
                paymentProofFileUrl = await new Promise(resolve => {
                    const reader = new FileReader();
                    reader.onload = e => resolve(e.target.result);
                    reader.readAsDataURL(file);
                });
            }
        }

        this.closeModal('modal-payment-proof');
        await this.toggleInvoicePayment(pkgId, 'Pagado', paymentProofFileName, paymentProofFileUrl);
    },

    toggleInvoicePayment: async function(pkgId, newStatus, paymentProofFileName, paymentProofFileUrl) {
        if (useSupabase) {
            // Step 1: update invoiceStatus (column always exists)
            const { error: e1 } = await supabaseClient.from('packages').update({ invoiceStatus: newStatus }).eq('id', pkgId);
            if (e1) {
                console.error('Supabase error (invoiceStatus):', e1);
                this.showAlert(`Error al cambiar estado de pago: ${e1.message || JSON.stringify(e1)}`, 'danger');
                return;
            }

            // Step 2: save proof columns (require ALTER TABLE)
            const proofData = newStatus === 'Pagado'
                ? { paymentProofFileName: paymentProofFileName || '', paymentProofFileUrl: paymentProofFileUrl || '' }
                : { paymentProofFileName: '', paymentProofFileUrl: '' };

            const { error: e2 } = await supabaseClient.from('packages').update(proofData).eq('id', pkgId);
            if (e2) {
                console.warn('Supabase error (proof columns):', e2);
                // Estado ya guardado; solo avisa sobre las columnas
                this.showAlert(
                    `Pago marcado como <strong>${newStatus}</strong>, pero el soporte de pago requiere ejecutar el ALTER TABLE en Supabase.<br>
                     <small style="font-family:monospace;">${e2.message || JSON.stringify(e2)}</small>`,
                    'warning'
                );
                this.closeModal('modal-invoice-detail');
                this.renderAll();
                return;
            }
        } else {
            saveStateLocal();
        }

        // Actualizar en memoria para ambos paths
        const proofData = newStatus === 'Pagado'
            ? { paymentProofFileName: paymentProofFileName || '', paymentProofFileUrl: paymentProofFileUrl || '' }
            : { paymentProofFileName: '', paymentProofFileUrl: '' };
        const idx = state.packages.findIndex(p => p.id === pkgId);
        if (idx !== -1) Object.assign(state.packages[idx], { invoiceStatus: newStatus }, proofData);

        this.showAlert(`Estado de pago cambiado a: <strong>${newStatus}</strong>`, 'success');
        this.closeModal('modal-invoice-detail');
        this.renderAll();
    },

    printInvoice: function() {
        const body = document.getElementById('modal-invoice-body');
        if (!body) return;
        const content = body.innerHTML;
        const pkg = state.packages.find(p => p.id === this._currentInvoicePkgId) || {};
        const ref = 'INV-' + (pkg.id ? pkg.id.split('_')[1] || pkg.id.slice(-6).toUpperCase() : '------');
        const printWin = window.open('', '_blank', 'width=820,height=1000');
        printWin.document.write(`<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="UTF-8">
<title>Recibo Pakki – ${ref}</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: 'Segoe UI', Arial, sans-serif; font-size: 13px; color: #1e293b; background: #fff; padding: 32px; }
  .print-header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 3px solid #FF6A00; padding-bottom: 16px; margin-bottom: 20px; }
  .print-logo { font-size: 22px; font-weight: 900; letter-spacing: -1px; color: #FF6A00; }
  .print-logo span { color: #1e293b; }
  .print-ref { text-align: right; font-size: 11px; color: #64748b; }
  .print-ref strong { display: block; font-size: 14px; color: #1e293b; }
  .invoice-detail { display: flex; flex-direction: column; gap: 16px; }
  .invoice-header { display: flex; justify-content: space-between; border-bottom: 2px dashed #e2e8f0; padding-bottom: 12px; }
  .invoice-header-left h4 { font-size: 16px; font-weight: 800; color: #FF6A00; text-transform: uppercase; letter-spacing: 0.5px; }
  .invoice-header-right { text-align: right; }
  .invoice-section-title { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.5px; color: #475569; border-bottom: 1px solid #e2e8f0; padding-bottom: 4px; margin-bottom: 8px; }
  .invoice-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; font-size: 12px; }
  .invoice-grid-item span { font-weight: 600; }
  .invoice-table { width: 100%; border-collapse: collapse; margin-top: 6px; }
  .invoice-table th { background: #f1f5f9; padding: 6px 8px; font-size: 11px; font-weight: 700; text-align: left; border: 1px solid #e2e8f0; }
  .invoice-table td { padding: 6px 8px; font-size: 12px; border: 1px solid #e2e8f0; }
  .invoice-total-section { background: #f8fafc; padding: 12px; border-radius: 6px; border: 1px solid #e2e8f0; display: flex; flex-direction: column; gap: 6px; }
  .invoice-total-row { display: flex; justify-content: space-between; font-size: 12px; color: #64748b; }
  .invoice-total-row.grand-total { font-size: 16px; font-weight: 800; color: #1e293b; border-top: 1px solid #cbd5e1; padding-top: 8px; margin-top: 4px; }
  .badge { display: inline-flex; align-items: center; padding: 2px 10px; font-size: 11px; font-weight: 600; border-radius: 9999px; }
  .badge-success { background: #d1fae5; color: #065f46; }
  .badge-warning { background: #fef9c3; color: #92400e; }
  .efactura-box { margin-top: 20px; border: 1.5px dashed #FF6A00; border-radius: 6px; padding: 12px 16px; background: #fff7f0; font-size: 12px; color: #7c4a00; }
  .efactura-box strong { color: #FF6A00; display: block; margin-bottom: 4px; font-size: 13px; }
  .print-footer { margin-top: 24px; text-align: center; font-size: 10px; color: #94a3b8; border-top: 1px solid #e2e8f0; padding-top: 12px; }
  @media print {
    body { padding: 20px; }
    @page { margin: 12mm; }
  }
</style>
</head>
<body>
<div class="print-header">
  <div>
    <div class="print-logo">PAKKI<span>.</span></div>
    <div style="font-size:10px; color:#64748b; margin-top:2px;">Paquetería Internacional</div>
  </div>
  <div class="print-ref">
    <strong>${ref}</strong>
    Fecha: ${new Date().toLocaleDateString('es-CO', { year:'numeric', month:'long', day:'numeric' })}
  </div>
</div>

${content}

<div class="efactura-box">
  <strong>📄 ¿Necesita factura electrónica?</strong>
  Si requiere una factura electrónica con sus datos tributarios (NIT/Cédula, razón social, régimen),
  por favor contáctenos por WhatsApp o complete sus datos en su perfil de cliente Pakki.
  La factura se emite dentro de los próximos 2 días hábiles.
</div>

<div class="print-footer">
  Pakki · Casillero Internacional · administrativo@yotraigo.com<br>
  Este documento es un recibo de liquidación de cargos logísticos. No reemplaza la factura electrónica.
</div>

<script>window.onload = function() { window.print(); };<\/script>
</body>
</html>`);
        printWin.document.close();
    },

    // COMPRAMOS POR TI (admin)
    renderPurchaseRequestsList: function() {
        const tbody = document.getElementById('table-pr-body');
        if (!tbody) return;

        const filterVal = document.getElementById('filter-pr-status').value;
        const requests = (state.purchaseRequests || []).filter(r => filterVal === 'all' || r.status === filterVal);

        if (requests.length === 0) {
            tbody.innerHTML = `<tr><td colspan="11" style="text-align:center; color:var(--text-muted);">No hay solicitudes registradas${filterVal !== 'all' ? ' con este estado' : ''}.</td></tr>`;
            return;
        }

        tbody.innerHTML = '';
        [...requests].reverse().forEach(req => {
            const statusColors = {
                'Pendiente': 'badge-warning',
                'En Proceso': 'badge-info',
                'Completado': 'badge-success',
                'Cancelado': 'badge-danger'
            };
            const badgeClass = statusColors[req.status] || 'badge-neutral';
            const quoteLabel = req.quoteStatus === 'sent'     ? '<br><span class="badge badge-info"    style="font-size:0.68rem;">💰 Cotizado</span>'
                             : req.quoteStatus === 'accepted' ? '<br><span class="badge badge-success" style="font-size:0.68rem;">✓ Aceptado</span>'
                             : req.quoteStatus === 'rejected' ? '<br><span class="badge badge-danger"  style="font-size:0.68rem;">✗ Rechazado</span>'
                             : '';

            // Short ID: PR-YYYYMMDD-XXXX using last 4 chars of id
            const shortId = 'PR-' + (req.dateCreated || '').replace(/-/g, '').slice(0, 8) + '-' + String(req.id || '').slice(-4).toUpperCase();
            const waNotifUrl = `https://wa.me/573174250144?text=${encodeURIComponent(`Hola Pakki, quiero info de mi solicitud ${shortId} - ${req.productName || ''}. Mi casillero es ${req.lockerCode}.`)}`;

            const tr = document.createElement('tr');
            tr.innerHTML = `
                <td><span style="font-family:monospace; font-size:0.78rem; color:var(--primary); font-weight:700;">${shortId}</span></td>
                <td class="col-hide-700">${req.dateCreated}</td>
                <td><strong style="color:var(--primary);">${req.lockerCode}</strong></td>
                <td>${req.clientName}</td>
                <td style="max-width:160px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;" title="${req.productName}">${req.productName}</td>
                <td class="col-hide-900">${req.store}</td>
                <td class="col-hide-1200" style="text-align:center;">${req.quantity}</td>
                <td class="col-hide-900">${req.estimatedWeightLbs} Lbs</td>
                <td class="col-hide-1200" style="text-align:center;">${req.insure ? '<span class="badge badge-success">Sí</span>' : '<span class="badge badge-neutral">No</span>'}</td>
                <td class="col-hide-700">${req.deliveryCity}</td>
                <td><span class="badge ${badgeClass}">${req.status}</span>${quoteLabel}</td>
                <td>
                    <div style="display:flex; gap:0.3rem; align-items:center; flex-wrap:wrap;">
                        <button class="btn btn-secondary btn-sm" onclick="app.viewPRDetail('${req.id}')">Ver</button>
                        <button class="btn btn-primary btn-sm" onclick="app.openQuoteModal('${req.id}')">💰</button>
                        <a href="${waNotifUrl}" target="_blank" title="Notificar cliente por WhatsApp" style="display:inline-flex; align-items:center; justify-content:center; background:#25d366; color:#fff; border-radius:6px; padding:0.2rem 0.45rem; font-size:0.75rem; font-weight:700; text-decoration:none; line-height:1.4;">WA</a>
                        ${req.purchaseInvoiceDriveUrl
                            ? `<a href="${req.purchaseInvoiceDriveUrl}" target="_blank" title="Ver en Drive: ${req.purchaseInvoiceDriveFileName || req.purchaseInvoiceFileName || ''}" style="font-size:1rem; line-height:1; text-decoration:none;">📎</a>`
                            : req.purchaseInvoiceFileData
                                ? `<a href="${req.purchaseInvoiceFileData}" target="_blank" title="${req.purchaseInvoiceFileName || 'Ver factura'}" style="font-size:1rem; line-height:1; text-decoration:none;">📎</a>`
                                : ''}
                    </div>
                </td>
            `;
            tbody.appendChild(tr);
        });
    },

    viewPRDetail: function(prId) {
        const req = (state.purchaseRequests || []).find(r => r.id === prId);
        if (!req) return;

        document.getElementById('pr-modal-id').value = req.id;
        document.getElementById('pr-new-status').value = req.status;

        // Reset file input and show current invoice if any
        const fileInput = document.getElementById('pr-invoice-file');
        if (fileInput) fileInput.value = '';
        const currentDiv = document.getElementById('pr-invoice-current');
        if (currentDiv) {
            if (req.purchaseInvoiceDriveUrl && req.purchaseInvoiceDriveUrl !== 'drive-sent' ) {
                currentDiv.innerHTML = `📎 En Drive: <a href="${req.purchaseInvoiceDriveUrl}" target="_blank" style="color:#10b981; font-weight:600;">${req.purchaseInvoiceDriveFileName || req.purchaseInvoiceFileName || 'Ver en Drive'}</a>`;
            } else if (req.purchaseInvoiceDriveUrl === 'drive-sent' && req.purchaseInvoiceFileData) {
                currentDiv.innerHTML = `<span style="color:#10b981;">✓ Enviada a Google Drive</span> &nbsp;·&nbsp; <a href="${req.purchaseInvoiceFileData}" target="_blank" style="color:var(--primary);">Ver copia local</a>`;
            } else if (req.purchaseInvoiceFileData) {
                currentDiv.innerHTML = `📎 <a href="${req.purchaseInvoiceFileData}" target="_blank" style="color:var(--primary); font-weight:600;">${req.purchaseInvoiceFileName || 'Ver archivo'}</a>`;
            } else {
                currentDiv.textContent = 'Sin factura adjunta aún.';
            }
        }

        const statusColors = {
            'Pendiente': 'badge-warning',
            'En Proceso': 'badge-info',
            'Completado': 'badge-success',
            'Cancelado': 'badge-danger'
        };

        document.getElementById('modal-pr-body').innerHTML = `
            <div class="invoice-detail">
                <div style="display:flex; justify-content:space-between; align-items:flex-start; margin-bottom:1rem; padding-bottom:0.75rem; border-bottom:1px solid var(--border-color);">
                    <div>
                        <h4 style="font-family:var(--font-heading); font-size:1.1rem; margin-bottom:0.25rem;">${req.productName}</h4>
                        <span class="badge ${statusColors[req.status] || 'badge-neutral'}">${req.status}</span>
                    </div>
                    <div style="text-align:right; font-size:0.8rem; color:var(--text-muted);">
                        <p>${req.dateCreated}</p>
                        <strong style="color:var(--primary);">${req.lockerCode}</strong>
                    </div>
                </div>

                <div class="invoice-grid" style="margin-bottom:1rem;">
                    <div class="invoice-grid-item"><span>Cliente:</span> ${req.clientName}</div>
                    <div class="invoice-grid-item"><span>Ciudad entrega:</span> ${req.deliveryCity}</div>
                    <div class="invoice-grid-item"><span>Tienda:</span> ${req.store}</div>
                    <div class="invoice-grid-item"><span>Cantidad:</span> ${req.quantity}</div>
                    <div class="invoice-grid-item"><span>Peso estimado:</span> ${req.estimatedWeightLbs} Lbs</div>
                    <div class="invoice-grid-item"><span>Seguro:</span> ${req.insure ? '<strong style="color:var(--success);">Sí (5 USD / $100 USD)</strong>' : 'No'}</div>
                </div>

                <div style="margin-bottom:1rem;">
                    <p style="font-size:0.8rem; font-weight:600; color:var(--text-muted); text-transform:uppercase; margin-bottom:0.4rem;">Características</p>
                    <p style="font-size:0.9rem;">${req.characteristics}</p>
                </div>

                <div>
                    <p style="font-size:0.8rem; font-weight:600; color:var(--text-muted); text-transform:uppercase; margin-bottom:0.4rem;">URL del Producto</p>
                    <a href="${req.url}" target="_blank" rel="noopener" style="color:var(--primary); font-size:0.85rem; word-break:break-all;">${req.url} ↗</a>
                </div>
            </div>
        `;

        this.openModal('modal-pr-detail');
    },

    handleUpdatePRStatus: async function() {
        const prId = document.getElementById('pr-modal-id').value;
        const newStatus = document.getElementById('pr-new-status').value;

        const idx = (state.purchaseRequests || []).findIndex(r => r.id === prId);
        if (idx === -1) return;

        const req = state.purchaseRequests[idx];

        // Handle optional invoice file upload
        let purchaseInvoiceFileName = req.purchaseInvoiceFileName || '';
        let purchaseInvoiceFileData = req.purchaseInvoiceFileData || '';
        let purchaseInvoiceDriveUrl = req.purchaseInvoiceDriveUrl || '';
        let purchaseInvoiceDriveFileName = req.purchaseInvoiceDriveFileName || '';
        const fileInput = document.getElementById('pr-invoice-file');
        const driveConfigured = DRIVE_BRIDGE_URL !== 'PON_AQUI_LA_URL_DEL_APPS_SCRIPT';

        if (fileInput && fileInput.files[0]) {
            const file = fileInput.files[0];
            if (file.size > 3 * 1024 * 1024) {
                this.showAlert('El archivo supera el límite de 3 MB.', 'warning');
                return;
            }
            purchaseInvoiceFileName = file.name;

            if (useSupabase) {
                // Upload to Supabase Storage
                const today = new Date().toISOString().slice(0, 10);
                const year  = today.slice(0, 4);
                const month = today.slice(5, 7);
                const filePath = `compramos-por-ti/${year}/${month}/${prId}_${file.name}`;

                console.log('[Pakki] Subiendo a Supabase Storage…', filePath);
                const { data: uploadData, error: uploadError } = await supabaseClient.storage
                    .from('facturas')
                    .upload(filePath, file, { upsert: true });

                console.log('[Pakki] Upload result:', { uploadData, uploadError });

                if (uploadError) {
                    console.error('[Pakki] Storage error:', uploadError);
                    this.showAlert('Error al subir el archivo: ' + uploadError.message, 'danger');
                    return;
                }

                const { data: { publicUrl } } = supabaseClient.storage
                    .from('facturas')
                    .getPublicUrl(filePath);

                purchaseInvoiceFileData = publicUrl;

                // Trigger Apps Script via GET — server downloads from Supabase and saves to Drive
                if (driveConfigured) {
                    const params = new URLSearchParams({
                        fileUrl:     publicUrl,
                        fileName:    file.name,
                        clientCode:  req.lockerCode || '',
                        requestId:   prId
                    });
                    const driveReqUrl = `${DRIVE_BRIDGE_URL}?${params.toString()}`;
                    console.log('[Pakki] Drive URL:', driveReqUrl);
                    fetch(driveReqUrl, { mode: 'no-cors' }).catch(err => console.warn('[Pakki] Drive fetch error:', err));
                    purchaseInvoiceDriveUrl      = 'drive-sent';
                    purchaseInvoiceDriveFileName = [req.lockerCode || '', today, file.name].filter(Boolean).join('_');
                }
            } else {
                // Fallback: base64 when no Supabase
                purchaseInvoiceFileData = await new Promise(resolve => {
                    const reader = new FileReader();
                    reader.onload = ev => resolve(ev.target.result);
                    reader.readAsDataURL(file);
                });
            }
        }

        state.purchaseRequests[idx].status = newStatus;
        state.purchaseRequests[idx].purchaseInvoiceFileName = purchaseInvoiceFileName;
        state.purchaseRequests[idx].purchaseInvoiceFileData = purchaseInvoiceFileData;
        state.purchaseRequests[idx].purchaseInvoiceDriveUrl = purchaseInvoiceDriveUrl;
        state.purchaseRequests[idx].purchaseInvoiceDriveFileName = purchaseInvoiceDriveFileName;

        const updates = {
            status: newStatus,
            purchaseInvoiceFileName,
            purchaseInvoiceFileData,
            purchaseInvoiceDriveUrl,
            purchaseInvoiceDriveFileName
        };

        if (useSupabase) {
            await supabaseClient.from('purchase_requests').update(updates).eq('id', prId);
        } else {
            saveStateLocal();
        }

        await sendStatusNotification(req, newStatus);

        const driveNote = (purchaseInvoiceFileData && fileInput && fileInput.files[0] && driveConfigured) ? ' · Enviada a Google Drive ✓' : '';
        this.showAlert(`Estado actualizado a <strong>${newStatus}</strong>. Notificación enviada.${driveNote}`, 'success');
        this.closeModal('modal-pr-detail');
        this.renderPurchaseRequestsList();
    },

    openQuoteModal: function(prId) {
        const req = (state.purchaseRequests || []).find(r => r.id === prId);
        if (!req) return;
        document.getElementById('quote-pr-id').value = prId;
        document.getElementById('quote-product-name').textContent = req.productName;
        document.getElementById('quote-client-info').textContent = `${req.clientName}  ·  ${req.lockerCode}  ·  ${req.store}`;
        document.getElementById('quote-amount').value = req.quoteAmount || '';
        document.getElementById('quote-notes').value = req.quoteNotes || '';
        this.calcQuote();
        this.closeModal('modal-pr-detail');
        this.openModal('modal-pr-quote');
    },

    calcQuote: function() {
        const amount = parseFloat(document.getElementById('quote-amount').value) || 0;
        const commission = Math.max(5, amount * 0.05);
        const total = amount + commission;
        document.getElementById('quote-display-amount').textContent     = `$${amount.toFixed(2)} USD`;
        document.getElementById('quote-display-commission').textContent = `$${commission.toFixed(2)} USD`;
        document.getElementById('quote-display-total').textContent      = `$${total.toFixed(2)} USD`;
    },

    handleSendQuote: async function() {
        const prId   = document.getElementById('quote-pr-id').value;
        const amount = parseFloat(document.getElementById('quote-amount').value);
        const notes  = document.getElementById('quote-notes').value.trim();

        if (!prId || isNaN(amount) || amount <= 0) {
            this.showAlert('Ingresa el costo del artículo para generar la cotización.', 'warning');
            return;
        }

        const commission = parseFloat(Math.max(5, amount * 0.05).toFixed(2));
        const total      = parseFloat((amount + commission).toFixed(2));
        const today      = new Date().toISOString().slice(0, 10);

        const updates = { quoteAmount: amount, quoteCommission: commission, quoteTotal: total, quoteNotes: notes, quoteDate: today, quoteStatus: 'sent' };

        const idx = (state.purchaseRequests || []).findIndex(r => r.id === prId);
        if (idx !== -1) Object.assign(state.purchaseRequests[idx], updates);

        if (useSupabase) {
            const { error } = await supabaseClient.from('purchase_requests').update(updates).eq('id', prId);
            if (error) { this.showAlert('Error al guardar la cotización: ' + error.message, 'danger'); return; }
        } else {
            saveStateLocal();
        }

        const req = (state.purchaseRequests || []).find(r => r.id === prId);
        await sendQuoteNotification(req, amount, commission, total, notes);

        this.showAlert(`Cotización enviada: <strong>$${total.toFixed(2)} USD</strong> · El cliente será notificado.`, 'success');
        this.closeModal('modal-pr-quote');
        this.renderPurchaseRequestsList();
    },

    // COTIZADOR
    renderCotizadorConfig: function() {
        const s = state.settings;
        document.getElementById('cot-trm').value = s.trm || 4000;
        document.getElementById('cot-flete-primera-lb').value = s.cotizFletePrimeraLb || 5;
        document.getElementById('cot-flete-adicional-lb').value = s.cotizFleteAdicionalLb || 3.50;
        document.getElementById('cot-iva-pct').value = s.cotizIvaPercent !== undefined ? s.cotizIvaPercent : 19;
        document.getElementById('cot-arancel-pct').value = s.cotizArancelPercent !== undefined ? s.cotizArancelPercent : 10;
        document.getElementById('cot-seguro-pct').value = s.cotizSeguroPercent || 2;
        document.getElementById('cot-domicilio-usd').value = s.cotizDomicilioUsd || 4;
        document.getElementById('cot-servicio-pct').value = s.cotizServicioCompraPercent || 5;
        document.getElementById('cot-corp-lb-usd').value = s.cotizCorpLbUsd || 8;
        document.getElementById('cot-corp-min-lbs').value = s.cotizCorpMinLbs || 10;
    },

    handleSaveCotizadorConfig: async function() {
        const updates = {
            trm: parseFloat(document.getElementById('cot-trm').value),
            cotizFletePrimeraLb: parseFloat(document.getElementById('cot-flete-primera-lb').value),
            cotizFleteAdicionalLb: parseFloat(document.getElementById('cot-flete-adicional-lb').value),
            cotizIvaPercent: parseFloat(document.getElementById('cot-iva-pct').value),
            cotizArancelPercent: parseFloat(document.getElementById('cot-arancel-pct').value),
            cotizSeguroPercent: parseFloat(document.getElementById('cot-seguro-pct').value),
            cotizDomicilioUsd: parseFloat(document.getElementById('cot-domicilio-usd').value),
            cotizServicioCompraPercent: parseFloat(document.getElementById('cot-servicio-pct').value),
            cotizCorpLbUsd: parseFloat(document.getElementById('cot-corp-lb-usd').value),
            cotizCorpMinLbs: parseInt(document.getElementById('cot-corp-min-lbs').value),
        };

        state.settings = { ...state.settings, ...updates };

        if (useSupabase) {
            try {
                const { error } = await supabaseClient.from('settings').upsert([{ id: 'global', ...state.settings }]);
                if (error) throw error;
            } catch (err) {
                this.showAlert(`Error al guardar tarifas en Supabase: ${err.message}`, 'danger');
                return;
            }
        } else {
            saveStateLocal();
        }

        this.showAlert('Tarifas del cotizador actualizadas correctamente.', 'success');
    },

    _cotizMode: 'natural',

    setCotizMode: function(mode) {
        this._cotizMode = mode;
        const isNatural = mode === 'natural';
        document.getElementById('btn-mode-natural').style.background = isNatural ? 'var(--primary)' : 'var(--bg-secondary)';
        document.getElementById('btn-mode-natural').style.color = isNatural ? '#fff' : 'var(--text-muted)';
        document.getElementById('btn-mode-corp').style.background = !isNatural ? 'var(--secondary)' : 'var(--bg-secondary)';
        document.getElementById('btn-mode-corp').style.color = !isNatural ? '#fff' : 'var(--text-muted)';

        const s = state.settings;
        const infoEl = document.getElementById('cot-mode-info');
        if (isNatural) {
            infoEl.style.background = '#eff6ff'; infoEl.style.color = '#1e40af'; infoEl.style.borderColor = '#bfdbfe';
            infoEl.innerHTML = `<strong>Persona Natural:</strong> 1ª libra $${(s.cotizFletePrimeraLb||5).toFixed(2)} USD + adicionales $${(s.cotizFleteAdicionalLb||3.50).toFixed(2)} USD. Si el valor declarado es <strong>igual o mayor a $200 USD</strong> se aplican automáticamente IVA ${s.cotizIvaPercent||19}% + Arancel ${s.cotizArancelPercent||10}%.`;
        } else {
            infoEl.style.background = '#f0fdf4'; infoEl.style.color = '#166534'; infoEl.style.borderColor = '#bbf7d0';
            infoEl.innerHTML = `<strong>Corporativo:</strong> Sistema de consolidación internacional con tarifas preferenciales desde <strong>$${(s.cotizCorpLbUsd||8).toFixed(2)} USD/lb</strong>. <strong>Sin IVA ni Arancel</strong> · Cotización a la medida según tu volumen y frecuencia de importación.`;
        }
        document.getElementById('cot-results-card').style.display = 'none';
    },

    _buildCotizData: function() {
        const valorUsd = parseFloat(document.getElementById('cot-valor').value) || 0;
        const pesoLbs = parseFloat(document.getElementById('cot-peso').value) || 0;
        const otrosCargos = parseFloat(document.getElementById('cot-otros-cargos').value) || 0;
        const incluyeSeguro = document.getElementById('cot-chk-seguro').checked;
        const incluyeDomicilio = document.getElementById('cot-chk-domicilio').checked;
        const incluyeServicio = document.getElementById('cot-chk-servicio').checked;
        const s = state.settings;
        const trm = s.trm || 4000;
        const seguroPercent = s.cotizSeguroPercent || 2;
        const domicilioUsd = s.cotizDomicilioUsd || 4;
        const servicioPercent = s.cotizServicioCompraPercent || 5;

        let flete, fleteLabel, iva = 0, arancel = 0, modoTexto;

        if (this._cotizMode === 'corporativo') {
            const lbUsd = s.cotizCorpLbUsd || 8;
            const minLbs = s.cotizCorpMinLbs || 10;
            const pesoFacturable = Math.max(Math.ceil(pesoLbs), minLbs);
            flete = pesoFacturable * lbUsd;
            const minNota = pesoLbs < minLbs ? ` &mdash; mínimo ${minLbs} Lbs aplicado` : (pesoFacturable !== pesoLbs ? ` &mdash; redondeado de ${pesoLbs} Lbs` : '');
            fleteLabel = `Flete Corporativo (${pesoFacturable} Lbs &times; $${lbUsd.toFixed(2)}${minNota})`;
            modoTexto = 'Corporativo';
        } else {
            const fletePrimera = s.cotizFletePrimeraLb || 5;
            const fleteAdicional = s.cotizFleteAdicionalLb || 3.50;
            const ivaPercent = s.cotizIvaPercent !== undefined ? s.cotizIvaPercent : 19;
            const arancelPercent = s.cotizArancelPercent !== undefined ? s.cotizArancelPercent : 10;
            const pesoFacturable = pesoLbs > 0 ? Math.ceil(pesoLbs) : 0;
            flete = pesoFacturable <= 0 ? 0 : pesoFacturable <= 1 ? fletePrimera : fletePrimera + (pesoFacturable - 1) * fleteAdicional;
            const redNota = pesoFacturable !== pesoLbs ? ` &mdash; redondeado de ${pesoLbs} Lbs` : '';
            fleteLabel = pesoFacturable <= 1
                ? `Flete (${pesoFacturable} Lb &mdash; 1ª libra${redNota})`
                : `Flete (1&ordf; Lb $${fletePrimera.toFixed(2)} + ${pesoFacturable-1} Lbs &times; $${fleteAdicional.toFixed(2)}${redNota})`;
            const aplicaImpuestos = valorUsd >= 200;
            iva = aplicaImpuestos ? valorUsd * (ivaPercent / 100) : 0;
            arancel = aplicaImpuestos ? valorUsd * (arancelPercent / 100) : 0;
            modoTexto = `Persona Natural${!aplicaImpuestos ? ' (valor < $200 USD — sin impuestos)' : ` (valor ≥ $200 USD — IVA ${ivaPercent}% + Arancel ${arancelPercent}%)` }`;
        }

        const seguro = incluyeSeguro ? valorUsd * (seguroPercent / 100) : 0;
        const domicilio = incluyeDomicilio ? domicilioUsd : 0;
        const servicioMin = s.cotizServicioCompraMin || 5;
        const servicio = incluyeServicio ? Math.max(valorUsd * (servicioPercent / 100), servicioMin) : 0;
        const totalUsd = flete + iva + arancel + seguro + domicilio + servicio + otrosCargos;

        return { valorUsd, pesoLbs, otrosCargos, trm, flete, fleteLabel, iva, arancel, seguro, seguroPercent, domicilio, domicilioUsd, servicio, servicioPercent, totalUsd, modoTexto, incluyeSeguro, incluyeDomicilio, incluyeServicio };
    },

    calcularCotizacion: function() {
        const valorUsd = parseFloat(document.getElementById('cot-valor').value) || 0;
        let pesoLbs = parseFloat(document.getElementById('cot-peso').value) || 0;
        const inlineMsg = document.getElementById('cot-inline-msg');
        if (inlineMsg) inlineMsg.style.display = 'none';
        if (valorUsd <= 0) {
            alert('El Valor Declarado es obligatorio y debe ser mayor que 0.');
            document.getElementById('cot-valor').focus();
            return;
        }
        if (valorUsd > 2000) {
            const waUrl = `https://wa.me/573174250144?text=${encodeURIComponent('Deseo asesoría para enviar un paquete a Colombia mayor a USD$2000. Mi nombre es:')}`;
            if (inlineMsg) {
                inlineMsg.innerHTML = `⚠️ <strong>Este envío requiere cambio de modalidad aduanera.</strong> El valor declarado supera los $2,000 USD. <a href="${waUrl}" target="_blank" style="color:#92400e; font-weight:700; text-decoration:underline;">Contactar a Pakki por WhatsApp →</a>`;
                inlineMsg.style.cssText = 'display:block; margin-top:1rem; padding:0.75rem 1rem; border-radius:var(--radius-md); font-size:0.85rem; border:1px solid #f59e0b; background:#fef3c7; color:#92400e;';
            }
            document.getElementById('cot-valor').focus();
            return;
        }
        if (pesoLbs <= 0) {
            alert('El Peso en Libras es obligatorio y debe ser mayor que 0.');
            document.getElementById('cot-peso').focus();
            return;
        }
        if (pesoLbs > 110) {
            if (inlineMsg) {
                inlineMsg.innerHTML = `⚠️ <strong>El peso supera las 110 Lbs.</strong> Este envío requiere un cambio de modalidad.`;
                inlineMsg.style.cssText = 'display:block; margin-top:1rem; padding:0.75rem 1rem; border-radius:var(--radius-md); font-size:0.85rem; border:1px solid #f59e0b; background:#fef3c7; color:#92400e;';
            }
            document.getElementById('cot-peso').focus();
            return;
        }
        if (valorUsd >= 200 && inlineMsg) {
            inlineMsg.innerHTML = 'ℹ️ <strong>Aplican impuestos:</strong> IVA + Arancel se calcularán sobre el valor declarado (valor ≥ $200 USD).';
            inlineMsg.style.cssText = 'display:block; margin-top:1rem; padding:0.75rem 1rem; border-radius:var(--radius-md); font-size:0.85rem; border:1px solid #bfdbfe; background:#eff6ff; color:#1e40af;';
        }
        pesoLbs = Math.ceil(pesoLbs);
        document.getElementById('cot-peso').value = pesoLbs;

        const d = this._buildCotizData();
        const trm = d.trm;
        const fmtUsd = (v) => `$${v.toFixed(2)} USD`;
        const fmtCop = (v) => `$${Math.round(v * trm).toLocaleString('es-CO')} COP`;

        const filas = [
            { label: d.fleteLabel, usd: d.flete, mostrar: true },
            { label: `IVA (${state.settings.cotizIvaPercent||19}% del valor declarado)`, usd: d.iva, mostrar: d.iva > 0 },
            { label: `Arancel (${state.settings.cotizArancelPercent||10}% del valor declarado)`, usd: d.arancel, mostrar: d.arancel > 0 },
            { label: `Seguro (${d.seguroPercent}% del valor declarado)`, usd: d.seguro, mostrar: d.incluyeSeguro },
            { label: `Servicio de Compra (${d.servicioPercent}%)`, usd: d.servicio, mostrar: d.incluyeServicio },
            { label: `Domicilio (cargo fijo $${d.domicilioUsd.toFixed(2)} USD)`, usd: d.domicilio, mostrar: d.incluyeDomicilio },
            { label: 'Otros Cargos', usd: d.otrosCargos, mostrar: d.otrosCargos > 0 },
        ];

        let html = `
            <div style="font-size:0.78rem; margin-bottom:0.75rem; padding:0.4rem 0.5rem; background:var(--bg-app); border-radius:6px; color:var(--text-muted);">
                Modalidad: <strong style="color:var(--text-primary);">${d.modoTexto}</strong>
            </div>
            <div class="invoice-total-section">
                <div class="cot-total-row header">
                    <span>Concepto</span><span>USD</span>
                    <span>COP &nbsp;(TRM: ${trm.toLocaleString('es-CO')})</span>
                </div>`;

        filas.filter(f => f.mostrar).forEach(f => {
            html += `<div class="cot-total-row"><span>${f.label}</span><span>${fmtUsd(f.usd)}</span><span>${fmtCop(f.usd)}</span></div>`;
        });

        html += `
                <div class="cot-total-row grand-total">
                    <span>TOTAL ESTIMADO</span>
                    <span>$${d.totalUsd.toFixed(2)} USD</span>
                    <span>$${Math.round(d.totalUsd * trm).toLocaleString('es-CO')} COP</span>
                </div>
            </div>
            <p style="font-size:0.75rem; color:var(--text-muted); margin-top:1rem; padding:0 0.5rem;">
                * Estimado basado en valor declarado de <strong>$${d.valorUsd.toFixed(2)} USD</strong> y peso de <strong>${d.pesoLbs} Lbs</strong>. Los valores finales pueden variar.
            </p>`;

        document.getElementById('cot-breakdown-content').innerHTML = html;
        document.getElementById('cot-fecha-resultado').textContent = new Date().toLocaleDateString('es-ES', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
        document.getElementById('cot-results-card').style.display = 'block';
        document.getElementById('cot-results-card').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    },

    limpiarCotizacion: function() {
        document.getElementById('cot-valor').value = '';
        document.getElementById('cot-peso').value = '';
        document.getElementById('cot-otros-cargos').value = '0';
        ['cot-chk-seguro', 'cot-chk-domicilio', 'cot-chk-servicio'].forEach(id => {
            document.getElementById(id).checked = false;
        });
        document.getElementById('cot-results-card').style.display = 'none';
        document.getElementById('cot-breakdown-content').innerHTML = '';
        const inlineMsg = document.getElementById('cot-inline-msg');
        if (inlineMsg) inlineMsg.style.display = 'none';
        this.setCotizMode('natural');
    },

    // ── Proveedores Aliados ────────────────────────────────────────────────
    renderProviders: function() {
        const tbody = document.getElementById('providers-tbody');
        if (!tbody) return;
        const list = state.providers || [];
        if (!list.length) {
            tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; color:var(--text-muted); padding:2rem;">No hay proveedores registrados.</td></tr>';
            return;
        }
        tbody.innerHTML = list.map(p => {
            const estadoBadge = p.estado === 'activo'
                ? `<span style="background:#dcfce7;color:#16a34a;padding:2px 8px;border-radius:20px;font-size:0.75rem;font-weight:600;">Activo</span>`
                : `<span style="background:#fef9c3;color:#92400e;padding:2px 8px;border-radius:20px;font-size:0.75rem;font-weight:600;">Pendiente</span>`;
            const aliasBadge = p.alias
                ? `<span style="background:#ede9fe;color:#7c3aed;padding:2px 8px;border-radius:20px;font-size:0.78rem;font-weight:600;">${p.alias}</span>`
                : `<span style="color:var(--text-muted);font-size:0.82rem;">— Por definir —</span>`;
            return `<tr>
                <td><strong>${p.nombre}</strong></td>
                <td>${aliasBadge}</td>
                <td>${p.pais || '—'} ${p.ciudad ? `· ${p.ciudad}` : ''}</td>
                <td><code style="font-size:0.78rem;">${p.direccion || '— Pendiente —'}</code></td>
                <td style="display:flex;gap:0.4rem;align-items:center;">
                    ${estadoBadge}
                    <button onclick="app.openProviderModal('${p.id}')" style="background:none;border:none;cursor:pointer;color:var(--primary);font-size:1rem;" title="Editar">✏️</button>
                </td>
            </tr>`;
        }).join('');
    },

    openProviderModal: function(id) {
        const p = id ? (state.providers || []).find(p => p.id === id) : null;
        document.getElementById('prov-modal-id').value     = p ? p.id : '';
        document.getElementById('prov-nombre').value       = p ? (p.nombre || '') : '';
        document.getElementById('prov-alias').value        = p ? (p.alias || '') : '';
        document.getElementById('prov-pais').value         = p ? (p.pais || '') : '';
        document.getElementById('prov-ciudad').value       = p ? (p.ciudad || '') : '';
        document.getElementById('prov-direccion').value    = p ? (p.direccion || '') : '';
        document.getElementById('prov-estado').value       = p ? (p.estado || 'pendiente') : 'pendiente';
        document.getElementById('modal-provider-title').textContent = p ? '✏️ Editar Proveedor' : '➕ Nuevo Proveedor';
        const delBtn = document.getElementById('prov-delete-btn');
        if (delBtn) delBtn.style.display = p ? 'inline-flex' : 'none';
        document.getElementById('modal-provider').classList.add('active');
    },

    handleSaveProvider: async function() {
        const id       = document.getElementById('prov-modal-id').value;
        const nombre   = document.getElementById('prov-nombre').value.trim();
        const alias    = document.getElementById('prov-alias').value.trim();
        const pais     = document.getElementById('prov-pais').value.trim();
        const ciudad   = document.getElementById('prov-ciudad').value.trim();
        const direccion = document.getElementById('prov-direccion').value.trim();
        const estado   = document.getElementById('prov-estado').value;

        if (!nombre) { alert('El nombre del proveedor es obligatorio.'); return; }

        const payload = { nombre, alias: alias || null, pais: pais || null, ciudad: ciudad || null, direccion: direccion || null, estado };

        if (useSupabase) {
            if (id) {
                const { error } = await supabaseClient.from('providers').update(payload).eq('id', id);
                if (error) { alert('Error al guardar: ' + error.message); return; }
            } else {
                const { error } = await supabaseClient.from('providers').insert(payload);
                if (error) { alert('Error al crear: ' + error.message); return; }
            }
            const { data } = await supabaseClient.from('providers').select('*').order('nombre');
            state.providers = data || [];
        }
        this.closeModal('modal-provider');
        this.renderProviders();
        this.renderBodegasAdmin();
    },

    handleDeleteProvider: async function() {
        const id = document.getElementById('prov-modal-id').value;
        if (!id) return;
        if (!confirm('¿Eliminar este proveedor?')) return;
        if (useSupabase) {
            const { error } = await supabaseClient.from('providers').delete().eq('id', id);
            if (error) { alert('Error: ' + error.message); return; }
            state.providers = (state.providers || []).filter(p => p.id !== id);
        }
        this.closeModal('modal-provider');
        this.renderProviders();
        this.renderBodegasAdmin();
    },

    renderBodegasAdmin: function() {
        const filtersEl = document.getElementById('bodega-filters');
        const gridEl    = document.getElementById('bodegas-grid');
        if (!filtersEl || !gridEl) return;

        const FLAG_MAP = {
            'estados unidos': '🇺🇸', 'usa': '🇺🇸',
            'españa': '🇪🇸', 'spain': '🇪🇸',
            'canadá': '🇨🇦', 'canada': '🇨🇦',
            'china': '🇨🇳', 'colombia': '🇨🇴'
        };
        const getFlag = p => {
            const k = (p.pais || '').toLowerCase();
            for (const [key, f] of Object.entries(FLAG_MAP)) { if (k.includes(key)) return f; }
            return '🌎';
        };
        const getSlug = p => (p.alias || p.nombre || '').toLowerCase()
            .normalize('NFD').replace(/[̀-ͯ]/g, '')
            .replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '');

        const providers = [...(state.providers || [])].sort((a, b) =>
            a.estado === b.estado ? 0 : a.estado === 'activo' ? -1 : 1
        );

        // Filtros
        let fHTML = `<button class="bodega-filter-btn active" onclick="filterBodegas('all', this)">🌎 Todas</button>`;
        providers.forEach(p => {
            fHTML += `<button class="bodega-filter-btn" onclick="filterBodegas('${getSlug(p)}', this)">${getFlag(p)} ${p.alias || p.nombre}</button>`;
        });
        filtersEl.innerHTML = fHTML;

        // Cards
        let gHTML = '';
        providers.forEach(p => {
            const f = getFlag(p), s = getSlug(p);
            const activo = p.estado === 'activo';
            const ciudad = [p.ciudad, p.pais].filter(Boolean).join(' — ');
            gHTML += `
            <div class="bodega-card" data-bodega="${s}"
                 style="background:linear-gradient(135deg,#1a1f2e 0%,#0f172a 100%); border:1.5px solid #FF6B2C; color:#f1f5f9;">
                <div class="bodega-card-header">
                    <span class="bodega-flag">${f}</span>
                    <div>
                        <div class="bodega-title" style="color:#fff;">${p.alias || p.nombre}</div>
                        <div class="bodega-subtitle" style="color:#FF6B2C; font-weight:600;">${ciudad || 'Por confirmar'}</div>
                    </div>
                </div>
                ${activo && p.direccion
                    ? `<pre class="bodega-address" style="background:rgba(255,107,44,0.1); border:1px solid rgba(255,107,44,0.3); color:#f1f5f9;">Nombre del Cliente [SU-CASILLERO]\n${p.direccion}</pre>
                       <button class="bodega-copy-btn" onclick="copyBodegaAddress(this)"
                               style="background:#FF6B2C; color:#fff; border-color:#FF6B2C;">Copiar Dirección</button>`
                    : `<pre class="bodega-address" style="background:rgba(255,107,44,0.1); border:1px solid rgba(255,107,44,0.3); color:#94a3b8; font-style:italic;">Dirección pendiente de confirmar.</pre>
                       <button class="bodega-copy-btn" disabled style="opacity:0.4; cursor:not-allowed; background:#FF6B2C; color:#fff; border-color:#FF6B2C;">Próximamente</button>`
                }
            </div>`;
        });
        gridEl.innerHTML = gHTML;
    },

    imprimirCotizacion: function() {
        const d = this._buildCotizData();
        const fmt = (v) => v.toLocaleString('es-CO', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        const trm = d.trm;

        const filas = [
            { label: d.fleteLabel.replace(/&mdash;/g, '—').replace(/&ordf;/g, 'ª').replace(/&times;/g, '×'), usd: d.flete, mostrar: true },
            { label: `IVA (${state.settings.cotizIvaPercent||19}% del valor declarado)`, usd: d.iva, mostrar: d.iva > 0 },
            { label: `Arancel (${state.settings.cotizArancelPercent||10}% del valor declarado)`, usd: d.arancel, mostrar: d.arancel > 0 },
            { label: `Seguro (${d.seguroPercent}% del valor declarado)`, usd: d.seguro, mostrar: d.incluyeSeguro },
            { label: `Servicio de Compra (${d.servicioPercent}%)`, usd: d.servicio, mostrar: d.incluyeServicio },
            { label: `Domicilio (cargo fijo)`, usd: d.domicilio, mostrar: d.incluyeDomicilio },
            { label: 'Otros Cargos', usd: d.otrosCargos, mostrar: d.otrosCargos > 0 },
        ].filter(f => f.mostrar);

        const filasHtml = filas.map(f => `
            <tr><td>${f.label}</td><td>$${f.usd.toFixed(2)}</td><td>$${fmt(Math.round(f.usd * trm))}</td></tr>
        `).join('');

        const fecha = new Date().toLocaleDateString('es-ES', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
        const modoTexto = d.modoTexto.replace(/[≤>]/g, m => m === '≤' ? '≤' : '>');

        const html = `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="UTF-8">
<title>Cotización Pakki Casillero</title>
<style>
    body { font-family: Arial, sans-serif; padding: 40px; color: #0f172a; font-size: 14px; max-width: 700px; margin: 0 auto; }
    h1 { color: #f97316; font-size: 22px; margin: 0 0 4px 0; }
    .subtitle { color: #64748b; font-size: 12px; margin: 0 0 24px 0; }
    .info-box { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 12px 16px; margin-bottom: 24px; }
    .info-box p { margin: 4px 0; font-size: 13px; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 16px; }
    thead tr { background: #0f172a; color: white; }
    th { padding: 10px 12px; text-align: left; font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; }
    td { padding: 10px 12px; border-bottom: 1px solid #e2e8f0; font-size: 13px; }
    .total td { background: #fff7ed; font-weight: 700; font-size: 15px; color: #f97316; border-top: 2px solid #f97316; border-bottom: none; }
    td:not(:first-child), th:not(:first-child) { text-align: right; }
    .footer { margin-top: 24px; font-size: 11px; color: #64748b; border-top: 1px solid #e2e8f0; padding-top: 12px; line-height: 1.6; }
</style>
</head>
<body>
    <h1>Pakki Internacional — Cotización de Envío</h1>
    <p class="subtitle">Generada: ${fecha}</p>
    <div class="info-box">
        <p><strong>Modalidad:</strong> ${modoTexto}</p>
        <p><strong>Valor declarado:</strong> $${d.valorUsd.toFixed(2)} USD</p>
        <p><strong>Peso:</strong> ${d.pesoLbs} Libras</p>
        <p><strong>TRM aplicada:</strong> $${fmt(trm)} COP/USD</p>
    </div>
    <table>
        <thead>
            <tr><th>Concepto</th><th>USD</th><th>COP</th></tr>
        </thead>
        <tbody>
            ${filasHtml}
            <tr class="total">
                <td>TOTAL ESTIMADO</td>
                <td>$${d.totalUsd.toFixed(2)} USD</td>
                <td>$${fmt(Math.round(d.totalUsd * trm))} COP</td>
            </tr>
        </tbody>
    </table>
    <div class="footer">
        * Esta cotización es un estimado. Los valores finales pueden variar según el peso real y normativa aduanera vigente.<br>
        Pakki Internacional — administrativo@yotraigo.com
    </div>
</body>
</html>`;

        const ventana = window.open('', '_blank', 'width=800,height=600');
        ventana.document.write(html);
        ventana.document.close();
        ventana.focus();
        setTimeout(() => ventana.print(), 500);
    },

    // ══ AGENCIAS (Panel Master Pakki) ════════════════════════════════════
    _agencies: [],

    renderAgencias: async function() {
        if (!useSupabase) return;
        const tbody = document.getElementById('agencies-table-body');
        const statsEl = document.getElementById('agencies-stats');
        if (!tbody) return;
        tbody.innerHTML = `<tr><td colspan="6" style="text-align:center;padding:1.5rem;color:var(--text-muted);">Cargando…</td></tr>`;

        const { data: agencies } = await supabaseClient.from('agencies').select('*').order('createdAt');
        this._agencies = agencies || [];

        // Contar usuarios y paquetes por agencia
        const { data: userCounts } = await supabaseClient.from('users').select('agencyId');
        const { data: pkgCounts } = await supabaseClient.from('packages').select('agencyId');

        const countBy = (arr, key) => (arr || []).reduce((acc, row) => {
            const id = row[key]; if (id) acc[id] = (acc[id] || 0) + 1; return acc;
        }, {});
        const uByA = countBy(userCounts, 'agencyId');
        const pByA = countBy(pkgCounts, 'agencyId');

        // Stats summary
        if (statsEl) {
            const total = this._agencies.length;
            const active = this._agencies.filter(a => a.isActive).length;
            const totalUsers = Object.values(uByA).reduce((s, v) => s + v, 0);
            const totalPkgs = Object.values(pByA).reduce((s, v) => s + v, 0);
            statsEl.innerHTML = [
                ['Agencias totales', total, '#6366f1'],
                ['Agencias activas', active, '#22c55e'],
                ['Usuarios totales', totalUsers, '#f97316'],
                ['Paquetes totales', totalPkgs, '#3b82f6'],
            ].map(([label, val, color]) => `
                <div class="card" style="padding:1rem; text-align:center;">
                    <div style="font-size:1.6rem; font-weight:800; color:${color};">${val}</div>
                    <div style="font-size:0.78rem; color:var(--text-muted); margin-top:0.25rem;">${label}</div>
                </div>`).join('');
        }

        if (!this._agencies.length) {
            tbody.innerHTML = `<tr><td colspan="6" style="text-align:center;padding:2rem;color:var(--text-muted);">No hay agencias registradas.</td></tr>`;
            return;
        }

        const typeLabels = { business: 'Business', agent: 'Agent', shopper: 'Shopper' };
        const statusStyles = {
            prospecto:  { bg: '#f1f5f9', color: '#475569', label: 'Prospecto' },
            pendiente:  { bg: '#fef9c3', color: '#a16207', label: 'Pendiente' },
            aprobado:   { bg: '#dbeafe', color: '#1d4ed8', label: 'Aprobado' },
            activo:     { bg: '#dcfce7', color: '#15803d', label: 'Activo' },
            suspendido: { bg: '#fee2e2', color: '#b91c1c', label: 'Suspendido' },
            cerrado:    { bg: '#f1f5f9', color: '#94a3b8', label: 'Cerrado' },
        };

        tbody.innerHTML = this._agencies.map(ag => {
            const users = uByA[ag.id] || 0;
            const pkgs = pByA[ag.id] || 0;
            const st = statusStyles[ag.status] || statusStyles['activo'];
            const statusBadge = `<span style="font-size:0.72rem;font-weight:700;padding:2px 10px;border-radius:20px;background:${st.bg};color:${st.color};">${st.label}</span>`;
            const typeBadge = ag.slug !== 'pakki' ? `<span style="font-size:0.68rem;font-weight:600;padding:1px 7px;border-radius:20px;background:var(--bg-app);color:var(--text-muted);border:1px solid var(--border-color);">${typeLabels[ag.partnerType] || 'Business'}</span>` : '';
            const colorDot = `<span style="display:inline-block;width:14px;height:14px;border-radius:50%;background:${ag.primaryColor||'#6366f1'};vertical-align:middle;margin-right:6px;"></span>`;
            return `
            <tr style="border-bottom:1px solid var(--border-color);">
                <td style="padding:0.75rem 1rem;">
                    ${colorDot}<strong>${ag.name}</strong>
                    ${ag.slug === 'pakki' ? '<span style="margin-left:6px;font-size:0.68rem;background:#ede9fe;color:#7c3aed;padding:1px 7px;border-radius:20px;font-weight:700;">MASTER</span>' : ''}
                    ${typeBadge ? `<br><span style="margin-top:3px;display:inline-block;">${typeBadge}</span>` : ''}
                </td>
                <td style="padding:0.75rem 1rem;">
                    <code style="background:var(--bg-app);padding:2px 8px;border-radius:6px;font-size:0.82rem;">${ag.slug}</code>
                    ${ag.domain ? `<br><span style="font-size:0.75rem;color:var(--text-muted);">${ag.domain}</span>` : ''}
                </td>
                <td style="padding:0.75rem 1rem;text-align:center;font-weight:700;color:var(--primary);">${users}</td>
                <td style="padding:0.75rem 1rem;text-align:center;font-weight:700;color:var(--secondary);">${pkgs}</td>
                <td style="padding:0.75rem 1rem;text-align:center;">${statusBadge}</td>
                <td style="padding:0.75rem 1rem;text-align:center;">
                    ${ag.slug !== 'pakki' ? `<button class="btn btn-secondary btn-sm" onclick="app.openEditAgencyModal('${ag.id}')">✏️ Editar</button>` : '<span style="color:var(--text-muted);font-size:0.78rem;">—</span>'}
                </td>
            </tr>`;
        }).join('');
    },

    agencyTab: function(tab) {
        ['datos','contacto','facturacion','tarifas','bodegas'].forEach(t => {
            document.getElementById(`agency-panel-${t}`).style.display = t === tab ? 'flex' : 'none';
            const btn = document.getElementById(`atab-${t}`);
            btn.style.borderBottomColor = t === tab ? 'var(--primary)' : 'transparent';
            btn.style.color = t === tab ? 'var(--primary)' : 'var(--text-muted)';
        });
        if (tab === 'bodegas') this._loadAgencyBodegasCheckboxes();
    },

    _agencyFormClear: function() {
        document.getElementById('agency-form-id').value = '';
        document.getElementById('agency-form-name').value = '';
        document.getElementById('agency-form-slug').value = '';
        document.getElementById('agency-form-color').value = '#6366f1';
        document.getElementById('agency-form-color-hex').value = '#6366f1';
        document.getElementById('agency-form-color2').value = '#818cf8';
        document.getElementById('agency-form-color2-hex').value = '#818cf8';
        document.getElementById('agency-form-domain').value = '';
        document.getElementById('agency-form-active').checked = true;
        document.getElementById('agency-form-type').value = 'business';
        document.getElementById('agency-form-status').value = 'activo';
        document.getElementById('agency-form-logo').value = '';
        document.getElementById('agency-form-contact-name').value = '';
        document.getElementById('agency-form-contact-email').value = '';
        document.getElementById('agency-form-contact-address').value = '';
        document.getElementById('agency-form-contact-city').value = '';
        document.getElementById('agency-form-contact-country').value = '';
        document.getElementById('agency-form-billing-razon').value = '';
        document.getElementById('agency-form-billing-nit').value = '';
        document.getElementById('agency-form-billing-email').value = '';
        document.getElementById('agency-form-billing-address').value = '';
        document.getElementById('agency-form-billing-city').value = '';
        document.getElementById('agency-form-billing-country').value = '';
        ['at-flete1','at-fleteAd','at-handling','at-seguro','at-combustible',
         'at-umbral','at-iva','at-arancel','at-corpMin','at-corpLb']
            .forEach(id => { const el = document.getElementById(id); if(el) el.value = ''; });
        this.agencyTab('datos');
    },

    _agencyFormFill: function(ag) {
        const s = ag.settings || {};
        document.getElementById('agency-form-id').value = ag.id;
        document.getElementById('agency-form-name').value = ag.name || '';
        document.getElementById('agency-form-slug').value = ag.slug || '';
        document.getElementById('agency-form-color').value = ag.primaryColor || '#6366f1';
        document.getElementById('agency-form-color-hex').value = ag.primaryColor || '#6366f1';
        document.getElementById('agency-form-color2').value = ag.secondaryColor || '#818cf8';
        document.getElementById('agency-form-color2-hex').value = ag.secondaryColor || '#818cf8';
        document.getElementById('agency-form-domain').value = ag.domain || '';
        document.getElementById('agency-form-active').checked = ag.isActive !== false;
        document.getElementById('agency-form-type').value = ag.partnerType || 'business';
        document.getElementById('agency-form-status').value = ag.status || 'activo';
        document.getElementById('agency-form-logo').value = ag.logoUrl || '';
        document.getElementById('agency-form-contact-name').value = ag.contactName || '';
        document.getElementById('agency-form-contact-email').value = ag.contactEmail || '';
        document.getElementById('agency-form-contact-address').value = ag.contactAddress || '';
        document.getElementById('agency-form-contact-city').value = ag.contactCity || '';
        document.getElementById('agency-form-contact-country').value = ag.contactCountry || '';
        document.getElementById('agency-form-billing-razon').value = ag.billingRazonSocial || '';
        document.getElementById('agency-form-billing-nit').value = ag.billingNit || '';
        document.getElementById('agency-form-billing-email').value = ag.billingEmail || '';
        document.getElementById('agency-form-billing-address').value = ag.billingAddress || '';
        document.getElementById('agency-form-billing-city').value = ag.billingCity || '';
        document.getElementById('agency-form-billing-country').value = ag.billingCountry || '';
        const setF = (id, val) => { const el = document.getElementById(id); if(el) el.value = val != null ? val : ''; };
        setF('at-flete1',      s.cotizFletePrimeraLb);
        setF('at-fleteAd',     s.cotizFleteAdicionalLb);
        setF('at-handling',    s.cotizHandling);
        setF('at-seguro',      s.cotizSeguroPercent);
        setF('at-combustible', s.cotizCombustiblePercent);
        setF('at-umbral',      s.vatThresholdUsd);
        setF('at-iva',         s.cotizIvaPercent);
        setF('at-arancel',     s.cotizArancelPercent);
        setF('at-corpMin',     s.cotizCorpMinLbs);
        setF('at-corpLb',      s.cotizCorpLbUsd);
        this.agencyTab('datos');
    },

    _loadAgencyBodegasCheckboxes: async function() {
        const container = document.getElementById('agency-bodegas-list');
        if (!container) return;
        const agId = document.getElementById('agency-form-id').value;
        const ag = this._agencies.find(a => a.id === agId);
        const enabled = (ag && ag.settings && ag.settings.enabledProviders) || [];

        let providers = state.providers || [];
        if (!providers.length && useSupabase) {
            const { data } = await supabaseClient.from('providers').select('id,nombre,alias,ciudad,pais,estado').order('nombre');
            providers = data || [];
        }
        if (!providers.length) { container.innerHTML = '<p style="color:var(--text-muted);font-size:0.85rem;">No hay bodegas registradas.</p>'; return; }

        container.innerHTML = providers.map(p => {
            const isChecked = !agId || enabled.includes(p.id);
            const label = p.alias || p.nombre;
            const loc = [p.ciudad, p.pais].filter(Boolean).join(', ');
            const inactive = p.estado !== 'activo' ? ' <span style="font-size:0.68rem;color:var(--text-muted);">(inactiva)</span>' : '';
            return `
            <label style="display:flex; align-items:center; gap:0.75rem; padding:0.6rem 0.75rem; border:1px solid var(--border-color); border-radius:8px; cursor:pointer; background:var(--bg-app);">
                <input type="checkbox" value="${p.id}" ${isChecked ? 'checked' : ''}
                    style="width:16px;height:16px;accent-color:var(--primary);cursor:pointer;" class="bodega-chk">
                <div>
                    <div style="font-weight:600; font-size:0.88rem;">${label}${inactive}</div>
                    <div style="font-size:0.75rem; color:var(--text-muted);">${loc || '—'}</div>
                </div>
            </label>`;
        }).join('');
    },

    openNewAgencyModal: function() {
        document.getElementById('agency-form-title').textContent = 'Nueva Agencia';
        this._agencyFormClear();
        this.openModal('modal-agency-form');
    },

    openEditAgencyModal: function(id) {
        const ag = this._agencies.find(a => a.id === id);
        if (!ag) return;
        document.getElementById('agency-form-title').textContent = 'Editar Agencia';
        this._agencyFormFill(ag);
        this.openModal('modal-agency-form');
    },

    saveAgency: async function() {
        const id = document.getElementById('agency-form-id').value;
        const name = document.getElementById('agency-form-name').value.trim();
        const slug = document.getElementById('agency-form-slug').value.trim().toLowerCase().replace(/[^a-z0-9-]/g, '-');
        const primaryColor   = document.getElementById('agency-form-color').value;
        const secondaryColor = document.getElementById('agency-form-color2').value || null;
        const domain = document.getElementById('agency-form-domain').value.trim() || null;
        const isActive = document.getElementById('agency-form-active').checked;

        if (!name || !slug) { alert('Nombre y slug son obligatorios.'); return; }

        // Leer tarifas (solo guardar los que tengan valor)
        const getN = id => { const v = document.getElementById(id)?.value; return v !== '' && v != null ? parseFloat(v) : null; };
        const tarifas = {};
        const map = [
            ['cotizFletePrimeraLb','at-flete1'], ['cotizFleteAdicionalLb','at-fleteAd'],
            ['cotizHandling','at-handling'], ['cotizSeguroPercent','at-seguro'],
            ['cotizCombustiblePercent','at-combustible'], ['vatThresholdUsd','at-umbral'],
            ['cotizIvaPercent','at-iva'], ['cotizArancelPercent','at-arancel'],
            ['cotizCorpMinLbs','at-corpMin'], ['cotizCorpLbUsd','at-corpLb']
        ];
        map.forEach(([key, elId]) => { const v = getN(elId); if (v != null) tarifas[key] = v; });

        // Leer bodegas habilitadas
        const bodegaChks = document.querySelectorAll('.bodega-chk');
        const enabledProviders = bodegaChks.length
            ? [...bodegaChks].filter(c => c.checked).map(c => c.value)
            : null;

        // Combinar con settings existentes
        const existing = id ? ((this._agencies.find(a => a.id === id) || {}).settings || {}) : {};
        const newSettings = { ...existing, ...tarifas };
        if (enabledProviders !== null) newSettings.enabledProviders = enabledProviders;

        const partnerType  = document.getElementById('agency-form-type').value;
        const status       = document.getElementById('agency-form-status').value;
        const logoUrl      = document.getElementById('agency-form-logo').value.trim() || null;
        const contactName    = document.getElementById('agency-form-contact-name').value.trim() || null;
        const contactEmail   = document.getElementById('agency-form-contact-email').value.trim() || null;
        const contactAddress = document.getElementById('agency-form-contact-address').value.trim() || null;
        const contactCity    = document.getElementById('agency-form-contact-city').value.trim() || null;
        const contactCountry = document.getElementById('agency-form-contact-country').value.trim() || null;
        const billingRazonSocial = document.getElementById('agency-form-billing-razon').value.trim() || null;
        const billingNit    = document.getElementById('agency-form-billing-nit').value.trim() || null;
        const billingEmail  = document.getElementById('agency-form-billing-email').value.trim() || null;
        const billingAddress= document.getElementById('agency-form-billing-address').value.trim() || null;
        const billingCity   = document.getElementById('agency-form-billing-city').value.trim() || null;
        const billingCountry= document.getElementById('agency-form-billing-country').value.trim() || null;

        const payload = { name, slug, primaryColor, secondaryColor, domain, isActive, partnerType, status, logoUrl,
            contactName, contactEmail, contactAddress, contactCity, contactCountry,
            billingRazonSocial, billingNit, billingEmail, billingAddress, billingCity, billingCountry,
            settings: newSettings };

        let error;
        if (id) {
            ({ error } = await supabaseClient.from('agencies').update(payload).eq('id', id));
        } else {
            ({ error } = await supabaseClient.from('agencies').insert([payload]));
        }

        if (error) { alert(`Error: ${error.message}`); return; }

        this.closeModal('modal-agency-form');
        this.showAlert(`Agencia <strong>${name}</strong> ${id ? 'actualizada' : 'creada'} correctamente.`, 'success');
        await this.renderAgencias();
    },

    _paymentBadge: function(status) {
        const map = {
            pendiente:   { bg: '#fef9c3', color: '#a16207', label: 'Pago pendiente' },
            reportado:   { bg: '#dbeafe', color: '#1d4ed8', label: 'Pago reportado' },
            conciliado:  { bg: '#dcfce7', color: '#15803d', label: 'Conciliado' },
            rechazado:   { bg: '#fee2e2', color: '#b91c1c', label: 'Rechazado' },
            reembolsado: { bg: '#f3e8ff', color: '#7c3aed', label: 'Reembolsado' },
        };
        const s = map[status] || map['pendiente'];
        return `<span style="font-size:0.68rem;font-weight:700;padding:1px 7px;border-radius:20px;background:${s.bg};color:${s.color};margin-top:3px;display:inline-block;">${s.label}</span>`;
    },

    openPaymentModal: function(pkgId) {
        const pkg = state.packages.find(p => p.id === pkgId);
        if (!pkg) return;
        const calc = this.calculatePackageInvoicing(pkg);
        document.getElementById('pay-pkg-id').value = pkgId;
        document.getElementById('pay-pkg-info').textContent = `${pkg.lockerCode} · ${pkg.tracking || '—'} · ${pkg.description || '—'}`;
        document.getElementById('pay-amount').value = calc.totalUsd ? calc.totalUsd.toFixed(2) : '';
        document.getElementById('pay-status').value = pkg.paymentStatus || 'reportado';
        document.getElementById('pay-method').value = '';
        document.getElementById('pay-reference').value = '';
        document.getElementById('pay-notes').value = '';
        this.openModal('modal-payment');
    },

    savePayment: async function() {
        const pkgId    = document.getElementById('pay-pkg-id').value;
        const status   = document.getElementById('pay-status').value;
        const amount   = parseFloat(document.getElementById('pay-amount').value) || 0;
        const method   = document.getElementById('pay-method').value.trim() || null;
        const reference= document.getElementById('pay-reference').value.trim() || null;
        const notes    = document.getElementById('pay-notes').value.trim() || null;
        const pkg      = state.packages.find(p => p.id === pkgId);
        if (!pkg) return;

        const paymentId = `PAY-${Date.now()}`;
        const payload = {
            id: paymentId,
            lockerCode: pkg.lockerCode,
            packageId: pkgId,
            agencyId: pkg.agencyId || null,
            amount,
            currency: 'USD',
            status,
            method,
            reference,
            notes,
            reportedAt: status === 'reportado' ? new Date().toISOString() : null,
            confirmedAt: status === 'conciliado' ? new Date().toISOString() : null,
        };

        if (useSupabase) {
            const { error: errPay } = await supabaseClient.from('payments').insert([payload]);
            if (errPay) { alert(`Error al guardar pago: ${errPay.message}`); return; }
            const { error: errPkg } = await supabaseClient.from('packages')
                .update({ paymentStatus: status, paymentId, invoiceStatus: status === 'conciliado' ? 'Pagado' : pkg.invoiceStatus })
                .eq('id', pkgId);
            if (errPkg) { alert(`Error al actualizar paquete: ${errPkg.message}`); return; }
        }

        const p = state.packages.find(p => p.id === pkgId);
        if (p) { p.paymentStatus = status; if (status === 'conciliado') p.invoiceStatus = 'Pagado'; }

        this.closeModal('modal-payment');
        this.showAlert(`Pago <strong>${status}</strong> registrado correctamente.`, 'success');
        this.renderPackagesList();
        this.updateMetrics();
    }
};

function adminLogout() {
    if (app._autoRefreshTimer) clearInterval(app._autoRefreshTimer);
    sessionStorage.removeItem('pakki_admin_auth');
    location.reload();
}

// Admin auth gate
async function hashPassword(pwd) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(pwd));
    return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2,'0')).join('');
}

async function checkAdminAuth() {
    const input = document.getElementById('admin-pwd-input');
    const errEl = document.getElementById('login-gate-error');
    const btn   = document.querySelector('#admin-login-gate button');
    if (!input) return;
    const pwd = input.value;
    if (!pwd) return;
    if (btn) btn.disabled = true;
    try {
        const inputHash = await hashPassword(pwd);
        const { data, error } = await supabaseClient
            .from('settings')
            .select('admin_password_hash')
            .eq('id', 'global')
            .single();
        if (error || !data || !data.admin_password_hash) {
            errEl.textContent = 'No se pudo verificar la contraseña. Intenta de nuevo.';
            errEl.style.display = 'block';
        } else if (inputHash === data.admin_password_hash) {
            sessionStorage.setItem('pakki_admin_auth', '1');
            document.getElementById('admin-login-gate').style.display = 'none';
            app.init();
        } else {
            errEl.textContent = 'Contraseña incorrecta. Intenta de nuevo.';
            errEl.style.display = 'block';
            input.value = '';
            input.focus();
        }
    } catch(e) {
        errEl.textContent = 'Error de conexión. Recarga la página.';
        errEl.style.display = 'block';
    } finally {
        if (btn) btn.disabled = false;
    }
}

// Start application
document.addEventListener('DOMContentLoaded', () => {
    if (sessionStorage.getItem('pakki_admin_auth') === '1') {
        document.getElementById('admin-login-gate').style.display = 'none';
        app.init();
    } else {
        document.getElementById('admin-login-gate').style.display = 'flex';
        setTimeout(() => document.getElementById('admin-pwd-input')?.focus(), 100);
    }
});

// Populate data-label for icon tooltips (sidebar icon-only mode on small phones)
document.querySelectorAll('.menu-item a').forEach(link => {
    const span = link.querySelector('span');
    if (span) link.setAttribute('data-label', span.textContent.trim());
});

function filterBodegas(key, btn) {
    document.querySelectorAll('#bodega-filters .bodega-filter-btn').forEach(b => b.classList.remove('active'));
    if (btn) btn.classList.add('active');
    document.querySelectorAll('#bodegas-grid .bodega-card').forEach(card => {
        card.classList.toggle('hidden', key !== 'all' && card.dataset.bodega !== key);
    });
}

function copyBodegaAddress(btn) {
    const pre = btn.closest('.bodega-card').querySelector('.bodega-address');
    navigator.clipboard.writeText(pre.textContent.trim()).then(() => {
        btn.textContent = '¡Copiado!';
        btn.classList.add('copied');
        setTimeout(() => { btn.textContent = 'Copiar Dirección'; btn.classList.remove('copied'); }, 2000);
    });
}

// Retorna la TRM del servicio (oficial + $300 margen, redondeada al $100 superior)
// Fallback: TRM configurada en settings o $4.000
async function getLiveTRM() {
    try {
        const res = await fetch(
            'https://www.datos.gov.co/resource/32sa-8pi3.json?$limit=1&$order=vigenciadesde+DESC',
            { headers: { 'Accept': 'application/json' } }
        );
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const data = await res.json();
        if (data && data.length > 0 && data[0].valor) {
            const trm = parseFloat(data[0].valor);
            return Math.ceil((trm + 300) / 100) * 100;
        }
    } catch (e) { /* silencioso */ }
    return (state && state.settings && state.settings.trm) || 4000;
}

async function loadTRM(spanId) {
    const el = document.getElementById(spanId);
    if (!el) return;
    try {
        const res = await fetch(
            'https://www.datos.gov.co/resource/32sa-8pi3.json?$limit=1&$order=vigenciadesde+DESC',
            { headers: { 'Accept': 'application/json' } }
        );
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const data = await res.json();
        if (data && data.length > 0 && data[0].valor) {
            const trm = parseFloat(data[0].valor);
            const trmServicio = Math.ceil((trm + 300) / 100) * 100;
            el.innerHTML = 'COP <strong>$' + trmServicio.toLocaleString('es-CO', { minimumFractionDigits: 0, maximumFractionDigits: 0 }) + '</strong>';
        } else {
            el.textContent = 'TRM no disponible';
        }
    } catch (e) {
        el.textContent = 'TRM no disponible';
    }
}
