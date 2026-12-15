// Abre archivo base64 como Blob (evita bloqueo de Chrome con data: URLs)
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
        a.href = url; a.target = '_blank'; a.rel = 'noopener';
        if (fileName) a.download = fileName;
        document.body.appendChild(a); a.click(); document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(url), 10000);
    } catch(e) { alert('No se pudo abrir el archivo.'); }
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

// Muestra popup informativo al seleccionar tipo de envío en Miami
function showShippingTypeInfo(type) {
    if (!type) return;
    const SHIPPING_INFO = {
        'Persona Natural': {
            title: '🏠 Casillero Persona Natural',
            color: '#6366f1',
            items: [
                'Máximo <strong>6 artículos de la misma referencia</strong> por envío.',
                'Peso total del paquete <strong>menor a 110 libras (50 kg)</strong>.',
                'Ninguna arista (lado) del paquete puede superar <strong>150 cm</strong>.',
                'El valor total de los artículos <strong>no debe superar los $2,000 USD</strong>.',
            ],
            note: 'Ideal para compras personales y uso doméstico.'
        },
        'Corporativo': {
            title: '🏢 Casillero Corporativo',
            color: '#f97316',
            items: [
                'Diseñado para <strong>emprendedores y comerciantes</strong>.',
                'Permite <strong>consolidación de mercancía</strong> de múltiples proveedores.',
                '<strong>Sin límite de peso ni dimensiones</strong>.',
                'Tarifa especial: <strong>mínimo 10 libras a $8 USD por libra</strong>.',
                'Sin aplicación de IVA ni arancel adicional.',
            ],
            note: 'Ideal para negocios, reventas y compras al por mayor.'
        }
    };
    const info = SHIPPING_INFO[type];
    if (!info) return;
    document.getElementById('msti-title').innerHTML = info.title;
    const itemsHtml = info.items.map(i =>
        `<li style="margin-bottom:0.5rem; line-height:1.5;">${i}</li>`
    ).join('');
    document.getElementById('msti-body').innerHTML = `
        <div style="border-left:4px solid ${info.color}; padding:0.75rem 1rem; background:var(--bg-app); border-radius:0 8px 8px 0; margin-bottom:1rem;">
            <p style="font-size:0.85rem; font-weight:600; color:${info.color}; margin-bottom:0.5rem;">Condiciones del servicio</p>
            <ul style="margin:0; padding-left:1.25rem; font-size:0.85rem; color:var(--text-primary);">${itemsHtml}</ul>
        </div>
        <p style="font-size:0.8rem; color:var(--text-muted); text-align:center;">${info.note}</p>
    `;
    clientApp.openModal('modal-shipping-type-info');
}

function fmtCOP(usdVal) {
    const trm = _liveTRM || (state && state.settings && state.settings.trm) || 4000;
    return `$${Math.round(usdVal * trm).toLocaleString('es-CO')} COP`;
}

function toggleClientCarrierOther(sel) {
    const inp = document.getElementById('cprealert-carrier-other');
    if (!inp) return;
    const isOther = sel.value === 'Otro';
    inp.style.display = isOther ? 'block' : 'none';
    inp.required = isOther;
    if (!isOther) inp.value = '';
}

// Supabase connection (same credentials as admin panel)
const SUPABASE_URL = "https://lgxxhcewflxailjthwwp.supabase.co";
const SUPABASE_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImxneHhoY2V3Zmx4YWlsanRod3dwIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYzMDQyNDUsImV4cCI6MjExMTg4MDI0NX0.WnbDdreqqBiqf56fMTmGT9C9QB6QcsTy0fBS-pIyyE8";

// ── Email service (misma URL que admin) ──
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

if (typeof supabase !== 'undefined') {
    useSupabase = true;
    supabaseClient = supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
}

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
async function loadAgency() {
    if (!useSupabase) {
        state.agencyId = null;
        state.agency   = { slug: 'pakki', name: 'Pakki Casillero', primaryColor: '#6366f1' };
        _applyClientBranding();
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
    _applyClientBranding();
}

function _applyClientBranding() {
    const ag = state.agency;
    if (!ag) return;
    const isPakki = ag.slug === 'pakki';
    const color  = ag.primaryColor   || '#6366f1';
    const color2 = ag.secondaryColor || '#818cf8';

    // CSS vars de color
    document.documentElement.style.setProperty('--primary', color);
    document.documentElement.style.setProperty('--secondary', color2);
    const hex = color.replace('#','');
    const r = parseInt(hex.substring(0,2),16), g = parseInt(hex.substring(2,4),16), b = parseInt(hex.substring(4,6),16);
    document.documentElement.style.setProperty('--primary-light', `rgba(${r},${g},${b},0.12)`);
    document.documentElement.style.setProperty('--primary-border', `rgba(${r},${g},${b},0.25)`);

    // Título de la pestaña
    if (!isPakki) document.title = `Portal de Clientes | ${ag.name}`;

    // Sidebar logo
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

    // Login card logo
    const loginLogo = document.querySelector('.login-logo');
    if (loginLogo) {
        loginLogo.style.display = '';
        if (!isPakki && ag.logoUrl) {
            loginLogo.innerHTML = `<img src="${ag.logoUrl}" alt="${ag.name}" style="max-width:120px;max-height:70px;object-fit:contain;border-radius:8px;">`;
            loginLogo.style.cssText = `background:${color};border-radius:16px;padding:0.75rem 1rem;display:flex;align-items:center;justify-content:center;width:auto;height:auto;min-width:80px;`;
        } else {
            loginLogo.innerHTML = (ag.name || 'P')[0].toUpperCase();
            loginLogo.style.cssText = '';
        }
    }

    // Subtítulo login
    const loginSub = document.querySelector('.login-subtitle');
    if (loginSub && !isPakki) loginSub.textContent = `Ingresa a tu casillero internacional ${ag.name}`;

    // Título login
    const loginTitle = document.querySelector('.login-title');
    if (loginTitle && !isPakki) loginTitle.textContent = `Portal de Clientes`;

    // WhatsApp FAB — usa color secundario
    const waBtn = document.getElementById('whatsapp-fab');
    if (waBtn && !isPakki) {
        waBtn.style.background = color2;
        waBtn.style.boxShadow = `0 4px 16px ${color2}66`;
    }
}

// Customer Portal Application logic
let state = {
    users: [],
    prealerts: [],
    packages: [],
    purchaseRequests: [],
    settings: {
        baseRatePerLb: 4.50,
        handlingFee: 3.00,
        insurancePercent: 2.0,
        fuelSurchargePercent: 5.0,
        vatThresholdUsd: 200,
        vatPercent: 19
    },
    agencyId: null,
    agency: null
};

let loggedUser = null;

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

// Muestra datos del caché local al instante mientras Supabase responde
function _loadCachedStateClient() {
    const saved = localStorage.getItem('pakki_locker_state_cache');
    if (saved) {
        try {
            const cached = JSON.parse(saved);
            if (cached.users)    state.users    = cached.users;
            if (cached.prealerts) state.prealerts = cached.prealerts;
            if (cached.packages)  state.packages  = cached.packages;
            if (cached.purchaseRequests) state.purchaseRequests = cached.purchaseRequests;
            if (cached.providers) state.providers = cached.providers;
            if (cached.settings)  state.settings  = cached.settings;
        } catch(e) {}
    }
}

// Load state from Supabase or localStorage
let _loadGlobalStateRunning = false;
async function loadGlobalState() {
    if (_loadGlobalStateRunning) return;
    _loadGlobalStateRunning = true;
    try {
    if (useSupabase) {
        try {
            const lc = loggedUser ? loggedUser.lockerCode : null;
            const { data: users } = await supabaseClient.from('users').select('*').eq('lockerCode', lc);
            // Sin invoiceFileData — se carga solo cuando el cliente hace clic en "Ver"
            const { data: prealerts } = await supabaseClient.from('prealerts')
                .select('id,lockerCode,tracking,carrier,value,description,invoiceName,status,dateCreated,store,weightLbs,deliveryCity,shippingType,invoiceFileName,invoiceFileUrl,deliveryAddress,observations')
                .eq('lockerCode', lc);
            const { data: packages } = await supabaseClient.from('packages')
                .select('id,lockerCode,tracking,status,carrier,description,weightLbs,lengthIn,widthIn,heightIn,value,dateReceived,invoiceStatus,domicilioCOP,freightOverride,handlingOverride,insuranceOverride,fuelOverride,taxOverride,paymentProofFileName,paymentProofFileUrl,store,outboundCarrier,outboundGuide')
                .eq('lockerCode', lc);
            const { data: settingsRow } = await supabaseClient.from('settings').select('*').eq('id','global').single();

            state.users = users || [];
            state.prealerts = prealerts || [];
            state.packages = packages || [];
            if (settingsRow) state.settings = settingsRow;

            // Sin purchaseInvoiceFileData — se carga solo bajo demanda
            const { data: purchaseRequests } = await supabaseClient.from('purchase_requests')
                .select('id,lockerCode,clientName,dateCreated,status,url,productName,characteristics,quantity,store,estimatedWeightLbs,buyerName,deliveryCity,insure,purchaseInvoiceFileName,purchaseInvoiceDriveUrl,purchaseInvoiceDriveFileName,quoteAmount,quoteCommission,quoteTotal,quoteNotes,quoteDate,quoteStatus')
                .eq('lockerCode', lc);
            state.purchaseRequests = purchaseRequests || [];
            const { data: providers } = await supabaseClient.from('providers').select('*').order('nombre');
            state.providers = providers || [];

            // Guardar caché para carga instantánea
            try { localStorage.setItem('pakki_locker_state_cache', JSON.stringify(state)); } catch(e) {}
            return;
        } catch (err) {
            console.warn('Supabase error, manteniendo datos actuales:', err.message);
            // NO limpiar state — mantener lo que ya hay visible
        }
    }

    // localStorage fallback
    const saved = localStorage.getItem('pakki_locker_state');
    if (saved) {
        state = JSON.parse(saved);
        if (!state.purchaseRequests) state.purchaseRequests = [];
    } else {
        state.users = SEED_USERS;
        state.prealerts = SEED_PREALERTS;
        state.packages = SEED_PACKAGES;
        state.purchaseRequests = [];
        saveGlobalState();
    }
    } finally { _loadGlobalStateRunning = false; }
}

// Save state back to localStorage
function saveGlobalState() {
    localStorage.setItem('pakki_locker_state', JSON.stringify(state));
}

const clientApp = {
    _registeringPrealert: false,
    _autoRefreshTimer: null,
    _startAutoRefresh: function() {
        if (this._autoRefreshTimer) clearInterval(this._autoRefreshTimer);
        setTimeout(() => {
            this._autoRefreshTimer = setInterval(async () => {
                if (!loggedUser || document.visibilityState === 'hidden') return;
                await loadGlobalState();
                this.renderAll();
            }, 2 * 60 * 1000); // 2 minutos
        }, 90 * 1000); // espera 90s antes del primer disparo
    },
    _stopAutoRefresh: function() {
        if (this._autoRefreshTimer) { clearInterval(this._autoRefreshTimer); this._autoRefreshTimer = null; }
    },
    init: async function() {
        await loadAgency();
        await loadGlobalState();
        _liveTRM = await getLiveTRM();
        this.setupAuth();
        this.setupNavigation();
        this.setupEventListeners();

        const options = { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' };
        document.getElementById('client-current-date').textContent = new Date().toLocaleDateString('es-ES', options);

        loadTRM('client-trm-display');
    },

    setupAuth: function() {
        const session = sessionStorage.getItem('pakki_logged_user');
        if (session) {
            loggedUser = JSON.parse(session);
            // Verify user still exists in database
            const userExists = state.users.find(u => u.lockerCode === loggedUser.lockerCode);
            if (userExists) {
                loggedUser = userExists; // use updated db info
                this.showDashboard();
            } else {
                this.logout();
            }
        } else {
            this.showLogin();
        }
    },

    showLogin: function() {
        document.getElementById('login-section').style.display = 'flex';
        document.getElementById('app-section').style.display = 'none';
        document.body.className = 'login-body';
    },

    showDashboard: function() {
        document.getElementById('login-section').style.display = 'none';
        document.getElementById('app-section').style.display = 'grid';
        document.body.className = '';
        this._startAutoRefresh();
        
        // Populate profile info
        document.getElementById('client-name').textContent = loggedUser.name;
        document.getElementById('client-locker-display').textContent = loggedUser.lockerCode;
        
        // Set initials for avatar
        const initials = loggedUser.name.split(' ').map(n => n[0]).join('').slice(0, 2).toUpperCase();
        document.getElementById('client-avatar').textContent = initials;

        this.renderAll();
    },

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
        document.querySelectorAll('.menu-item').forEach(m => m.classList.remove('active'));
        const activeMenuItem = document.querySelector(`.menu-item[data-tab="${tabId}"]`);
        if (activeMenuItem) activeMenuItem.classList.add('active');

        document.querySelectorAll('.tab-content').forEach(panel => panel.classList.remove('active'));
        const targetPanel = document.getElementById(tabId);
        if (targetPanel) {
            targetPanel.classList.add('active');

            const headerTitle = document.getElementById('client-page-title');
            const headerSub = document.getElementById('client-page-subtitle');

            if (tabId === 'tab-client-dashboard') {
                headerTitle.textContent = "Mi Casillero";
                headerSub.textContent = "Monitorea tus entregas y prealerta tus compras desde el exterior.";
            } else if (tabId === 'tab-client-prealerts') {
                headerTitle.textContent = "Crear Prealerta";
                headerSub.textContent = "Notifica la llegada de compras pendientes a la bodega en Miami.";
                // Pre-cargar ciudad y dirección del usuario
                if (loggedUser) {
                    const cityEl = document.getElementById('cprealert-city');
                    const addrEl = document.getElementById('cprealert-delivery-address');
                    if (cityEl && loggedUser.city) cityEl.value = loggedUser.city;
                    if (addrEl && !addrEl.value && loggedUser.address) addrEl.value = loggedUser.address;
                }
                initCityAutocomplete();
                initOfficePickupCheckbox();
                renderShippingTypeCards();
            } else if (tabId === 'tab-client-packages') {
                headerTitle.textContent = "Mis Paquetes";
                headerSub.textContent = "Rastrea la ubicación y estado de transporte de tus paquetes en tiempo real.";
            } else if (tabId === 'tab-client-billing') {
                headerTitle.textContent = "Mis Liquidaciones / Cobros";
                headerSub.textContent = "Facturación detallada y montos pendientes de pago.";
            } else if (tabId === 'tab-client-buyforme') {
                headerTitle.textContent = "Compramos por Ti";
                headerSub.textContent = "Solicita la compra de productos en tiendas de EE.UU. y te los enviamos a Colombia.";
                this.prefillBuyForMeForm();
            }

            await loadGlobalState();
            this.renderAll();
        }
    },

    setupEventListeners: function() {
        // Registration form submit
        document.getElementById('form-register').addEventListener('submit', async (e) => {
            e.preventDefault();
            await this.handleRegisterRequest();
        });

        // Login form submit
        document.getElementById('form-login-client').addEventListener('submit', async (e) => {
            e.preventDefault();
            await this.handleLogin();
        });

        // Logout button
        document.getElementById('btn-logout').addEventListener('click', () => {
            this.logout();
        });

        // Prealert Form Submit
        document.getElementById('form-client-prealert').addEventListener('submit', (e) => {
            e.preventDefault();
            this.handleRegisterPrealert();
        });

        // Buy For Me form submit
        document.getElementById('form-buyforme').addEventListener('submit', (e) => {
            e.preventDefault();
            this.handleRegisterPurchaseRequest();
        });
    },

    showAlert: function(message, type = 'success') {
        const container = document.getElementById('client-alerts-container');
        const alert = document.createElement('div');
        alert.className = `alert alert-${type}`;
        alert.innerHTML = `
            <span>${message}</span>
            <button style="margin-left: auto; background:none; border:none; cursor:pointer; font-weight:bold; color:inherit;" onclick="this.parentElement.remove()">&times;</button>
        `;
        container.appendChild(alert);
        
        setTimeout(() => {
            alert.style.opacity = '0';
            alert.style.transition = 'opacity 0.5s ease';
            setTimeout(() => alert.remove(), 500);
        }, 5000);
    },

    handleRegisterRequest: async function() {
        const msgEl   = document.getElementById('register-msg');
        const btn     = document.getElementById('btn-register-submit');
        const origTxt = btn.textContent;

        const showMsg = (text, ok) => {
            msgEl.style.display = 'block';
            msgEl.style.background = ok ? '#dcfce7' : '#fee2e2';
            msgEl.style.color      = ok ? '#166534' : '#991b1b';
            msgEl.style.border     = `1px solid ${ok ? '#86efac' : '#fca5a5'}`;
            msgEl.innerHTML = text;
        };

        const name    = document.getElementById('reg-name').value.trim();
        const docType = document.getElementById('reg-doc-type').value;
        const doc     = document.getElementById('reg-doc').value.trim();
        const email   = document.getElementById('reg-email').value.trim();
        const phone   = document.getElementById('reg-phone').value.trim();
        const city    = document.getElementById('reg-city').value.trim();
        const notes   = document.getElementById('reg-notes').value.trim();

        btn.disabled = true;
        btn.textContent = 'Creando casillero…';
        msgEl.style.display = 'none';

        if (!useSupabase) {
            showMsg('No hay conexión con la base de datos. Intenta más tarde.', false);
            btn.disabled = false; btn.textContent = origTxt;
            return;
        }

        // Verificar duplicado por documento O por correo
        const { data: byDoc }   = await supabaseClient.from('users').select('id, lockerCode').eq('doc', doc);
        const { data: byEmail } = await supabaseClient.from('users').select('id, lockerCode').ilike('email', email);

        if ((byDoc && byDoc.length > 0) || (byEmail && byEmail.length > 0)) {
            showMsg(
                'Ya existe un casillero con ese documento o correo. ' +
                '<br><a href="tracking.html#locker" style="color:#1d4ed8; font-weight:600;">🔍 Recuperar mi casillero</a>',
                false
            );
            btn.disabled = false; btn.textContent = origTxt;
            return;
        }

        // Generar código de casillero: buscar el mayor número PAKKIXXXXX existente e incrementar
        const { data: allUsers } = await supabaseClient.from('users').select('lockerCode');
        const maxNum = (allUsers || []).reduce((max, u) => {
            const m = (u.lockerCode || '').match(/PAKKI(\d+)/i);
            return m ? Math.max(max, parseInt(m[1])) : max;
        }, 50191);
        const lockerCode = `PAKKI${maxNum + 1}`;
        const today = new Date().toISOString().split('T')[0];

        const newUser = {
            id:          `user_${Date.now()}`,
            name,
            doc,
            email,
            phone,
            city,
            lockerCode,
            dateCreated: today,
            agencyId: state.agencyId || undefined
        };

        const { error } = await supabaseClient.from('users').insert([newUser]);
        if (error) {
            console.error('Register error:', error);
            showMsg(`Error al crear el casillero: ${error.message}. Intenta de nuevo o contáctanos.`, false);
            btn.disabled = false; btn.textContent = origTxt;
            return;
        }

        // Éxito — mostrar casillero asignado
        const nameParts  = name.trim().split(/\s+/);
        const firstName  = nameParts[0] || '';
        const shortName  = nameParts.length >= 3
            ? `${nameParts[0]} ${nameParts[Math.ceil(nameParts.length / 2)]}`
            : nameParts.length === 2 ? `${nameParts[0]} ${nameParts[1]}` : firstName;
        document.getElementById('form-register').innerHTML = `
            <div style="text-align:center; padding:1.5rem 1rem;">
                <div style="font-size:2.5rem; margin-bottom:0.5rem;">🎉</div>
                <h4 style="color:var(--text-primary); margin:0 0 0.25rem;">¡Bienvenido, ${firstName}!</h4>
                <p style="color:var(--text-muted); font-size:0.82rem; margin:0 0 1.25rem;">Tu casillero fue creado. Guarda estos datos para ingresar:</p>

                <div style="background:var(--bg-app); border:2px solid var(--primary); border-radius:10px;
                            padding:1rem 1.25rem; margin-bottom:1.25rem; text-align:left;">
                    <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:0.6rem;">
                        <span style="font-size:0.75rem; color:var(--text-muted); text-transform:uppercase; letter-spacing:0.05em;">Código de Casillero</span>
                        <strong style="font-size:1.3rem; color:var(--primary); letter-spacing:0.05em;">${lockerCode}</strong>
                    </div>
                    <div style="display:flex; justify-content:space-between; align-items:center;">
                        <span style="font-size:0.75rem; color:var(--text-muted); text-transform:uppercase; letter-spacing:0.05em;">Contraseña (N° Documento)</span>
                        <strong style="font-size:1rem; color:var(--text-primary);">${doc}</strong>
                    </div>
                </div>

                <div style="background:#f0fdf4; border:1px solid #86efac; border-radius:8px;
                            padding:0.7rem 1rem; font-size:0.78rem; color:#166534; text-align:left; margin-bottom:1.25rem;">
                    📍 <strong>Tu dirección en Miami:</strong><br>
                    ${shortName} / ${lockerCode}<br>
                    ${(() => { const p = (state.providers || []).find(x => (x.alias||'').toLowerCase().includes('express')); return p && p.direccion ? p.direccion : '8524 NW 61st ST, Suite 105 · Miami, FL 33195'; })()}
                </div>

                <a href="index.html" class="btn btn-primary" style="width:100%; display:block;">
                    Ingresar a mi Portal →
                </a>
            </div>`;
    },

    handleLogin: async function() {
        const emailInput = document.getElementById('login-email').value.trim().toLowerCase();
        const docInput   = document.getElementById('login-doc').value.trim();
        const errorEl    = document.getElementById('login-error');
        const btn        = document.querySelector('#form-login-client button[type="submit"]');

        btn.disabled = true;
        btn.textContent = 'Verificando…';
        errorEl.style.display = 'none';

        let user = null;

        if (useSupabase) {
            const { data } = await supabaseClient
                .from('users')
                .select('*')
                .ilike('email', emailInput)
                .eq('doc', docInput);
            if (data && data.length > 0) user = data[0];
        } else {
            user = state.users.find(u =>
                (u.email || '').toLowerCase() === emailInput && u.doc === docInput
            );
        }

        btn.disabled = false;
        btn.textContent = 'Iniciar Sesión';

        if (user) {
            loggedUser = user;
            sessionStorage.setItem('pakki_logged_user', JSON.stringify(user));
            errorEl.style.display = 'none';
            this.showDashboard();
            this.showAlert(`¡Bienvenido de nuevo, <strong>${user.name}</strong>!`, 'success');
        } else {
            errorEl.textContent = 'Correo o contraseña incorrectos. Verifica tus datos.';
            errorEl.style.display = 'block';
        }
    },

    logout: function() {
        this._stopAutoRefresh();
        sessionStorage.removeItem('pakki_logged_user');
        loggedUser = null;
        this.showLogin();
    },

    // Invoicing calculations
    calculatePackageInvoicing: function(pkg) {
        // Mezclar settings globales con tarifas de la agencia (agencia tiene prioridad)
        const s = { ...state.settings, ...(state.agency && state.agency.settings ? state.agency.settings : {}) };

        const volWeight = parseFloat(((pkg.lengthIn * pkg.widthIn * pkg.heightIn) / 166).toFixed(2));
        const chargeableWeight = parseFloat((pkg.weightLbs || 0).toFixed(2));

        const primeraLbRate   = s.cotizFletePrimeraLb   || 5;
        const adicionalLbRate = s.cotizFleteAdicionalLb  || 3.50;
        const w = chargeableWeight;
        const freightCalc = w <= 0 ? 0
            : w <= 1 ? primeraLbRate
            : primeraLbRate + (w - 1) * adicionalLbRate;

        const insuranceCalc = 0;
        const fuelCalc = 0;
        const handlingCalc = 0;

        const ivaPercent     = s.cotizIvaPercent     !== undefined ? s.cotizIvaPercent     : 19;
        const arancelPercent = s.cotizArancelPercent !== undefined ? s.cotizArancelPercent : 10;
        const aplicaImpuestos = pkg.value >= (s.vatThresholdUsd || 200);
        const taxCalc = aplicaImpuestos ? pkg.value * ((ivaPercent + arancelPercent) / 100) : 0;

        const freight  = pkg.freightOverride   != null ? pkg.freightOverride   : parseFloat(freightCalc.toFixed(2));
        const insurance= pkg.insuranceOverride != null ? pkg.insuranceOverride : parseFloat(insuranceCalc.toFixed(2));
        const fuel     = pkg.fuelOverride      != null ? pkg.fuelOverride      : parseFloat(fuelCalc.toFixed(2));
        const tax      = pkg.taxOverride       != null ? pkg.taxOverride       : parseFloat(taxCalc.toFixed(2));
        const handling = pkg.handlingOverride  != null ? pkg.handlingOverride  : parseFloat(handlingCalc.toFixed(2));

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
            aplicaImpuestos, ivaPercent, arancelPercent
        };
    },

    // RENDER LOGIC
    renderAll: function() {
        if (!loggedUser) return;
        this.renderDashboard();
        this.renderPrealerts();
        this.renderPackages();
        this.renderBilling();
        this.renderMyPurchaseRequests();
        this._applyInputSanitization();
    },

    // Permite solo caracteres seguros en todos los campos de texto del módulo cliente
    _applyInputSanitization: function() {
        const ALLOWED = /[^a-zA-ZáéíóúÁÉÍÓÚñÑüÜ0-9\s\-\+\.#\$=_\/,@]/g;
        document.querySelectorAll('input[type="text"], input[type="email"], textarea')
            .forEach(el => {
                if (el.dataset.sanitized) return;
                el.dataset.sanitized = '1';
                el.addEventListener('input', function() {
                    const pos = this.selectionStart;
                    const cleaned = this.value.replace(ALLOWED, '');
                    if (cleaned !== this.value) {
                        this.value = cleaned;
                        try { this.setSelectionRange(pos - 1, pos - 1); } catch(e) {}
                    }
                });
            });
    },

    renderDashboard: function() {
        // Welcome bar info
        document.getElementById('welcome-message').textContent = `¡Hola, ${loggedUser.name}!`;
        document.getElementById('welcome-locker').textContent = loggedUser.lockerCode;
        document.getElementById('welcome-city').textContent = loggedUser.city;

        // Custom Address display — primer nombre + primer apellido + código casillero
        // Para nombres colombianos (N1 N2 A1 A2): words[0] + words[ceil(len/2)] = N1 + A1
        const nameParts = (loggedUser.name || '').trim().split(/\s+/);
        const shortName = nameParts.length >= 3
            ? `${nameParts[0]} ${nameParts[Math.ceil(nameParts.length / 2)]}`
            : nameParts.length === 2
            ? `${nameParts[0]} ${nameParts[1]}`
            : nameParts[0] || '';
        const esCorp = loggedUser.clientType === 'corporativo';

        // Bodegas — render dinámico desde providers (activos, Business solo corporativos)
        const clBodegasGrid = document.getElementById('cl-bodegas-grid');
        if (clBodegasGrid) {
            const FLAG_MAP = { 'estados unidos':'🇺🇸','usa':'🇺🇸','españa':'🇪🇸','spain':'🇪🇸','canadá':'🇨🇦','canada':'🇨🇦','china':'🇨🇳','colombia':'🇨🇴' };
            const getFlag = p => { const k = (p.pais||'').toLowerCase(); for (const [key,f] of Object.entries(FLAG_MAP)) { if (k.includes(key)) return f; } return '🌎'; };
            const enabledIds = state.agency && state.agency.settings && state.agency.settings.enabledProviders;
            const activeProviders = (state.providers || [])
                .filter(p => p.estado === 'activo')
                .filter(p => !enabledIds || enabledIds.includes(p.id))
                .filter(p => {
                    const isBusiness = (p.alias||'').toLowerCase().includes('business');
                    return isBusiness ? esCorp : true;
                });
            clBodegasGrid.innerHTML = activeProviders.map(p => {
                const flag = getFlag(p);
                const ciudad = [p.ciudad, p.pais].filter(Boolean).join(' — ');
                const addressContent = p.direccion
                    ? `<strong>${shortName} [${loggedUser.lockerCode}]</strong>\n${p.direccion}`
                    : 'Dirección pendiente de confirmar.';
                return `
                <div class="bodega-card" style="background:linear-gradient(135deg,#1a1f2e 0%,#0f172a 100%); border:1.5px solid #FF6B2C; color:#f1f5f9;">
                    <div class="bodega-card-header">
                        <span class="bodega-flag">${flag}</span>
                        <div>
                            <div class="bodega-title" style="color:#fff;">${p.alias || p.nombre}</div>
                            <div class="bodega-subtitle" style="color:#FF6B2C; font-weight:600;">${ciudad || 'Por confirmar'}</div>
                        </div>
                    </div>
                    <pre class="bodega-address" style="background:rgba(255,107,44,0.1); border:1px solid rgba(255,107,44,0.3); color:#f1f5f9;">${addressContent}</pre>
                    <div style="margin-top:0.6rem; font-size:0.75rem; color:#94a3b8; display:flex; flex-direction:column; gap:0.2rem;">
                        <span>⚠️ Incluye tu código de casillero al lado de tu nombre.</span>
                        <span>🚚 Prealerta el tracking para agilizar el despacho.</span>
                    </div>
                    ${p.direccion
                        ? `<button class="bodega-copy-btn" onclick="copyBodegaAddressClient(this)" style="margin-top:0.75rem; background:#FF6B2C; color:#fff; border-color:#FF6B2C;">Copiar Dirección</button>`
                        : `<button class="bodega-copy-btn" disabled style="margin-top:0.75rem; opacity:0.4; cursor:not-allowed; background:#FF6B2C; color:#fff; border-color:#FF6B2C;">Próximamente</button>`
                    }
                </div>`;
            }).join('');
        }

        const waBtn = document.getElementById('whatsapp-fab');
        if (waBtn) {
            const msg = encodeURIComponent(`Hola Pakki, soy ${shortName} [${loggedUser.lockerCode}], necesito ayuda.`);
            waBtn.href = `https://wa.me/573174250144?text=${msg}`;
        }

        // Metrics calculations
        const myPackages = state.packages.filter(p => p.lockerCode === loggedUser.lockerCode);
        document.getElementById('cmetric-total-packages').textContent = myPackages.length;

        const inMiami = myPackages.filter(p => p.status === 'En Bodega Miami').length;
        document.getElementById('cmetric-warehouse-packages').textContent = inMiami;

        const bogotaEl = document.getElementById('cmetric-bogota-packages');
        if (bogotaEl) bogotaEl.textContent = myPackages.filter(p => p.status === 'En Bodega Bogotá').length;

        // Sum of unpaid invoices
        let unpaidTotal = 0;
        myPackages.forEach(p => {
            if (p.invoiceStatus !== 'Pagado') {
                const pricing = this.calculatePackageInvoicing(p);
                unpaidTotal += pricing.total;
            }
        });
        const trm = _liveTRM || state.settings.trm || 4000;
        document.getElementById('cmetric-billing-due').innerHTML = `$${unpaidTotal.toFixed(2)} USD<br><small style="font-size:0.7em; opacity:0.8; font-weight:500;">≈ $${Math.round(unpaidTotal * trm).toLocaleString('es-CO')} COP</small>`;

        // Dashboard short list of packages
        const tbody = document.getElementById('table-client-recent-packages');
        tbody.innerHTML = '';
        
        const recent = [...myPackages].reverse().slice(0, 4);
        if (recent.length === 0) {
            tbody.innerHTML = `<tr><td colspan="5" style="text-align:center; color:var(--text-muted);">No tienes paquetes registrados.</td></tr>`;
            return;
        }

        recent.forEach(pkg => {
            const pricing = this.calculatePackageInvoicing(pkg);
            let badgeClass = 'badge-neutral';
            if (pkg.status === 'En Bodega Miami') badgeClass = 'badge-warning';
            if (pkg.status === 'En Tránsito a Colombia') badgeClass = 'badge-info';
            if (pkg.status === 'Listo para Entrega') badgeClass = 'badge-success';
            if (pkg.status === 'Entregado') badgeClass = 'badge-success';

            const tr = document.createElement('tr');
            tr.innerHTML = `
                <td>${pkg.dateReceived}</td>
                <td style="font-family:monospace; font-size:0.8rem;">${pkg.tracking}</td>
                <td>${pkg.description}</td>
                <td>${pricing.chargeableWeight} lbs</td>
                <td><span class="badge ${badgeClass}">${pkg.status}</span></td>
            `;
            tbody.appendChild(tr);
        });
    },

    renderPrealerts: function() {
        const container = document.getElementById('client-prealerts-list');
        container.innerHTML = '';

        const myPrealerts = state.prealerts.filter(p => p.lockerCode === loggedUser.lockerCode);
        
        if (myPrealerts.length === 0) {
            container.innerHTML = `<p style="text-align:center; padding:2rem; color:var(--text-muted);">No has registrado ninguna prealerta.</p>`;
            return;
        }

        [...myPrealerts].reverse().forEach(pre => {
            const statusBadge = pre.status === 'Pendiente' ? 'badge-warning' : 'badge-success';
            const card = document.createElement('div');
            card.className = 'card';
            card.style.padding = '1rem';
            card.style.borderLeft = `4px solid ${pre.status === 'Pendiente' ? 'var(--warning)' : 'var(--success)'}`;
            
            const fileLink = (pre.invoiceFileUrl || pre.invoiceFileName)
                ? `<a href="#" onclick="openPrealertFile('${pre.id}');return false;" style="color:var(--primary); font-weight:600;">📎 ${pre.invoiceFileName || 'Ver soporte'}</a>`
                : '<span style="color:var(--text-muted);">Sin soporte</span>';

            const preShortId = '#' + String(pre.id || '').slice(-6).toUpperCase();
            card.innerHTML = `
                <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:0.5rem;">
                    <div style="display:flex; align-items:center; gap:0.5rem;">
                        <span class="badge ${statusBadge}">${pre.status}</span>
                        <span style="font-size:0.72rem; color:var(--text-muted); font-family:monospace;">${preShortId}</span>
                    </div>
                    <span style="font-size:0.75rem; color:var(--text-muted);">${pre.dateCreated}</span>
                </div>
                <h4 style="font-size:0.9rem; font-family:var(--font-heading); margin-bottom:0.4rem;">Tracking: ${pre.tracking}</h4>
                <div style="font-size:0.8rem; color:var(--text-muted); display:flex; flex-direction:column; gap:0.2rem;">
                    <p><strong>Tienda:</strong> ${pre.store || '—'} &nbsp;|&nbsp; <strong>Transporte:</strong> ${pre.carrier}</p>
                    <p><strong>Producto:</strong> ${pre.description}</p>
                    <p><strong>Valor declarado:</strong> $${parseFloat(pre.value||0).toFixed(2)} USD &nbsp;|&nbsp; <strong>Peso est.:</strong> ${pre.weightLbs ? pre.weightLbs + ' Lbs' : '—'}</p>
                    <p><strong>Ciudad entrega:</strong> ${pre.deliveryCity || '—'} &nbsp;|&nbsp; <strong>Tipo envío:</strong> ${pre.shippingType ? `<span style="color:${pre.shippingType==='Corporativo'?'var(--secondary)':'var(--primary)'}; font-weight:600;">${pre.shippingType}</span>` : '—'}</p>
                    <p><strong>Soporte:</strong> ${fileLink}</p>
                </div>
                ${pre.status === 'Pendiente' ? `
                <div style="display:flex; gap:0.5rem; margin-top:0.6rem; padding-top:0.6rem; border-top:1px solid var(--border-color);">
                    <button class="btn btn-secondary btn-sm" onclick="clientApp.openEditPrealert('${pre.id}')">✏️ Editar</button>
                    <button class="btn btn-sm" style="background:var(--danger,#ef4444); color:#fff; border:none;"
                        onclick="clientApp.handleDeletePrealert('${pre.id}')">🗑 Eliminar</button>
                </div>` : ''}
            `;
            container.appendChild(card);
        });
    },

    handleRegisterPrealert: async function() {
        if (this._registeringPrealert) return;
        this._registeringPrealert = true;
        const submitBtn = document.querySelector('#form-client-prealert button[type="submit"]');
        if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = 'Guardando...'; }
        try {
            await this._doRegisterPrealert();
        } finally {
            this._registeringPrealert = false;
            if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = 'Registrar Prealerta'; }
        }
    },

    _doRegisterPrealert: async function() {
        const tracking = document.getElementById('cprealert-tracking').value.trim();
        const store = document.getElementById('cprealert-store').value.trim();
        const carrierSel = document.getElementById('cprealert-carrier');
        const carrierOther = document.getElementById('cprealert-carrier-other');
        const carrier = carrierSel.value === 'Otro'
            ? (carrierOther.value.trim() || (() => { carrierOther.setCustomValidity('Ingresa el nombre de la transportadora.'); carrierOther.reportValidity(); return null; })())
            : carrierSel.value;
        if (!carrier) return;
        const value = parseFloat(document.getElementById('cprealert-value').value);
        const _wRaw = parseFloat(document.getElementById('cprealert-weight').value);
        const weightLbs = _wRaw ? Math.round(_wRaw) : null;
        const description = document.getElementById('cprealert-desc').value.trim();
        const deliveryCity = document.getElementById('cprealert-city').value;
        const deliveryAddress = document.getElementById('cprealert-delivery-address').value.trim();
        const shippingType = document.getElementById('cprealert-shipping-type').value;
        if (!shippingType) {
            alert('Por favor selecciona la dirección de envío en Miami (elige cuál dirección usaste).');
            document.getElementById('shipping-type-cards').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
            return;
        }

        if (value > 2000) {
            alert('⚠️ El Valor Declarado supera los $2,000 USD.\n\nEste envío requiere un cambio de modalidad. Por favor comunícate con Pakki para asistirte.');
            document.getElementById('cprealert-value').focus();
            return;
        }
        if (weightLbs && weightLbs > 110) {
            alert('⚠️ El peso supera las 110 Lbs.\n\nEste envío requiere un cambio de modalidad. Por favor comunícate con Pakki para asistirte.');
            document.getElementById('cprealert-weight').focus();
            return;
        }

        // Handle file upload → Supabase Storage / base64 fallback
        let invoiceFileName = '';
        let invoiceFileUrl = '';
        let invoiceFileData = '';
        const fileInput = document.getElementById('cprealert-file');
        if (fileInput && fileInput.files[0]) {
            const file = fileInput.files[0];
            if (file.size > 5 * 1024 * 1024) {
                this.showAlert('El archivo supera el límite de 5 MB. Elige un archivo más pequeño.', 'warning');
                return;
            }
            invoiceFileName = file.name;
            if (useSupabase) {
                try {
                    invoiceFileUrl = await uploadInvoiceToStorage(file, loggedUser.lockerCode);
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

        // Reload from Supabase before checking duplicates
        await loadGlobalState();

        const exists = state.prealerts.some(p => p.tracking.toLowerCase() === tracking.toLowerCase());
        if (exists) {
            this.showAlert('Ya registraste una prealerta con este número de tracking.', 'danger');
            return;
        }

        const _now = new Date();
        const _pad = n => String(n).padStart(2, '0');
        const todayStr = `${_now.getFullYear()}-${_pad(_now.getMonth()+1)}-${_pad(_now.getDate())} ${_pad(_now.getHours())}:${_pad(_now.getMinutes())}`;

        const newPre = {
            id: `pre_${Date.now()}`,
            lockerCode: loggedUser.lockerCode,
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
            const { error } = await supabaseClient.from('prealerts').insert([newPre]);
            if (error) {
                this.showAlert(`Error al guardar la prealerta: ${error.message}`, 'danger');
                return;
            }
            await loadGlobalState();
        } else {
            state.prealerts.push(newPre);
            saveGlobalState();
        }

        this.showAlert(`Prealerta para tracking <strong>${tracking}</strong> creada con éxito.`, 'success');
        if (loggedUser && loggedUser.email) sendEmail({ tipo: 'prealerta', email: loggedUser.email, nombre: loggedUser.name, lockerCode: loggedUser.lockerCode, tracking, store, description, value: value || 0, city: deliveryCity });
        document.getElementById('form-client-prealert').reset();
        toggleClientCarrierOther(carrierSel);

        this.renderPrealerts();
        this.renderDashboard();
    },

    renderPackages: function() {
        const container = document.getElementById('client-packages-detailed-list');
        container.innerHTML = '';

        const myPackages = state.packages.filter(p => p.lockerCode === loggedUser.lockerCode);

        if (myPackages.length === 0) {
            container.innerHTML = `<p style="text-align:center; padding:2rem; color:var(--text-muted);">No tienes paquetes registrados en bodega o tránsito.</p>`;
            return;
        }

        [...myPackages].reverse().forEach(pkg => {
            const pricing = this.calculatePackageInvoicing(pkg);
            
            // Build the tracking timeline state indexes
            let stepIndex = 0; // default bodega miami
            if (pkg.status === 'En Bodega Miami') stepIndex = 0;
            else if (pkg.status === 'En Tránsito a Colombia') stepIndex = 1;
            else if (pkg.status === 'Nacionalización') stepIndex = 2;
            else if (pkg.status === 'Listo para Entrega') stepIndex = 3;
            else if (pkg.status === 'Entregado') stepIndex = 4;

            const isStepClass = (idx) => {
                if (idx < stepIndex) return 'completed';
                if (idx === stepIndex) return (pkg.status === 'Entregado') ? 'completed' : 'active';
                return '';
            };

            const card = document.createElement('div');
            card.className = 'card';
            card.innerHTML = `
                <div style="display:flex; justify-content:space-between; align-items:flex-start; flex-wrap:wrap; border-bottom:1px solid var(--border-color); padding-bottom:0.75rem; margin-bottom:1rem;">
                    <div>
                        <h3 style="font-size:1.05rem; font-family:var(--font-heading); color:var(--primary); margin-bottom:0.25rem;">Tracking: ${pkg.tracking}</h3>
                        <p style="font-size:0.85rem; font-weight:600;">${pkg.description}</p>
                    </div>
                    <div style="text-align:right;">
                        <span class="badge ${pkg.status === 'Entregado' ? 'badge-success' : 'badge-warning'}">${pkg.status}</span>
                        <p style="font-size:0.75rem; color:var(--text-muted); margin-top:0.25rem;">Recibido: ${pkg.dateReceived}</p>
                    </div>
                </div>
                
                <div style="display:grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap:1rem; font-size:0.85rem; margin-bottom:1.5rem;">
                    <div><span>Transportadora:</span> <strong>${pkg.carrier}</strong></div>
                    <div><span>Peso Físico:</span> <strong>${pkg.weightLbs} Lbs</strong></div>
                    <div><span>Peso Volumétrico:</span> <strong>${pricing.volWeight} Lbs</strong></div>
                    <div><span>Peso a Facturar:</span> <strong style="color:var(--secondary);">${pricing.chargeableWeight} Lbs</strong></div>
                </div>

                <!-- Horizontal Timeline -->
                <div class="timeline-container">
                    <div class="timeline">
                        <div class="timeline-step ${isStepClass(0)}">
                            <div class="step-node">1</div>
                            <div class="step-label">Bodega Miami</div>
                        </div>
                        <div class="timeline-step ${isStepClass(1)}">
                            <div class="step-node">2</div>
                            <div class="step-label">En Tránsito</div>
                        </div>
                        <div class="timeline-step ${isStepClass(2)}">
                            <div class="step-node">3</div>
                            <div class="step-label">Aduana</div>
                        </div>
                        <div class="timeline-step ${isStepClass(3)}">
                            <div class="step-node">4</div>
                            <div class="step-label">Listo Entrega</div>
                        </div>
                        <div class="timeline-step ${isStepClass(4)}">
                            <div class="step-node">5</div>
                            <div class="step-label">Entregado</div>
                        </div>
                    </div>
                </div>
            `;
            container.appendChild(card);
        });
    },

    renderBilling: function() {
        const tbody = document.getElementById('table-client-billing-body');
        tbody.innerHTML = '';

        const myPackages = state.packages.filter(p => p.lockerCode === loggedUser.lockerCode);

        if (myPackages.length === 0) {
            tbody.innerHTML = `<tr><td colspan="10" style="text-align:center; color:var(--text-muted);">No tienes facturas generadas.</td></tr>`;
            return;
        }

        myPackages.forEach(pkg => {
            const pricing = this.calculatePackageInvoicing(pkg);
            const statusBadge = pkg.invoiceStatus === 'Pagado' ? 'badge-success' : 'badge-warning';

            const tr = document.createElement('tr');
            tr.innerHTML = `
                <td><strong>INV-${pkg.id.split('_')[1]}</strong></td>
                <td>${pkg.dateReceived}</td>
                <td>
                    <span style="font-size:0.8rem; font-family:monospace; font-weight:600;">${pkg.tracking}</span><br>
                    <span style="font-size:0.75rem; color:var(--text-muted);">${pkg.description}</span>
                </td>
                <td>${pricing.chargeableWeight} Lbs</td>
                <td>$${pkg.value.toFixed(2)}<br><small style="color:var(--text-muted); font-size:0.78rem;">${fmtCOP(pkg.value)}</small></td>
                <td>$${pricing.freight.toFixed(2)}</td>
                <td>$${(pricing.tax + pricing.insurance).toFixed(2)}</td>
                <td><strong style="color:var(--secondary); font-size:0.95rem;">$${pricing.total.toFixed(2)} USD${pkg.domicilioCOP ? `<br><small style="color:var(--warning); font-size:0.75rem;">+ $${Math.round(pkg.domicilioCOP).toLocaleString('es-CO')} COP dom.</small>` : ''}</strong><br><small style="color:var(--text-muted); font-size:0.78rem;">${pkg.domicilioCOP ? '$'+(Math.round(pricing.total * (_liveTRM || (state.settings && state.settings.trm) || 4000)) + Math.round(pkg.domicilioCOP)).toLocaleString('es-CO')+' COP' : fmtCOP(pricing.total)}</small></td>
                <td><span class="badge ${statusBadge}">${pkg.invoiceStatus || 'Pendiente'}</span></td>
                <td>
                    <button class="btn btn-secondary btn-sm" onclick="clientApp.viewInvoiceDetail('${pkg.id}')">Ver Prefactura</button>
                </td>
            `;
            tbody.appendChild(tr);
        });
    },

    viewInvoiceDetail: function(pkgId) {
        const pkg = state.packages.find(p => p.id === pkgId);
        if (!pkg) return;

        const calc = this.calculatePackageInvoicing(pkg);
        const s = state.settings;
        
        const body = document.getElementById('modal-client-invoice-body');
        
        body.innerHTML = `
            <div class="invoice-detail">
                <div class="invoice-header">
                    <div class="invoice-header-left">
                        <h4>PAKKI LIQUIDACIÓN</h4>
                        <p style="font-size:0.75rem; color:var(--text-muted);">Ref: INV-${pkg.id.split('_')[1]}</p>
                    </div>
                    <div class="invoice-header-right">
                        <span class="badge ${pkg.invoiceStatus === 'Pagado' ? 'badge-success' : 'badge-warning'}">${pkg.invoiceStatus || 'Pendiente'}</span>
                        <p style="font-size:0.75rem; color:var(--text-muted); margin-top:0.25rem;">Fecha: ${pkg.dateReceived}</p>
                    </div>
                </div>
                
                <div>
                    <h5 class="invoice-section-title">Datos de Entrega</h5>
                    <div class="invoice-grid">
                        <div class="invoice-grid-item"><span>Destinatario:</span> ${loggedUser.name}</div>
                        <div class="invoice-grid-item"><span>Casillero:</span> <strong style="color:var(--primary);">${pkg.lockerCode}</strong></div>
                        <div class="invoice-grid-item"><span>Ciudad:</span> ${loggedUser.city}</div>
                        <div class="invoice-grid-item" style="grid-column: 1 / -1;"><span>Dirección:</span> ${loggedUser.address}</div>
                    </div>
                </div>

                <div>
                    <h5 class="invoice-section-title">Detalle de Mercancía</h5>
                    <div class="invoice-grid">
                        <div class="invoice-grid-item"><span>Tracking:</span> ${pkg.tracking}</div>
                        <div class="invoice-grid-item"><span>Descripción:</span> ${pkg.description}</div>
                        <div class="invoice-grid-item"><span>Valor Declarado:</span> $${pkg.value.toFixed(2)} USD <small style="color:var(--text-muted);">(${fmtCOP(pkg.value)})</small></div>
                    </div>
                </div>

                <div>
                    <h5 class="invoice-section-title">Desglose de Pesos</h5>
                    <table class="invoice-table">
                        <thead>
                            <tr>
                                <th>Peso Físico</th>
                                <th>Dimensiones</th>
                                <th>Peso Volumétrico *</th>
                                <th>Peso Liquidable</th>
                            </tr>
                        </thead>
                        <tbody>
                            <tr>
                                <td>${pkg.weightLbs} Lbs</td>
                                <td>${pkg.lengthIn}"x${pkg.widthIn}"x${pkg.heightIn}"</td>
                                <td>${calc.volWeight} Lbs</td>
                                <td><strong style="color:var(--secondary);">${calc.chargeableWeight} Lbs</strong></td>
                            </tr>
                        </tbody>
                    </table>
                    <p style="font-size:0.65rem; color:var(--text-muted); margin-top:0.25rem;">* Fórmula Volumétrica: (Largo x Ancho x Alto) / 166.</p>
                </div>

                <div>
                    <h5 class="invoice-section-title">Detalle del Cobro</h5>
                    <div class="invoice-total-section">
                        <div class="invoice-total-row">
                            <span>Flete (${calc.chargeableWeight <= 1 ? '1ª Lb $'+calc.primeraLbRate.toFixed(2) : '1ª Lb $'+calc.primeraLbRate.toFixed(2)+' + '+(calc.chargeableWeight-1).toFixed(0)+' Lbs × $'+calc.adicionalLbRate.toFixed(2)}):</span>
                            <span>$${calc.freight.toFixed(2)} <small style="display:block; color:var(--text-muted); font-size:0.82em;">${fmtCOP(calc.freight)}</small></span>
                        </div>
                        ${calc.insurance > 0 ? `
                        <div class="invoice-total-row">
                            <span>Seguro Comercial:</span>
                            <span>$${calc.insurance.toFixed(2)} <small style="display:block; color:var(--text-muted); font-size:0.82em;">${fmtCOP(calc.insurance)}</small></span>
                        </div>` : ''}
                        ${calc.fuel > 0 ? `
                        <div class="invoice-total-row">
                            <span>Recargo Combustible:</span>
                            <span>$${calc.fuel.toFixed(2)} <small style="display:block; color:var(--text-muted); font-size:0.82em;">${fmtCOP(calc.fuel)}</small></span>
                        </div>` : ''}
                        ${calc.handling > 0 ? `
                        <div class="invoice-total-row">
                            <span>Manejo Bodega:</span>
                            <span>$${calc.handling.toFixed(2)} <small style="display:block; color:var(--text-muted); font-size:0.82em;">${fmtCOP(calc.handling)}</small></span>
                        </div>` : ''}
                        <div class="invoice-total-row">
                            <span>IVA + Arancel (${calc.aplicaImpuestos ? calc.ivaPercent+'+'+calc.arancelPercent+'% del valor' : 'Exento < $'+(s.vatThresholdUsd||200)}):</span>
                            <span>$${calc.tax.toFixed(2)} <small style="display:block; color:var(--text-muted); font-size:0.82em;">${fmtCOP(calc.tax)}</small></span>
                        </div>
                        ${pkg.domicilioCOP ? `
                        <div class="invoice-total-row">
                            <span>Domicilio (cobro local):</span>
                            <span><strong>$${Math.round(pkg.domicilioCOP).toLocaleString('es-CO')} COP</strong></span>
                        </div>` : ''}
                        <div class="invoice-total-row grand-total">
                            <span>TOTAL NETO A PAGAR:</span>
                            <span>$${calc.total.toFixed(2)} USD<br><span style="font-size:0.88em;">${pkg.domicilioCOP ? `$${(Math.round(calc.total * (_liveTRM || s.trm || 4000)) + Math.round(pkg.domicilioCOP)).toLocaleString('es-CO')} COP <small style="font-weight:400; display:block;">${fmtCOP(calc.total)} flete + $${Math.round(pkg.domicilioCOP).toLocaleString('es-CO')} domicilio</small>` : fmtCOP(calc.total)}</span></span>
                        </div>
                    </div>
                    <p style="font-size:0.7rem; color:var(--text-muted); margin-top:0.75rem;">TRM aplicada: $${(_liveTRM || s.trm || 4000).toLocaleString('es-CO')} COP/USD · TRM del día</p>
                </div>
            </div>
        `;
        
        this.openModal('modal-client-invoice-detail');
    },

    openModal: function(modalId) {
        document.getElementById(modalId).classList.add('active');
    },

    closeModal: function(modalId) {
        document.getElementById(modalId).classList.remove('active');
    },

    printInvoice: function() {
        window.print();
    },

    prefillBuyForMeForm: function() {
        if (!loggedUser) return;
        const buyerField = document.getElementById('bfm-buyer');
        const cityField = document.getElementById('bfm-city');
        if (buyerField && !buyerField.value) buyerField.value = loggedUser.name;
        if (cityField && !cityField.value) cityField.value = loggedUser.city;
    },

    handleRegisterPurchaseRequest: async function() {
        const url = document.getElementById('bfm-url').value.trim();
        const productName = document.getElementById('bfm-name').value.trim();
        const characteristics = document.getElementById('bfm-chars').value.trim();
        const quantity = parseInt(document.getElementById('bfm-qty').value);
        const store = document.getElementById('bfm-store').value.trim();
        const estimatedWeightLbs = parseFloat(document.getElementById('bfm-weight').value);
        const buyerName = document.getElementById('bfm-buyer').value.trim();
        const deliveryCity = document.getElementById('bfm-city').value.trim();
        const insure = document.getElementById('bfm-insure').checked;

        const todayStr = new Date().toISOString().split('T')[0];

        const newRequest = {
            id: `pr_${Date.now()}`,
            lockerCode: loggedUser.lockerCode,
            clientName: loggedUser.name,
            dateCreated: todayStr,
            status: 'Pendiente',
            url,
            productName,
            characteristics,
            quantity,
            store,
            estimatedWeightLbs,
            buyerName,
            deliveryCity,
            insure,
            agencyId: state.agencyId || undefined
        };

        if (useSupabase) {
            const { error } = await supabaseClient.from('purchase_requests').insert([newRequest]);
            if (error) {
                this.showAlert(`Error al enviar solicitud: ${error.message}`, 'danger');
                return;
            }
            // Reload from Supabase to sync
            const { data: prs } = await supabaseClient.from('purchase_requests').select('*');
            state.purchaseRequests = prs || [];
        } else {
            state.purchaseRequests.push(newRequest);
            saveGlobalState();
        }

        this.showAlert(`Solicitud para <strong>${productName}</strong> enviada con éxito. El equipo Pakki la procesará pronto.`, 'success');
        document.getElementById('form-buyforme').reset();
        this.prefillBuyForMeForm();
        this.renderMyPurchaseRequests();
    },

    renderMyPurchaseRequests: function() {
        if (!loggedUser) return;
        const container = document.getElementById('client-buyforme-list');
        if (!container) return;

        const myRequests = (state.purchaseRequests || []).filter(r => r.lockerCode === loggedUser.lockerCode);

        if (myRequests.length === 0) {
            container.innerHTML = `<p style="text-align:center; padding:2rem; color:var(--text-muted);">No tienes solicitudes de compra activas.</p>`;
            return;
        }

        container.innerHTML = '';
        [...myRequests].reverse().forEach(req => {
            const statusColors = {
                'Pendiente': { badge: 'badge-warning', border: 'var(--warning)' },
                'En Proceso': { badge: 'badge-info', border: 'var(--info)' },
                'Completado': { badge: 'badge-success', border: 'var(--success)' },
                'Cancelado': { badge: 'badge-danger', border: 'var(--danger)' }
            };
            const sc = statusColors[req.status] || statusColors['Pendiente'];

            let quoteHtml = '';
            if (req.quoteStatus === 'sent') {
                quoteHtml = `
                    <div style="margin-top:0.75rem; padding:0.85rem; background:#eff6ff; border:1.5px solid #93c5fd; border-radius:8px;">
                        <p style="font-weight:700; color:#1d4ed8; margin-bottom:0.5rem; font-size:0.9rem;">💰 Cotización disponible</p>
                        <div style="font-size:0.85rem; color:#374151; display:flex; flex-direction:column; gap:0.2rem; margin-bottom:0.6rem;">
                            <div style="display:flex; justify-content:space-between;"><span>Costo artículo:</span><strong>$${(req.quoteAmount || 0).toFixed(2)} USD</strong></div>
                            <div style="display:flex; justify-content:space-between;"><span>Comisión:</span><strong>$${(req.quoteCommission || 0).toFixed(2)} USD</strong></div>
                            <div style="display:flex; justify-content:space-between; font-size:1rem; padding-top:0.4rem; border-top:1px solid #bfdbfe;"><span><strong>Total a pagar:</strong></span><strong style="color:#1d4ed8;">$${(req.quoteTotal || 0).toFixed(2)} USD</strong></div>
                            ${req.quoteNotes ? `<p style="margin-top:0.3rem; color:#6b7280; font-size:0.78rem;">Obs: ${req.quoteNotes}</p>` : ''}
                        </div>
                        <div style="display:flex; gap:0.5rem;">
                            <button class="btn btn-primary btn-sm" style="flex:1;" onclick="clientApp.respondToQuote('${req.id}', 'accepted')">✓ Aceptar</button>
                            <button class="btn btn-secondary btn-sm" style="flex:1;" onclick="clientApp.respondToQuote('${req.id}', 'rejected')">✗ Rechazar</button>
                        </div>
                    </div>`;
            } else if (req.quoteStatus === 'accepted') {
                quoteHtml = `<div style="margin-top:0.6rem; padding:0.5rem 0.75rem; background:#f0fdf4; border:1px solid #bbf7d0; border-radius:8px; font-size:0.82rem; color:#166534;">✓ Cotización aceptada · Total: <strong>$${(req.quoteTotal || 0).toFixed(2)} USD</strong></div>`;
            } else if (req.quoteStatus === 'rejected') {
                quoteHtml = `<div style="margin-top:0.6rem; padding:0.5rem 0.75rem; background:#fef2f2; border:1px solid #fecaca; border-radius:8px; font-size:0.82rem; color:#991b1b;">✗ Cotización rechazada — contáctanos si tienes dudas.</div>`;
            }

            const card = document.createElement('div');
            card.className = 'card';
            card.style.cssText = `padding: 1rem; border-left: 4px solid ${sc.border};`;
            card.innerHTML = `
                <div style="display:flex; justify-content:space-between; align-items:flex-start; margin-bottom:0.5rem;">
                    <div>
                        <span class="badge ${sc.badge}" style="margin-bottom:0.25rem;">${req.status}</span>
                        <h4 style="font-size:0.95rem; font-family:var(--font-heading); margin:0;">${req.productName}</h4>
                    </div>
                    <span style="font-size:0.75rem; color:var(--text-muted);">${req.dateCreated}</span>
                </div>
                <div style="font-size:0.8rem; color:var(--text-muted); display:flex; flex-direction:column; gap:0.2rem;">
                    <p><strong>Tienda:</strong> ${req.store} &nbsp;|&nbsp; <strong>Cantidad:</strong> ${req.quantity} &nbsp;|&nbsp; <strong>Peso est.:</strong> ${req.estimatedWeightLbs} Lbs</p>
                    <p><strong>Características:</strong> ${req.characteristics}</p>
                    <p><strong>Seguro:</strong> ${req.insure ? 'Sí' : 'No'} &nbsp;|&nbsp; <strong>Ciudad entrega:</strong> ${req.deliveryCity}</p>
                    <a href="${req.url}" target="_blank" rel="noopener" style="color:var(--primary); font-size:0.78rem; word-break:break-all;">Ver producto ↗</a>
                </div>
                ${quoteHtml}
            `;
            container.appendChild(card);
        });
    },

    respondToQuote: async function(prId, response) {
        const label = response === 'accepted' ? 'aceptar' : 'rechazar';
        if (!confirm(`¿Deseas ${label} esta cotización?`)) return;
        const updates = { quoteStatus: response };
        if (supabaseClient) {
            const { error } = await supabaseClient.from('purchase_requests').update(updates).eq('id', prId);
            if (error) { alert('Error al guardar tu respuesta: ' + error.message); return; }
        }
        const idx = (state.purchaseRequests || []).findIndex(r => r.id === prId);
        if (idx !== -1) state.purchaseRequests[idx].quoteStatus = response;
        this.renderMyPurchaseRequests();
    },

    // ===== COTIZADOR =====
    _cotizMode: 'natural',

    setCotizMode: function(mode) {
        const btnNat  = document.getElementById('cl-btn-mode-natural');
        const btnCorp = document.getElementById('cl-btn-mode-corp');
        if (!btnNat) return;

        // Bloquear modo corporativo si el cliente no tiene acceso
        const esCorp = loggedUser && loggedUser.clientType === 'corporativo';
        if (!esCorp) {
            btnCorp.disabled = true;
            btnCorp.title = 'Disponible solo para Aliados Comerciales. Contacta a Pakki para activarlo.';
            btnCorp.style.opacity = '0.4';
            btnCorp.style.cursor = 'not-allowed';
            mode = 'natural'; // forzar natural
        } else {
            btnCorp.disabled = false;
            btnCorp.title = '';
            btnCorp.style.opacity = '1';
            btnCorp.style.cursor = 'pointer';
        }

        this._cotizMode = mode;
        const isNatural = mode === 'natural';
        btnNat.style.background = isNatural ? 'var(--primary)' : 'var(--bg-secondary)';
        btnNat.style.color = isNatural ? '#fff' : 'var(--text-muted)';
        btnCorp.style.background = !isNatural ? 'var(--secondary)' : 'var(--bg-secondary)';
        btnCorp.style.color = !isNatural ? '#fff' : 'var(--text-muted)';

        const s = state.settings || {};
        const infoEl = document.getElementById('cl-cot-mode-info');
        if (!infoEl) return;
        if (isNatural) {
            infoEl.style.background = '#eff6ff'; infoEl.style.color = '#1e40af'; infoEl.style.borderColor = '#bfdbfe';
            infoEl.innerHTML = `<strong>Persona Natural:</strong> 1ª libra $${(s.cotizFletePrimeraLb||5).toFixed(2)} USD + adicionales $${(s.cotizFleteAdicionalLb||3.50).toFixed(2)} USD. Si el valor declarado es <strong>igual o mayor a $200 USD</strong> se aplican automáticamente IVA ${s.cotizIvaPercent||19}% + Arancel ${s.cotizArancelPercent||10}%.`;
        } else {
            infoEl.style.background = '#f0fdf4'; infoEl.style.color = '#166534'; infoEl.style.borderColor = '#bbf7d0';
            infoEl.innerHTML = `<strong>Corporativo:</strong> Sistema de consolidación internacional con tarifas preferenciales desde <strong>$${(s.cotizCorpLbUsd||8).toFixed(2)} USD/lb</strong>. <strong>Sin IVA ni Arancel</strong> · Cotización a la medida según tu volumen y frecuencia de importación.`;
        }
        const resultsCard = document.getElementById('cl-cot-results-card');
        if (resultsCard) resultsCard.style.display = 'none';
    },

    _buildCotizData: function() {
        const valorUsd = parseFloat(document.getElementById('cl-cot-valor').value) || 0;
        const pesoLbs = parseFloat(document.getElementById('cl-cot-peso').value) || 0;
        const otrosCargos = parseFloat(document.getElementById('cl-cot-otros-cargos').value) || 0;
        const incluyeSeguro = document.getElementById('cl-cot-chk-seguro').checked;
        const incluyeDomicilio = document.getElementById('cl-cot-chk-domicilio').checked;
        const incluyeServicio = document.getElementById('cl-cot-chk-servicio').checked;
        const s = state.settings || {};
        const trm = _liveTRM || s.trm || 4000;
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
            modoTexto = `Persona Natural${!aplicaImpuestos ? ' (valor < $200 USD — sin impuestos)' : ` (valor ≥ $200 USD — IVA ${ivaPercent}% + Arancel ${arancelPercent}%)`}`;
        }

        const seguro = incluyeSeguro ? valorUsd * (seguroPercent / 100) : 0;
        const domicilio = incluyeDomicilio ? domicilioUsd : 0;
        const servicioMin = s.cotizServicioCompraMin || 5;
        const servicio = incluyeServicio ? Math.max(valorUsd * (servicioPercent / 100), servicioMin) : 0;
        const totalUsd = flete + iva + arancel + seguro + domicilio + servicio + otrosCargos;

        return { valorUsd, pesoLbs, otrosCargos, trm, flete, fleteLabel, iva, arancel, seguro, seguroPercent, domicilio, domicilioUsd, servicio, servicioPercent, totalUsd, modoTexto, incluyeSeguro, incluyeDomicilio, incluyeServicio };
    },

    calcularCotizacion: function() {
        const valorUsd = parseFloat(document.getElementById('cl-cot-valor').value) || 0;
        let pesoLbs = parseFloat(document.getElementById('cl-cot-peso').value) || 0;
        const inlineMsg = document.getElementById('cl-cot-inline-msg');
        if (inlineMsg) inlineMsg.style.display = 'none';
        if (valorUsd <= 0) {
            alert('El Valor Declarado es obligatorio y debe ser mayor que 0.');
            document.getElementById('cl-cot-valor').focus();
            return;
        }
        if (valorUsd > 2000) {
            const waUrl = `https://api.whatsapp.com/send?phone=+573174250144&text=${encodeURIComponent('Deseo asesoría para enviar un paquete a Colombia mayor a USD$2000. Mi nombre es:')}`;
            if (inlineMsg) {
                inlineMsg.innerHTML = `⚠️ <strong>Este envío requiere cambio de modalidad aduanera en Destino Colombia.</strong><br>El valor declarado supera los $2,000 USD. Por favor <a href="${waUrl}" target="_blank" style="color:#92400e; font-weight:700; text-decoration:underline;">contáctanos por WhatsApp</a> para recibir asesoría especializada.`;
                inlineMsg.style.cssText = 'display:block; margin-top:1rem; padding:0.75rem 1rem; border-radius:var(--radius-md); font-size:0.85rem; border:1px solid #f59e0b; background:#fef3c7; color:#92400e;';
                inlineMsg.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
            }
            document.getElementById('cl-cot-valor').focus();
            return;
        }
        if (pesoLbs <= 0) {
            alert('El Peso en Libras es obligatorio y debe ser mayor que 0.');
            document.getElementById('cl-cot-peso').focus();
            return;
        }
        if (pesoLbs > 110) {
            if (inlineMsg) {
                inlineMsg.innerHTML = `⚠️ <strong>El peso supera las 110 Lbs.</strong> Este envío requiere un cambio de modalidad. <a href="https://wa.me/573174250144" target="_blank" style="color:#92400e; font-weight:700; text-decoration:underline;">Contactar a Pakki →</a>`;
                inlineMsg.style.cssText = 'display:block; margin-top:1rem; padding:0.75rem 1rem; border-radius:var(--radius-md); font-size:0.85rem; border:1px solid #f59e0b; background:#fef3c7; color:#92400e;';
                inlineMsg.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
            }
            document.getElementById('cl-cot-peso').focus();
            return;
        }
        if (valorUsd >= 200 && inlineMsg) {
            inlineMsg.innerHTML = 'ℹ️ <strong>Aplican impuestos:</strong> Se calculará IVA + Arancel porque el valor declarado es igual o mayor a $200 USD.';
            inlineMsg.style.cssText = 'display:block; margin-top:1rem; padding:0.75rem 1rem; border-radius:var(--radius-md); font-size:0.85rem; border:1px solid #bfdbfe; background:#eff6ff; color:#1e40af;';
        }
        pesoLbs = Math.ceil(pesoLbs);
        document.getElementById('cl-cot-peso').value = pesoLbs;

        const d = this._buildCotizData();
        const s = state.settings || {};
        const trm = d.trm;
        const fmtUsd = (v) => `$${v.toFixed(2)} USD`;
        const fmtCop = (v) => `$${Math.round(v * trm).toLocaleString('es-CO')} COP`;

        const filas = [
            { label: d.fleteLabel, usd: d.flete, mostrar: true },
            { label: `IVA (${s.cotizIvaPercent||19}% del valor declarado)`, usd: d.iva, mostrar: d.iva > 0 },
            { label: `Arancel (${s.cotizArancelPercent||10}% del valor declarado)`, usd: d.arancel, mostrar: d.arancel > 0 },
            { label: `Seguro (${d.seguroPercent}% del valor declarado)`, usd: d.seguro, mostrar: d.incluyeSeguro },
            { label: `Comisión de Compra (${d.servicioPercent}% del valor del artículo)`, usd: d.servicio, mostrar: d.incluyeServicio },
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
                    <span>TOTAL LOGÍSTICO</span>
                    <span>$${d.totalUsd.toFixed(2)} USD</span>
                    <span>$${Math.round(d.totalUsd * trm).toLocaleString('es-CO')} COP</span>
                </div>`;

        if (d.incluyeServicio) {
            const totalConArticulo = d.totalUsd + d.valorUsd;
            html += `
                <div class="cot-total-row" style="border-top:2px dashed var(--primary); margin-top:0.4rem; padding-top:0.5rem;">
                    <span>Valor del artículo</span>
                    <span>${fmtUsd(d.valorUsd)}</span>
                    <span>${fmtCop(d.valorUsd)}</span>
                </div>
                <div class="cot-total-row grand-total" style="background:var(--primary); color:#fff; border-radius:8px; padding:0.6rem 0.75rem; margin-top:0.25rem;">
                    <span>TOTAL PARA COMPRA</span>
                    <span>$${totalConArticulo.toFixed(2)} USD</span>
                    <span>$${Math.round(totalConArticulo * trm).toLocaleString('es-CO')} COP</span>
                </div>
                <div style="margin-top:0.6rem; padding:0.6rem 0.75rem; background:#fef9c3; border:1px solid #fde047; border-radius:8px; font-size:0.8rem; color:#713f12; line-height:1.5;">
                    💡 <strong>Para que Pakki realice tu compra debes tener disponibles:</strong><br>
                    Valor del artículo <strong>($${d.valorUsd.toFixed(2)} USD)</strong> + Comisión de compra <strong>($${d.servicio.toFixed(2)} USD)</strong>
                    = <strong>$${(d.valorUsd + d.servicio).toFixed(2)} USD</strong> que debes transferir a Pakki.<br>
                    <span style="font-size:0.75rem; opacity:0.8;">Los cargos logísticos se cobran por separado al momento de la entrega.</span>
                </div>`;
        }

        html += `
            </div>
            <p style="font-size:0.75rem; color:var(--text-muted); margin-top:1rem; padding:0 0.5rem;">
                * Estimado basado en valor declarado de <strong>$${d.valorUsd.toFixed(2)} USD</strong> y peso de <strong>${d.pesoLbs} Lbs</strong>. Los valores finales pueden variar.
            </p>`;

        document.getElementById('cl-cot-breakdown-content').innerHTML = html;
        document.getElementById('cl-cot-fecha-resultado').textContent = new Date().toLocaleDateString('es-ES', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
        document.getElementById('cl-cot-results-card').style.display = 'block';
        document.getElementById('cl-cot-results-card').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    },

    limpiarCotizacion: function() {
        document.getElementById('cl-cot-valor').value = '';
        document.getElementById('cl-cot-peso').value = '';
        document.getElementById('cl-cot-otros-cargos').value = '0';
        ['cl-cot-chk-seguro', 'cl-cot-chk-domicilio', 'cl-cot-chk-servicio'].forEach(id => {
            document.getElementById(id).checked = false;
        });
        document.getElementById('cl-cot-results-card').style.display = 'none';
        document.getElementById('cl-cot-breakdown-content').innerHTML = '';
        const inlineMsg = document.getElementById('cl-cot-inline-msg');
        if (inlineMsg) inlineMsg.style.display = 'none';
        this.setCotizMode('natural');
    },

    imprimirCotizacion: function() {
        const d = this._buildCotizData();
        const s = state.settings || {};
        const fmt = (v) => v.toLocaleString('es-CO', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        const trm = d.trm;

        const filas = [
            { label: d.fleteLabel.replace(/&mdash;/g, '—').replace(/&ordf;/g, 'ª').replace(/&times;/g, '×'), usd: d.flete, mostrar: true },
            { label: `IVA (${s.cotizIvaPercent||19}% del valor declarado)`, usd: d.iva, mostrar: d.iva > 0 },
            { label: `Arancel (${s.cotizArancelPercent||10}% del valor declarado)`, usd: d.arancel, mostrar: d.arancel > 0 },
            { label: `Seguro (${d.seguroPercent}% del valor declarado)`, usd: d.seguro, mostrar: d.incluyeSeguro },
            { label: `Servicio de Compra (${d.servicioPercent}%)`, usd: d.servicio, mostrar: d.incluyeServicio },
            { label: 'Domicilio (cargo fijo)', usd: d.domicilio, mostrar: d.incluyeDomicilio },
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
    }
};

// Start customer portal
document.addEventListener('DOMContentLoaded', () => {
    clientApp.init();
});

// Populate data-label for icon tooltips (sidebar icon-only mode on small phones)
document.querySelectorAll('.menu-item a').forEach(link => {
    const span = link.querySelector('span');
    if (span) link.setAttribute('data-label', span.textContent.trim());
});

// TRM live cacheada al iniciar
let _liveTRM = null;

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

function filterBodegasClient(key, btn) {
    document.querySelectorAll('#cl-bodega-filters .bodega-filter-btn').forEach(b => b.classList.remove('active'));
    if (btn) btn.classList.add('active');
    document.querySelectorAll('#cl-bodegas-grid .bodega-card').forEach(card => {
        card.classList.toggle('hidden', key !== 'all' && card.dataset.bodega !== key);
    });
}

function copyBodegaAddressClient(btn) {
    const pre = btn.closest('.bodega-card').querySelector('.bodega-address');
    navigator.clipboard.writeText(pre.textContent.trim()).then(() => {
        btn.textContent = '¡Copiado!';
        btn.classList.add('copied');
        setTimeout(() => { btn.textContent = 'Copiar Dirección'; btn.classList.remove('copied'); }, 2000);
    });
}


// ── City autocomplete ──────────────────────────────────────────────────────
const COLOMBIA_CITIES = [
  "Abejorral",
  "Abriaquí",
  "Acacías",
  "Acandí",
  "Acapulco",
  "Acevedo",
  "Achí",
  "Agrado",
  "Agua Bonita",
  "Agua de Dios",
  "Aguachica",
  "Aguaclara",
  "Aguada",
  "Aguadas",
  "Aguas Blancas",
  "Aguazul",
  "Agustín Codazzi",
  "Aipe",
  "Albán",
  "Albania",
  "Alcalá",
  "Aldana",
  "Alejandría",
  "Algarrobo",
  "Algeciras",
  "Almaguer",
  "Almeida",
  "Alpujarra",
  "Altamira",
  "Altaquer",
  "Alto Tablazo",
  "Alvarado",
  "Amagá",
  "Amaime",
  "Amalfi",
  "Ambalema",
  "Anapoima",
  "Ancuyá",
  "Andagoya",
  "Andalucía",
  "Andes",
  "Angelópolis",
  "Angostura",
  "Anolaima",
  "Anorí",
  "Anserma",
  "Ansermanuevo",
  "Antequera",
  "Anzá",
  "Anzoátegui",
  "Apartadó",
  "Apía",
  "Apiay",
  "Apulo",
  "Aracataca",
  "Aranzazu",
  "Aratoca",
  "Arauca",
  "Arauquita",
  "Arbeláez",
  "Arboleda",
  "Arboledas",
  "Arboletes",
  "Arcabuco",
  "Arenal",
  "Argelia",
  "Arjona",
  "Arma",
  "Armenia",
  "Armero",
  "Arroyo de Piedra",
  "Astrea",
  "Ataco",
  "Ayacucho",
  "Ayapel",
  "Azafranal",
  "Badillo",
  "Bagazal",
  "Bajo del Limón",
  "Bajo Tablazo",
  "Balboa",
  "Ballestas",
  "Baranoa",
  "Baraya",
  "Barbacoas",
  "Barbosa",
  "Barcelona",
  "Barichara",
  "Barranca de Upía",
  "Barrancabermeja",
  "Barrancas",
  "Barranco de Loba",
  "Barranquilla",
  "Barú",
  "Bayunca",
  "Becerril",
  "Belalcázar",
  "Belén",
  "Belén de Los Andaquíes",
  "Belén de Umbría",
  "Belencito",
  "Bellavista",
  "Bello",
  "Belmira",
  "Berbeo",
  "Berruecos",
  "Betania",
  "Betéitiva",
  "Betulia",
  "Bituima",
  "Boavita",
  "Bochalema",
  "Bogotá",
  "Bojacá",
  "Bolívar",
  "Bolivia",
  "Bolombolo",
  "Bonafont",
  "Bonda",
  "Boquerón",
  "Bosconia",
  "Boyacá",
  "Briceño",
  "Brisas del Hong Kong",
  "Bruselas",
  "Bucaramanga",
  "Bucarasica",
  "Buena Seña",
  "Buenaventura",
  "Buenavista",
  "Buenos Aires",
  "Buesaco",
  "Buesaquillo",
  "Bugalagrande",
  "Buriticá",
  "Busbanzá",
  "Cabrera",
  "Cabuya",
  "Cáceres",
  "Cachipay",
  "Cáchira",
  "Cacicazgo",
  "Cácota",
  "Caguán",
  "Caicedo",
  "Caicedonia",
  "Caimito",
  "Cajamarca",
  "Cajapí",
  "Cajete",
  "Cajibío",
  "Cajicá",
  "Calamar",
  "Calarcá",
  "Caldas",
  "Caldas Viejo",
  "Caldono",
  "Calibío",
  "Caloto",
  "Cambao",
  "Campamento",
  "Campeche",
  "Campo de La Cruz",
  "Campoalegre",
  "Campohermoso",
  "Canalete Urbano",
  "Candelaria",
  "Candelilla",
  "Cantagallo",
  "Cañasgordas",
  "Cañaveral",
  "Cañaveral - Villanueva",
  "Caparrapí",
  "Capellanía",
  "Capitanejo",
  "Cáqueza",
  "Caracolí",
  "Caracolicito",
  "Caramanta",
  "Carcasí",
  "Carepa",
  "Carlosama",
  "Carmen de Apicalá",
  "Carmen de Carupa",
  "Carolina",
  "Carolina del Principe",
  "Carrillo",
  "Carrizal",
  "Cartagena",
  "Cartagena de Indias",
  "Cartagena del Chairá",
  "Cartago",
  "Casabianca",
  "Cascajal",
  "Castilla",
  "Castilla La Nueva",
  "Catambuco",
  "Caucasia",
  "Cereté",
  "Cerinza",
  "Cerrito",
  "Cerro de San Antonio",
  "Cértegui",
  "Chachagüí",
  "Chaguaní",
  "Chaparral",
  "Charalá",
  "Charquito",
  "Chenche Asoleado",
  "Chía",
  "Chicoral",
  "Chigorodó",
  "Chimá",
  "Chimichagua",
  "Chinácota",
  "Chinauta",
  "Chinavita",
  "Chinchiná",
  "Chinú",
  "Chipaque",
  "Chipatá",
  "Chipuelo Oriente",
  "Chiquinquirá",
  "Chiriguaná",
  "Chiscas",
  "Chita",
  "Chitagá",
  "Chitaraque",
  "Chivatá",
  "Chivolo",
  "Chivor",
  "Choachí",
  "Chocontá",
  "Chucunes",
  "Cicuco",
  "Ciénaga",
  "Ciénaga de Oro",
  "Cienaga Honda",
  "Ciénega",
  "Cimitarra",
  "Circasia",
  "Cisneros",
  "Ciudad Bolívar",
  "Clemencia",
  "Coconuco",
  "Cocorná",
  "Coello",
  "Coello - Cocora",
  "Cogua",
  "Colombia",
  "Colomboy",
  "Colón",
  "Cómbita",
  "Concepción",
  "Concordia",
  "Condoto",
  "Consacá",
  "Contadero",
  "Contratación",
  "Convención",
  "Convenio",
  "Copacabana",
  "Coper",
  "Córdoba",
  "Corinto",
  "Corozal",
  "Corral de San Luis",
  "Corralejas",
  "Corrales",
  "Coscuez",
  "Costa Rica",
  "Cota",
  "Cotorra",
  "Covarachía",
  "Coveñas",
  "Coyaima",
  "Cravo Norte",
  "Criollo",
  "Crucero de Gualí",
  "Cuatro Esquinas",
  "Cuatro Vientos",
  "Cubará",
  "Cubarral",
  "Cucaita",
  "Cucunubá",
  "Cúcuta",
  "Cucutilla",
  "Cuítiva",
  "Cumaca",
  "Cumaral",
  "Cumbal",
  "Cumbitara",
  "Cunday",
  "Cupiagua",
  "Curillo",
  "Curití",
  "Currulao",
  "Curumaní",
  "Dabeiba",
  "Dagua",
  "Darién",
  "Daza",
  "Distracción",
  "Doima",
  "Dolores",
  "Don Alonso",
  "Donmatías",
  "Doradal",
  "Dosquebradas",
  "Duitama",
  "Durania",
  "Ebéjico",
  "El Bagre",
  "El Banco",
  "El Baura",
  "El Bordo",
  "El Cairo",
  "El Carito",
  "El Carmelo",
  "El Carmen",
  "El Carmen de Atrato",
  "El Carmen de Bolívar",
  "El Carmen de Chucurí",
  "El Carmen de Viboral",
  "El Castillo",
  "El Centro",
  "El Cerrito",
  "El Charco",
  "El Cocuy",
  "El Colegio",
  "El Copey",
  "El Dificil",
  "El Diviso",
  "El Doce",
  "El Doncello",
  "El Dovio",
  "El Encano",
  "El Ermitaño",
  "El Espinal",
  "El Espino",
  "El Estrecho",
  "El Guamo",
  "El Guásimo",
  "El Hatico",
  "El Jardín (Tamaná)",
  "El Laurel",
  "El Limón",
  "El Llanito",
  "El Llano",
  "El Marfil",
  "El Molino",
  "El Morro",
  "El Olivo",
  "El Oratorio",
  "El Palmar",
  "El Palmar (El Chuzo)",
  "El Paso",
  "El Paujíl",
  "El Peñol",
  "El Peñón",
  "El Pepino",
  "El Piñal",
  "El Piñón",
  "El Pital",
  "El Placer",
  "El Playón",
  "El Portal",
  "El Porvenir",
  "El Puente",
  "El Queremal",
  "El Remolino",
  "El Reposo",
  "El Retén",
  "El Rosal",
  "El Rosario",
  "El Santuario",
  "El Siete",
  "El Tablazo",
  "El Tablón de Gómez",
  "El Tajo",
  "El Tambo",
  "El Tigre",
  "El Totumo",
  "El Trébol",
  "El Tres",
  "El Trique",
  "El Triunfo",
  "El Varal",
  "El Viajano",
  "El Zulia",
  "Enciso",
  "Entrerríos",
  "Envigado",
  "Espriella",
  "Evitar",
  "Facatativá",
  "Falan",
  "Felidia",
  "Fenicia",
  "Filadelfia",
  "Filandia",
  "Firavitoba",
  "Flandes",
  "Florencia",
  "Floresta",
  "Florián",
  "Florida",
  "Floridablanca",
  "Fómeque",
  "Fonseca",
  "Fortalecillas",
  "Fortul",
  "Fosca",
  "Fredonia",
  "Fresno",
  "Frías",
  "Frontino",
  "Fuentedeoro",
  "Fundación",
  "Fundadores",
  "Funes",
  "Funza",
  "Fúquene",
  "Fusagasugá",
  "Gachalá",
  "Gachancipá",
  "Gachantivá",
  "Gachetá",
  "Gaitania",
  "Galán",
  "Galapa",
  "Galeras",
  "Galerazamba",
  "Galíndez",
  "Gama",
  "Gamarra",
  "Gámbita",
  "Gámeza",
  "Garagoa",
  "Garzón",
  "Gato Negro",
  "Génova",
  "Genoy",
  "Gigante",
  "Ginebra",
  "Giraldo",
  "Girardot",
  "Girardota",
  "Girón",
  "Gómez Plata",
  "González",
  "Gramalote",
  "Granada",
  "Guaca",
  "Guacamayal",
  "Guacamayas",
  "Guacarí",
  "Guachavés",
  "Guachené",
  "Guachetá",
  "Guachucal",
  "Guacirco",
  "Guadalajara de Buga",
  "Guadalupe",
  "Guaduas",
  "Guaitarilla",
  "Gualanday",
  "Gualmatán",
  "Guamal",
  "Guamo",
  "Guaranda",
  "Guarato",
  "Guarinocito",
  "Guarne",
  "Guarumo",
  "Guasca",
  "Guataca",
  "Guatapé",
  "Guataquí",
  "Guatavita",
  "Guateque",
  "Guática",
  "Guavatá",
  "Guayabal",
  "Guayabal de Síquima",
  "Guayabetal",
  "Guayacana",
  "Guayatá",
  "Guchipas",
  "Güepsa",
  "Güicán de La Sierra",
  "Gutiérrez",
  "Hatillo de Loba",
  "Hato Corozal",
  "Hato de Iglesia",
  "Hato Grande",
  "Hatonuevo",
  "Heliconia",
  "Herrán",
  "Herrera",
  "Herveo",
  "Higueroncito",
  "Hispania",
  "Hobo",
  "Holguín",
  "Honda",
  "Ibagué",
  "Icononzo",
  "Iguasitos",
  "Iles",
  "Imbilí",
  "Imués",
  "Inzá",
  "Ipiales",
  "Irra",
  "Isabel López",
  "Istmina",
  "Itagüí",
  "Ituango",
  "Iza",
  "Jambaló",
  "Jamundí",
  "Jardín",
  "Jenesano",
  "Jericó",
  "Jerusalén",
  "Jesús María",
  "José María Hernández",
  "Juan Arias",
  "Juan de Acosta",
  "Juan José",
  "Juan Mina",
  "Junín",
  "Juntas",
  "Kilómetro 11",
  "Kilómetro 25",
  "Kilómetro Dos y Medio",
  "La Aguadita",
  "La Apartada",
  "La Arada",
  "La Argentina",
  "La Aurora",
  "La Bella",
  "La Belleza",
  "La Boquilla",
  "La Cabaña",
  "La Calera",
  "La Capilla",
  "La Ceja",
  "La Celia",
  "La Chamba",
  "La Chaparrera",
  "La Colorada",
  "La Cruz",
  "La Cruzada",
  "La Cumbre",
  "La Dorada",
  "La Esmeralda",
  "La Esmeralda (Jujua)",
  "La Esperanza",
  "La Estrella",
  "La Felisa",
  "La Floresta",
  "La Florida",
  "La Fortuna",
  "La Gloria",
  "La Gran Vía",
  "La Guafilla",
  "La Habana",
  "La Hormiga",
  "La Jagua de Ibirico",
  "La Jagua del Pilar",
  "La Llanada",
  "La Loma",
  "La Magdalena",
  "La Magola",
  "La Marina",
  "La Merced",
  "La Mesa",
  "La Montañita",
  "La Niata",
  "La Paila",
  "La Palma",
  "La Palmita",
  "La Parroquia",
  "La Paz",
  "La Peña",
  "La Pesquera",
  "La Pintada",
  "La Plata",
  "La Plazuela",
  "La Pradera",
  "La Puerta",
  "La Punta",
  "La Salada",
  "La Sierra",
  "La Tablacita",
  "La Tebaida",
  "La Ulloa",
  "La Unión",
  "La Uvita",
  "La Vega",
  "La Victoria",
  "La Virginia",
  "La Ye",
  "La Yopalosa",
  "Labateca",
  "Labranzagrande",
  "Landázuri",
  "Las Casitas",
  "Las Guamas",
  "Las Islas",
  "Las Lajas",
  "Las Peñas",
  "Lebrija",
  "Leiva",
  "Lejanías",
  "Lenguazaque",
  "Lérida",
  "Líbano",
  "Liborina",
  "Linares",
  "Llanadas",
  "Llanos de Cuiva",
  "Llorente",
  "Lloró",
  "Lobo Guerrero",
  "Loma de Arena",
  "Loma de Simón",
  "Los Andes",
  "Los Córdobas",
  "Los Gómez",
  "Los Palmitos",
  "Los Patios",
  "Los Pondores",
  "Los Santos",
  "Lourdes",
  "Luruaco",
  "Macanal",
  "Maceo",
  "Machetá",
  "Madrid",
  "Magangué",
  "Mahates",
  "Maicao",
  "Majagual",
  "Majo",
  "Málaga",
  "Malagana",
  "Malambo",
  "Manatí",
  "Manaure",
  "Manaure Balcón del Cesar",
  "Mandinguilla",
  "Maní",
  "Manizales",
  "Manta",
  "Mantagordal",
  "Manzanares",
  "Margarita",
  "María La Baja",
  "Mariangola",
  "Marinilla",
  "Maripí",
  "Marmato",
  "Marquetalia",
  "Marsella",
  "Marulanda",
  "Matanza",
  "Maya",
  "Medellín",
  "Medialuna",
  "Medina",
  "Melgar",
  "Mercaderes",
  "Minas",
  "Mingueo",
  "Miraflores",
  "Miranda",
  "Mistrató",
  "Mocoa",
  "Mocondino",
  "Moctezuma",
  "Mogotes",
  "Mojarras",
  "Molagavita",
  "Molinero",
  "Momil",
  "Mondomo",
  "Mongua",
  "Monguí",
  "Moniquirá",
  "Montañita",
  "Montebello",
  "Montebonito",
  "Montecristo",
  "Montelíbano",
  "Montenegro",
  "Montería",
  "Monterralo",
  "Monterrey",
  "Moñitos",
  "Morales",
  "Morelia",
  "Morroa",
  "Mosquera",
  "Motavita",
  "Murillo",
  "Murindó",
  "Mutatá",
  "Mutiscua",
  "Muzo",
  "Nariño",
  "Nátaga",
  "Natagaima",
  "Nechí",
  "Necoclí",
  "Neira",
  "Neiva",
  "Nemocón",
  "Nilo",
  "Nimaima",
  "Nobsa",
  "Nocaima",
  "Norcasia",
  "Norosí",
  "Nóvita",
  "Nueva Colonia",
  "Nueva Esperanza",
  "Nuevo Colón",
  "Nunchía",
  "Obando",
  "Obonuco",
  "Ocaña",
  "Oiba",
  "Oicatá",
  "Olaya",
  "Olaya Herrera",
  "Olival",
  "Onzaga",
  "Oporapa",
  "Orihueca",
  "Orito",
  "Orocué",
  "Ortega",
  "Ortigal",
  "Ospina",
  "Otanche",
  "Otramina",
  "Ovejas",
  "Pachaquiaro",
  "Pachavita",
  "Pacho",
  "Pácora",
  "Padilla",
  "Padua",
  "Páez",
  "Paicol",
  "Pailitas",
  "Paime",
  "Paipa",
  "Paispamba",
  "Pajarito",
  "Palangua Segundo Sector",
  "Palermo",
  "Palestina",
  "Palmar de Varela",
  "Palmira",
  "Palmitas",
  "Palo Mocho",
  "Palocabildo",
  "Palomino",
  "Pamplona",
  "Pamplonita",
  "Pandi",
  "Panqueba",
  "Pantano de Vargas",
  "Páramo",
  "Paratebueno",
  "Pasacaballos",
  "Pasca",
  "Paso Cusiana",
  "Pastales Nuevo",
  "Pastales Viejo",
  "Patía",
  "Patillal",
  "Patio Bonito",
  "Pauna",
  "Payandé",
  "Paz de Ariporo",
  "Paz de Río",
  "Pelaya",
  "Pensilvania",
  "Peña Negra",
  "Peñalisa",
  "Peñol",
  "Peque",
  "Pereira",
  "Pesca",
  "Pescadero",
  "Pescador",
  "Pie de Pato",
  "Piedecuesta",
  "Piedrancha",
  "Piedras",
  "Piedrasentada",
  "Piendamó",
  "Pijao",
  "Pijiño",
  "Pilcuan La Recta",
  "Pinchote",
  "Pinzón",
  "Piojó",
  "Pital",
  "Pitalito",
  "Pivijay",
  "Pizarro",
  "Planadas",
  "Planeta Rica",
  "Plato",
  "Playa Mendoza",
  "Playarrica",
  "Policarpa",
  "Polonia",
  "Polonuevo",
  "Ponedera",
  "Pontezuela",
  "Popayán",
  "Pore",
  "Portones",
  "Potosí",
  "Pradera",
  "Prado",
  "Prado - Sevilla",
  "Presidente",
  "Providencia",
  "Pueblo Bello",
  "Pueblo Nuevo",
  "Pueblo Rico",
  "Pueblorrico",
  "Puebloviejo",
  "Puente Boyacá",
  "Puente Cusiana",
  "Puente de Piedra",
  "Puente Nacional",
  "Puente Quetame",
  "Puente Tierra",
  "Puerres",
  "Puerto Arango",
  "Puerto Araujo",
  "Puerto Asís",
  "Puerto Bélgica",
  "Puerto Berrío",
  "Puerto Bogotá",
  "Puerto Boyacá",
  "Puerto Caicedo",
  "Puerto Colombia",
  "Puerto Concordia",
  "Puerto Escondido",
  "Puerto Gaitán",
  "Puerto Giraldo",
  "Puerto Gutiérrez",
  "Puerto Guzmán",
  "Puerto Leguízamo",
  "Puerto Libertador",
  "Puerto Libre",
  "Puerto Lleras",
  "Puerto López",
  "Puerto Nare",
  "Puerto Nariño",
  "Puerto Nuevo",
  "Puerto Olaya",
  "Puerto Parra",
  "Puerto Rico",
  "Puerto Romero",
  "Puerto Rondón",
  "Puerto Salgar",
  "Puerto Santander",
  "Puerto Serviez",
  "Puerto Tejada",
  "Puerto Triunfo",
  "Puerto Umbría",
  "Puerto Valdivia",
  "Puerto Wilches",
  "Pulí",
  "Pupiales",
  "Puracé",
  "Purificación",
  "Purísima de La Concepción",
  "Quebradanegra",
  "Quetame",
  "Quibdo",
  "Quimbaya",
  "Quinamayo",
  "Quinchía",
  "Quípama",
  "Quipile",
  "Quituro",
  "Ragonvalia",
  "Ramiriquí",
  "Ráquira",
  "Regidor",
  "Remedio Pobre",
  "Remedios",
  "Remolino",
  "Repelón",
  "Restrepo",
  "Retiro",
  "Ricaurte",
  "Ricaurte (Colosó)",
  "Rincón Hondo",
  "Rincón Santo Centro",
  "Río de Oro",
  "Río Frío",
  "Río Viejo",
  "Rioblanco",
  "Riofrío",
  "Riohacha",
  "Rionegro",
  "Riosucio",
  "Risaralda",
  "Rivera",
  "Robles",
  "Rocha",
  "Roldanillo",
  "Roncesvalles",
  "Rondón",
  "Rosas",
  "Rotinet",
  "Rovira",
  "Sabana de Torres",
  "Sabanagrande",
  "Sabanalarga",
  "Sabaneta",
  "Saboyá",
  "Sáchica",
  "Sahagún",
  "Saladoblanco",
  "Salamina",
  "Salazar de Las Palmas",
  "Saldaña",
  "Salento",
  "Salgar",
  "Salónica",
  "Samacá",
  "Samaná",
  "Samaniego",
  "Samaria",
  "Sampués",
  "Samuel Silverio",
  "San Adolfo",
  "San Agustín",
  "San Alberto",
  "San Andrés",
  "San Andrés de Cuerquía",
  "San Andrés de Sotavento",
  "San Antero",
  "San Antonio",
  "San Antonio del Tequendama",
  "San Bartolomé",
  "San Benito",
  "San Benito Abad",
  "San Bernardo",
  "San Bernardo de Bata",
  "San Bernardo del Viento",
  "San Calixto",
  "San Carlos",
  "San Carlos de Guaroa",
  "San Cayetano",
  "San Clemente",
  "San Daniel",
  "San Diego",
  "San Eduardo",
  "San Estanislao de Kostka",
  "San Felipe",
  "San Félix",
  "San Fernando",
  "San Francisco",
  "San Francisco de La Sierra",
  "San Gil",
  "San Jacinto",
  "San Jerónimo",
  "San Joaquín",
  "San José",
  "San José de Ariguaní",
  "San José de Isnos",
  "San José de La Montaña",
  "San José de Miranda",
  "San José de Pare",
  "San José de Uré",
  "San José del Fragua",
  "San José del Guaviare",
  "San José del Nus",
  "San Juan de Arama",
  "San Juan de Mombita",
  "San Juan de Pasto",
  "San Juan de Rioseco",
  "San Juan de Urabá",
  "San Juan del Cesar",
  "San Juan Nepomuceno",
  "San Lorenzo",
  "San Luis",
  "San Luis de Gaceno",
  "San Luis de Palenque",
  "San Marcos",
  "San Martín",
  "San Martín de Loba",
  "San Mateo",
  "San Miguel",
  "San Miguel de Sema",
  "San Onofre",
  "San Pablo",
  "San Pablo de Borbur",
  "San Pedro",
  "San Pedro de Cartago",
  "San Pedro de Iguaque",
  "San Pedro de Los Milagros",
  "San Pedro de Urabá",
  "San Pelayo",
  "San Rafael",
  "San Raimundo",
  "San Roque",
  "San Sebastián",
  "San Sebastián de Buenavista",
  "San Sebastián de Mariquita",
  "San Vicente",
  "San Vicente de Chucurí",
  "San Vicente del Caguán",
  "San Zenón",
  "Sandoná",
  "Santa Ana",
  "Santa Bárbara",
  "Santa Bárbara de Pinto",
  "Santa Catalina",
  "Santa Cruz",
  "Santa Cruz de Lorica",
  "Santa Cruz de Mompóx",
  "Santa Elena",
  "Santa Fé de Antioquia",
  "Santa Helena del Opón",
  "Santa Isabel",
  "Santa Lucía",
  "Santa María",
  "Santa Marta",
  "Santa Rita",
  "Santa Rosa",
  "Santa Rosa de Cabal",
  "Santa Rosa de Osos",
  "Santa Rosa de Viterbo",
  "Santa Rosa del Sur",
  "Santa Rosita",
  "Santa Sofía",
  "Santa Teresa",
  "Santa Verónica",
  "Santafé de Morichal",
  "Santana",
  "Santander de Quilichao",
  "Santandercito",
  "Santiago",
  "Santiago de Cali",
  "Santiago de Tolú",
  "Santiago Pérez",
  "Santo Domingo",
  "Santo Tomás",
  "Santuario",
  "Sapuyes",
  "Saravena",
  "Sardinata",
  "Sasaima",
  "Sativanorte",
  "Sativasur",
  "Segovia",
  "Sesquilé",
  "Sevilla",
  "Siachoque",
  "Sibaté",
  "Sibundoy",
  "Silos",
  "Silvania",
  "Silvia",
  "Simacota",
  "Simijaca",
  "Simití",
  "Sincé",
  "Sincelejo",
  "Sipí",
  "Sitionuevo",
  "Soacha",
  "Soatá",
  "Socha",
  "Socorro",
  "Socotá",
  "Sogamoso",
  "Soledad",
  "Solita",
  "Somondoco",
  "Sonso",
  "Sonsón",
  "Sopetrán",
  "Soplaviento",
  "Sopó",
  "Sora",
  "Soracá",
  "Sotaquirá",
  "Sotomayor",
  "Suaita",
  "Suan",
  "Suárez",
  "Suaza",
  "Subachoque",
  "Subia",
  "Sucre",
  "Suesca",
  "Supatá",
  "Supía",
  "Susa",
  "Susacón",
  "Sutamarchán",
  "Sutatausa",
  "Sutatenza",
  "Tabio",
  "Tadó",
  "Taganga",
  "Talaigua Nuevo",
  "Tamalameque",
  "Támara",
  "Tame",
  "Támesis",
  "Taminango",
  "Tangareal Carretera",
  "Tangareal del Mira",
  "Tangua",
  "Tarazá",
  "Tarqui",
  "Tarso",
  "Tasco",
  "Tauramena",
  "Tausa",
  "Tello",
  "Tena",
  "Tenerife",
  "Tenjo",
  "Tenza",
  "Teorama",
  "Teruel",
  "Tesalia",
  "Tibacuy",
  "Tibaná",
  "Tibasosa",
  "Tibirita",
  "Tibú",
  "Tierralta",
  "Tilodirán",
  "Timaná",
  "Timba",
  "Timbío",
  "Tinjacá",
  "Tipacoque",
  "Titiribí",
  "Tobia",
  "Toca",
  "Tocaima",
  "Tocancipá",
  "Togüí",
  "Toledo",
  "Tolú Viejo",
  "Tópaga",
  "Topaipí",
  "Toribío",
  "Torno Rojo",
  "Toro",
  "Tota",
  "Totoró",
  "Tres Esquinas",
  "Trinidad",
  "Trujillo",
  "Tubará",
  "Tuchín",
  "Tucurinca",
  "Tudela",
  "Tuluá",
  "Tumaco",
  "Tunía",
  "Tunja",
  "Tununguá",
  "Túquerres",
  "Turbaco",
  "Turbaná",
  "Turbo",
  "Turmequé",
  "Tuta",
  "Tutazá",
  "Tutunendó",
  "Ubalá",
  "Ubaque",
  "Ulloa",
  "Une",
  "Unete",
  "Unguía",
  "Uramita",
  "Uríbe Uríbe",
  "Uribia",
  "Urrao",
  "Urumita",
  "Usiacurí",
  "Vado Real",
  "Valdivia",
  "Valencia",
  "Valencia de Jesus",
  "Valencia La Paz",
  "Valle de Gaira",
  "Valle de San José",
  "Valle de San Juan",
  "Valledupar",
  "Valparaíso",
  "Vegachí",
  "Vegalarga",
  "Vélez",
  "Velú",
  "Venadillo",
  "Venecia",
  "Ventaquemada",
  "Vergara",
  "Versalles",
  "Vianí",
  "Victoria",
  "Vijes",
  "Villa Caro",
  "Villa Carola",
  "Villa Colombia",
  "Villa de Leyva",
  "Villa de San Diego de Ubaté",
  "Villa del Rosario",
  "Villa del Socorro",
  "Villa Fátima",
  "Villa Gorgona",
  "Villa Rica",
  "Villagarzón",
  "Villagómez",
  "Villahermosa",
  "Villamaría",
  "Villanueva",
  "Villapinzón",
  "Villarestrepo",
  "Villarrica",
  "Villavicencio",
  "Villavieja",
  "Villeta",
  "Viotá",
  "Viracachá",
  "Vistahermosa",
  "Viterbo",
  "Yacopí",
  "Yacuanquer",
  "Yaguará",
  "Yalí",
  "Yarumal",
  "Yolombó",
  "Yondo",
  "Yopal",
  "Yotoco",
  "Yumbo",
  "Yuto",
  "Zambrano",
  "Zapatoca",
  "Zaragoza",
  "Zarzal",
  "Zetaquira",
  "Zipacón",
  "Zipaquirá",
  "Zuluaga",
  "Zungo Carretera"
];

function initCityAutocomplete() {
    const input = document.getElementById('cprealert-city');
    const list  = document.getElementById('cprealert-city-list');
    if (!input || !list) return;

    let activeIdx = -1;

    function showSuggestions(query) {
        const q = query.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
        const hits = COLOMBIA_CITIES.filter(c =>
            c.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').includes(q)
        ).slice(0, 10);

        list.innerHTML = '';
        activeIdx = -1;
        if (hits.length === 0) { list.classList.remove('open'); return; }

        hits.forEach((city, i) => {
            const li = document.createElement('li');
            li.textContent = city;
            li.dataset.idx = i;
            li.addEventListener('mousedown', e => {
                e.preventDefault();
                input.value = city;
                list.classList.remove('open');
            });
            list.appendChild(li);
        });
        list.classList.add('open');
    }

    input.addEventListener('input', function() {
        const v = this.value.trim();
        if (v.length < 3) { list.classList.remove('open'); return; }
        showSuggestions(v);
    });

    input.addEventListener('keydown', function(e) {
        const items = list.querySelectorAll('li');
        if (!items.length) return;
        if (e.key === 'ArrowDown') {
            e.preventDefault();
            activeIdx = Math.min(activeIdx + 1, items.length - 1);
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            activeIdx = Math.max(activeIdx - 1, 0);
        } else if (e.key === 'Enter' && activeIdx >= 0) {
            e.preventDefault();
            input.value = items[activeIdx].textContent;
            list.classList.remove('open');
            return;
        } else if (e.key === 'Escape') {
            list.classList.remove('open');
            return;
        } else { return; }
        items.forEach((li, i) => li.classList.toggle('ac-active', i === activeIdx));
        if (activeIdx >= 0) items[activeIdx].scrollIntoView({ block: 'nearest' });
    });

    input.addEventListener('blur', function() {
        setTimeout(() => list.classList.remove('open'), 150);
    });
}

function initOfficePickupCheckbox() {
    const chk  = document.getElementById('cprealert-office-pickup');
    const city = document.getElementById('cprealert-city');
    const addr = document.getElementById('cprealert-delivery-address');
    const info = document.getElementById('cprealert-office-info');
    if (!chk || !city || !addr) return;

    chk.addEventListener('change', function() {
        if (this.checked) {
            const officeCity = (state.settings && state.settings.officeCity)  || 'Bogotá';
            const officeAddr = (state.settings && state.settings.officeAddress) || '';
            city.value = officeCity;
            city.readOnly = true;
            city.style.background = 'var(--bg-app)';
            city.style.color = 'var(--text-muted)';
            addr.value = officeAddr;
            addr.readOnly = true;
            addr.style.background = 'var(--bg-app)';
            addr.style.color = 'var(--text-muted)';
            if (info) {
                info.style.display = 'block';
                info.textContent = officeAddr
                    ? 'Dirección: ' + officeAddr
                    : 'Dirección de oficina no configurada (admin debe configurarla en Ajustes > Empresa).';
            }
        } else {
            city.readOnly = false;
            city.style.background = '';
            city.style.color = '';
            city.value = (loggedUser && loggedUser.city) ? loggedUser.city : '';
            addr.readOnly = false;
            addr.style.background = '';
            addr.style.color = '';
            addr.value = (loggedUser && loggedUser.address) ? loggedUser.address : '';
            if (info) info.style.display = 'none';
        }
    });
}

// ── Shipping type cards (prealerta) ───────────────────────────────────────
function renderShippingTypeCards() {
    const container = document.getElementById('shipping-type-cards');
    const hiddenInput = document.getElementById('cprealert-shipping-type');
    if (!container || !hiddenInput) return;

    // Build options from providers + fallback
    const TYPES = [
        {
            value: 'Persona Natural',
            label: '🏠 Persona Natural',
            color: '#6366f1',
            getAddress: () => {
                const p = (state.providers || []).find(x =>
                    x.estado === 'activo' &&
                    !(x.alias||'').toLowerCase().includes('business') &&
                    (x.pais||'').toLowerCase().includes('estados') || (x.pais||'').toLowerCase().includes('usa') || (x.pais||'').toLowerCase().includes('miami')
                ) || (state.providers || []).find(x =>
                    x.estado === 'activo' && (x.alias||'').toLowerCase().includes('express')
                );
                return p && p.direccion ? p.direccion : '8524 NW 61st ST, Suite 105 · Miami, FL 33195';
            }
        },
        {
            value: 'Corporativo',
            label: '🏢 Corporativo',
            color: '#f97316',
            getAddress: () => {
                const p = (state.providers || []).find(x =>
                    x.estado === 'activo' && (x.alias||'').toLowerCase().includes('business')
                );
                return p && p.direccion ? p.direccion : '8524 NW 61st ST, Suite 105 · Miami, FL 33195';
            }
        }
    ];

    container.innerHTML = '';
    hiddenInput.value = '';

    TYPES.forEach(type => {
        const address = type.getAddress();
        const shortName = loggedUser ? (loggedUser.name || '').split(' ')[0] : 'Tu Nombre';
        const lockerCode = loggedUser ? loggedUser.lockerCode : 'PAKKI00000';
        const fullAddress = `${shortName} [${lockerCode}]\n${address}`;

        const card = document.createElement('label');
        card.style.cssText = `display:block; border:1.5px solid var(--border-color); border-radius:10px; padding:0.85rem 1rem; cursor:pointer; transition:all 0.15s;`;
        card.innerHTML = `
            <div style="display:flex; align-items:flex-start; gap:0.75rem;">
                <input type="radio" name="shipping-type-radio" value="${type.value}"
                    style="margin-top:0.25rem; accent-color:${type.color}; width:1rem; height:1rem; flex-shrink:0;">
                <div style="flex:1; min-width:0;">
                    <strong style="color:${type.color}; font-size:0.88rem;">${type.label}</strong>
                    <pre style="margin:0.4rem 0 0; font-family:inherit; font-size:0.78rem; color:var(--text-muted);
                                background:var(--bg-app); border-radius:6px; padding:0.5rem 0.6rem;
                                white-space:pre-wrap; word-break:break-word;">${fullAddress}</pre>
                </div>
            </div>`;

        const radio = card.querySelector('input[type="radio"]');
        radio.addEventListener('change', () => {
            if (radio.checked) {
                hiddenInput.value = type.value;
                hiddenInput.setCustomValidity('');
                container.querySelectorAll('label').forEach(l =>
                    l.style.borderColor = 'var(--border-color)');
                card.style.borderColor = type.color;
                card.style.background = type.color + '12';
            }
        });
        container.appendChild(card);
    });
}

// ── Edit / Delete prealert (client) ──────────────────────────────────────
Object.assign(clientApp, {
    openEditPrealert: function(preId) {
        const pre = (state.prealerts || []).find(p => String(p.id) === String(preId));
        if (!pre) return;
        document.getElementById('edit-pre-id').value = pre.id;
        document.getElementById('edit-pre-tracking').value = pre.tracking || '';
        document.getElementById('edit-pre-store').value = pre.store || '';
        document.getElementById('edit-pre-weight').value = pre.weightLbs || '';
        document.getElementById('edit-pre-desc').value = pre.description || '';
        document.getElementById('edit-pre-value').value = pre.value || '';
        document.getElementById('edit-pre-city').value = pre.deliveryCity || '';
        document.getElementById('edit-pre-address').value = pre.deliveryAddress || '';
        this.openModal('modal-edit-prealert');
    },

    handleSavePrealertEdit: async function() {
        const preId   = document.getElementById('edit-pre-id').value;
        const tracking = document.getElementById('edit-pre-tracking').value.trim();
        const desc     = document.getElementById('edit-pre-desc').value.trim();
        const value    = parseFloat(document.getElementById('edit-pre-value').value);
        if (!tracking || !desc || isNaN(value)) {
            alert('Por favor completa los campos obligatorios.');
            return;
        }
        const updates = {
            tracking,
            store:           document.getElementById('edit-pre-store').value.trim() || null,
            weightLbs:       parseInt(document.getElementById('edit-pre-weight').value) || null,
            description:     desc,
            value,
            deliveryCity:    document.getElementById('edit-pre-city').value.trim() || null,
            deliveryAddress: document.getElementById('edit-pre-address').value.trim() || null,
        };
        if (useSupabase) {
            const { error } = await supabaseClient.from('prealerts').update(updates).eq('id', preId);
            if (error) { alert(`Error al guardar: ${error.message}`); return; }
        }
        const idx = (state.prealerts || []).findIndex(p => String(p.id) === String(preId));
        if (idx !== -1) Object.assign(state.prealerts[idx], updates);
        if (!useSupabase) saveStateLocal();
        this.closeModal('modal-edit-prealert');
        this.renderPrealerts();
    },

    handleDeletePrealert: async function(preId) {
        if (!confirm('¿Eliminar esta prealerta? Esta acción no se puede deshacer.')) return;
        if (useSupabase) {
            const { error } = await supabaseClient.from('prealerts').delete().eq('id', preId);
            if (error) { alert(`Error al eliminar: ${error.message}`); return; }
        }
        state.prealerts = (state.prealerts || []).filter(p => String(p.id) !== String(preId));
        if (!useSupabase) saveStateLocal();
        this.renderPrealerts();
    },
});
