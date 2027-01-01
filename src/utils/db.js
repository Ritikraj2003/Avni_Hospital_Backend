const { Pool } = require("pg");

const useSsl = process.env.PG_SSL === "true" || (process.env.DATABASE_URL || "").includes("supabase");

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 20,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000,
  ssl: useSsl ? { rejectUnauthorized: false } : false,
});

let isInitialized = false;

const DEFAULT_PERMISSIONS = [
  { key: "dashboard.view", label: "View Dashboard", module: "dashboard" },
  { key: "appointments.view", label: "View Appointments", module: "appointments" },
  { key: "appointments.delete", label: "Delete Appointments", module: "appointments" },
  { key: "inquiries.view", label: "View Inquiries", module: "inquiries" },
  { key: "inquiries.delete", label: "Delete Inquiries", module: "inquiries" },
  { key: "reviews.view", label: "View Google Reviews", module: "reviews" },
  { key: "reviews.manage", label: "Sync, Add & Publish Reviews", module: "reviews" },
  { key: "users.view", label: "View Users", module: "users" },
  { key: "users.manage", label: "Create, Edit & Delete Users", module: "users" },
  { key: "roles.manage", label: "Manage Roles & Permissions", module: "roles" },
];

async function initDb() {
  if (isInitialized) return;

  // 1. Roles table
  await pool.query(`
    CREATE TABLE IF NOT EXISTS roles (
      id SERIAL PRIMARY KEY,
      name VARCHAR(50) UNIQUE NOT NULL,
      description TEXT DEFAULT '',
      is_active BOOLEAN NOT NULL DEFAULT true,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      updated_at TIMESTAMPTZ DEFAULT NOW()
    );
  `);

  // 2. Permissions table
  await pool.query(`
    CREATE TABLE IF NOT EXISTS permissions (
      id SERIAL PRIMARY KEY,
      key VARCHAR(80) UNIQUE NOT NULL,
      label VARCHAR(120) NOT NULL,
      module VARCHAR(50) NOT NULL,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );
  `);

  // 3. Role-Permissions mapping table
  await pool.query(`
    CREATE TABLE IF NOT EXISTS role_permissions (
      id SERIAL PRIMARY KEY,
      role_id INTEGER NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
      permission_id INTEGER NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      UNIQUE (role_id, permission_id)
    );
  `);

  // 4. Users table
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY,
      name VARCHAR(100) NOT NULL,
      email VARCHAR(100) UNIQUE NOT NULL,
      phone VARCHAR(20),
      password VARCHAR(255) NOT NULL,
      role VARCHAR(30) DEFAULT 'Admin',
      role_id INTEGER REFERENCES roles(id) ON DELETE SET NULL,
      is_superadmin BOOLEAN NOT NULL DEFAULT false,
      is_active BOOLEAN NOT NULL DEFAULT true,
      last_login_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      updated_at TIMESTAMPTZ DEFAULT NOW()
    );
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS appointments (
      id SERIAL PRIMARY KEY,
      name VARCHAR(100) NOT NULL,
      phone VARCHAR(20) NOT NULL,
      email VARCHAR(100),
      dept VARCHAR(100) NOT NULL,
      doctor VARCHAR(100) NOT NULL,
      date VARCHAR(50) NOT NULL,
      time VARCHAR(50) NOT NULL,
      status VARCHAR(30) DEFAULT 'pending',
      message TEXT,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS inquiries (
      id SERIAL PRIMARY KEY,
      name VARCHAR(100) NOT NULL,
      phone VARCHAR(20) NOT NULL,
      email VARCHAR(100) NOT NULL,
      department VARCHAR(100) NOT NULL,
      status VARCHAR(30) DEFAULT 'new',
      message TEXT NOT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS google_reviews (
      review_id TEXT PRIMARY KEY,
      reviewer_name TEXT NOT NULL,
      reviewer_photo TEXT DEFAULT '',
      star_rating TEXT NOT NULL DEFAULT 'FIVE',
      rating_num INTEGER NOT NULL DEFAULT 5,
      comment TEXT DEFAULT '',
      reply_comment TEXT DEFAULT '',
      create_time TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      update_time TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      is_publish BOOLEAN NOT NULL DEFAULT true,
      synced_at TIMESTAMPTZ DEFAULT NOW()
    );
  `);

  // Safe migrations for pre-existing tables
  await pool.query(`
    ALTER TABLE roles ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT true;
    ALTER TABLE roles ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();
    ALTER TABLE users ADD COLUMN IF NOT EXISTS role VARCHAR(30) DEFAULT 'Admin';
    ALTER TABLE users ADD COLUMN IF NOT EXISTS role_id INTEGER REFERENCES roles(id) ON DELETE SET NULL;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS is_superadmin BOOLEAN NOT NULL DEFAULT false;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT true;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS last_login_at TIMESTAMPTZ;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();
    ALTER TABLE appointments ADD COLUMN IF NOT EXISTS status VARCHAR(30) DEFAULT 'pending';
    ALTER TABLE inquiries ADD COLUMN IF NOT EXISTS status VARCHAR(30) DEFAULT 'new';
    ALTER TABLE google_reviews ADD COLUMN IF NOT EXISTS is_publish BOOLEAN NOT NULL DEFAULT true;
  `);

  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_appointments_created_at ON appointments (created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_inquiries_created_at ON inquiries (created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_google_reviews_create_time ON google_reviews (create_time DESC);
    CREATE INDEX IF NOT EXISTS idx_role_permissions_role_id ON role_permissions (role_id);
  `);

  // Seed default permissions
  for (const p of DEFAULT_PERMISSIONS) {
    await pool.query(
      `INSERT INTO permissions (key, label, module)
       VALUES ($1, $2, $3)
       ON CONFLICT (key) DO UPDATE SET label = EXCLUDED.label, module = EXCLUDED.module`,
      [p.key, p.label, p.module]
    );
  }

  const permRows = (await pool.query("SELECT id, key FROM permissions")).rows;
  const permIdByKey = Object.fromEntries(permRows.map((p) => [p.key, p.id]));

  // Seed default roles & role_permissions
  const defaultRoles = [
    {
      name: "Admin",
      description: "Full access across all hospital modules",
      permKeys: DEFAULT_PERMISSIONS.map((p) => p.key),
    },
    {
      name: "Doctor",
      description: "View dashboard, appointments, and patient reviews",
      permKeys: ["dashboard.view", "appointments.view", "reviews.view"],
    },
    {
      name: "Receptionist",
      description: "Manage appointments and patient inquiries",
      permKeys: ["dashboard.view", "appointments.view", "inquiries.view"],
    },
  ];

  for (const r of defaultRoles) {
    const roleRes = await pool.query(
      `INSERT INTO roles (name, description, is_active)
       VALUES ($1, $2, true)
       ON CONFLICT (name) DO UPDATE SET description = EXCLUDED.description
       RETURNING id`,
      [r.name, r.description]
    );
    const roleId = roleRes.rows[0].id;
    const existingMap = await pool.query("SELECT 1 FROM role_permissions WHERE role_id = $1 LIMIT 1", [roleId]);
    if (existingMap.rows.length === 0) {
      for (const pk of r.permKeys) {
        if (permIdByKey[pk]) {
          await pool.query(
            `INSERT INTO role_permissions (role_id, permission_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
            [roleId, permIdByKey[pk]]
          );
        }
      }
    }
  }

  const adminRoleRes = await pool.query("SELECT id FROM roles WHERE name = 'Admin' LIMIT 1");
  const adminRoleId = adminRoleRes.rows[0]?.id || null;

  const adminCheck = await pool.query("SELECT id FROM users WHERE email = $1 LIMIT 1", ["admin@gmail"]);
  if (adminCheck.rows.length === 0) {
    await pool.query(
      `INSERT INTO users (name, email, password, role, role_id, is_superadmin, is_active)
       VALUES ($1, $2, $3, $4, $5, true, true)`,
      ["Admin", "admin@gmail", "Qwerty@123", "Admin", adminRoleId]
    );
  } else {
    await pool.query(
      `UPDATE users SET is_superadmin = true, role_id = COALESCE(role_id, $1) WHERE id = $2`,
      [adminRoleId, adminCheck.rows[0].id]
    );
  }

  isInitialized = true;
}

async function query(text, params) {
  if (!isInitialized) {
    await initDb();
  }
  return pool.query(text, params);
}

module.exports = { pool, query, initDb };
