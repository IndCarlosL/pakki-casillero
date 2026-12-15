-- ═══════════════════════════════════════════════════════════════════
-- PAKKI TEST DB - Estructura completa + Multi-tenant (agencies)
-- Ejecutar en SQL Editor del proyecto pakki-test
-- ═══════════════════════════════════════════════════════════════════

-- ── 1. users ──────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS users (
  id           TEXT PRIMARY KEY,
  name         TEXT NOT NULL,
  email        TEXT,
  phone        TEXT,
  doc          TEXT,
  city         TEXT,
  address      TEXT,
  "lockerCode" TEXT,
  "dateCreated" DATE,
  "userType"   TEXT DEFAULT 'cliente',
  "clientType" TEXT DEFAULT 'natural',
  role         TEXT DEFAULT 'client'
);

-- ── 2. packages ───────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS packages (
  id                    TEXT PRIMARY KEY,
  tracking              TEXT,
  "lockerCode"          TEXT,
  carrier               TEXT,
  "weightLbs"           NUMERIC DEFAULT 0,
  "widthIn"             NUMERIC DEFAULT 0,
  "heightIn"            NUMERIC DEFAULT 0,
  "lengthIn"            NUMERIC DEFAULT 0,
  value                 NUMERIC DEFAULT 0,
  description           TEXT,
  status                TEXT DEFAULT 'En Bodega Miami',
  "dateReceived"        DATE,
  "invoiceStatus"       TEXT DEFAULT 'Pendiente',
  trm                   NUMERIC,
  "domicilioCOP"        NUMERIC,
  "freightOverride"     NUMERIC,
  "handlingOverride"    NUMERIC,
  "insuranceOverride"   NUMERIC,
  "fuelOverride"        NUMERIC,
  "taxOverride"         NUMERIC,
  "paymentProofFileName" TEXT,
  "paymentProofFileUrl"  TEXT,
  store                 TEXT,
  "outboundCarrier"     TEXT,
  "outboundGuide"       TEXT
);

-- ── 3. prealerts ──────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS prealerts (
  id               TEXT PRIMARY KEY,
  "lockerCode"     TEXT,
  tracking         TEXT,
  carrier          TEXT,
  value            NUMERIC DEFAULT 0,
  description      TEXT,
  "invoiceName"    TEXT,
  status           TEXT DEFAULT 'Pendiente',
  "dateCreated"    DATE,
  store            TEXT,
  "weightLbs"      NUMERIC,
  "deliveryCity"   TEXT,
  "shippingType"   TEXT,
  "invoiceFileName" TEXT,
  "invoiceFileData" TEXT,
  "deliveryAddress" TEXT,
  observations     TEXT,
  "invoiceFileUrl" TEXT
);

-- ── 4. providers ──────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS providers (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  nombre     TEXT NOT NULL,
  alias      TEXT,
  pais       TEXT,
  ciudad     TEXT,
  direccion  TEXT,
  estado     TEXT DEFAULT 'pendiente',
  created_at TIMESTAMPTZ DEFAULT now()
);

-- ── 5. purchase_requests ──────────────────────────────────────────
CREATE TABLE IF NOT EXISTS purchase_requests (
  id                            TEXT PRIMARY KEY,
  "lockerCode"                  TEXT,
  "clientName"                  TEXT,
  "dateCreated"                 TEXT,
  status                        TEXT DEFAULT 'Pendiente',
  url                           TEXT,
  "productName"                 TEXT,
  characteristics               TEXT,
  quantity                      INTEGER,
  store                         TEXT,
  "estimatedWeightLbs"          NUMERIC,
  "buyerName"                   TEXT,
  "deliveryCity"                TEXT,
  insure                        BOOLEAN DEFAULT false,
  "purchaseInvoiceFileName"     TEXT,
  "purchaseInvoiceFileData"     TEXT,
  "purchaseInvoiceDriveUrl"     TEXT,
  "purchaseInvoiceDriveFileName" TEXT,
  "quoteAmount"                 NUMERIC,
  "quoteCommission"             NUMERIC,
  "quoteTotal"                  NUMERIC,
  "quoteNotes"                  TEXT,
  "quoteDate"                   TEXT,
  "quoteStatus"                 TEXT
);

-- ── 6. settings ───────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS settings (
  id                    TEXT PRIMARY KEY,
  "baseRatePerLb"       NUMERIC DEFAULT 4.50,
  "handlingFee"         NUMERIC DEFAULT 3.00,
  "insurancePercent"    NUMERIC DEFAULT 2.0,
  "fuelSurchargePercent" NUMERIC DEFAULT 5.0,
  "vatThresholdUsd"     NUMERIC DEFAULT 200,
  "vatPercent"          NUMERIC DEFAULT 19,
  "admin_password_hash" TEXT,
  "officeCity"          TEXT,
  "officeAddress"       TEXT
);

-- ── 7. tariffs ────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS tariffs (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "user_type_id" TEXT NOT NULL,
  concept       TEXT NOT NULL,
  value         NUMERIC NOT NULL,
  unit          TEXT DEFAULT 'USD',
  description   TEXT,
  created_at    TIMESTAMPTZ DEFAULT now()
);

-- ── 8. user_types ─────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS user_types (
  id          TEXT PRIMARY KEY,
  label       TEXT NOT NULL,
  description TEXT,
  active      BOOLEAN DEFAULT true,
  created_at  TIMESTAMPTZ DEFAULT now()
);

-- ── 9. agencies (NUEVO - multi-tenant) ───────────────────────────
CREATE TABLE IF NOT EXISTS agencies (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug            TEXT UNIQUE NOT NULL,
  name            TEXT NOT NULL,
  "logoUrl"       TEXT,
  "primaryColor"  TEXT DEFAULT '#6366f1',
  domain          TEXT,
  settings        JSONB DEFAULT '{}'::jsonb,
  "isActive"      BOOLEAN DEFAULT true,
  "createdAt"     TIMESTAMPTZ DEFAULT now()
);

-- ═══════════════════════════════════════════════════════════════════
-- DATOS INICIALES
-- ═══════════════════════════════════════════════════════════════════

-- Configuración base
INSERT INTO settings (id, "baseRatePerLb", "handlingFee", "insurancePercent",
  "fuelSurchargePercent", "vatThresholdUsd", "vatPercent")
VALUES ('global', 4.50, 3.00, 2.0, 5.0, 200, 19)
ON CONFLICT (id) DO NOTHING;

-- Agencia Pakki (master)
INSERT INTO agencies (slug, name, "primaryColor", "isActive")
VALUES ('pakki', 'Pakki Casillero', '#6366f1', true)
ON CONFLICT (slug) DO NOTHING;

-- Usuario admin de prueba (password: admin123)
INSERT INTO users (id, name, email, "lockerCode", "userType", role)
VALUES ('admin_test', 'Admin Prueba', 'admin@pakki-test.com', 'ADMIN001', 'admin', 'admin')
ON CONFLICT (id) DO NOTHING;

-- ═══════════════════════════════════════════════════════════════════
-- PERMISOS (necesario porque desactivamos "Grant API access" al crear)
-- ═══════════════════════════════════════════════════════════════════
GRANT ALL ON ALL TABLES IN SCHEMA public TO anon;
GRANT ALL ON ALL TABLES IN SCHEMA public TO authenticated;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO anon;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO authenticated;
