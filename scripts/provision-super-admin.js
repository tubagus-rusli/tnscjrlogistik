'use strict';

const CLERK_ID = /^user_[A-Za-z0-9_-]{8,}$/;

async function provisionFirstSuperAdmin({ clerkUserId, confirmation, getClerkUser, withTransaction }) {
  if (!CLERK_ID.test(String(clerkUserId || '')) || confirmation !== clerkUserId) throw new Error('Clerk User ID harus valid dan dikonfirmasi secara eksplisit.');
  const clerkUser = await getClerkUser(clerkUserId);
  if (!clerkUser || clerkUser.id !== clerkUserId || clerkUser.banned || clerkUser.locked) throw new Error('Akun Clerk tidak ditemukan, tidak cocok, atau dibatasi.');
  const email = clerkUser.emailAddresses?.find((item) => item.id === clerkUser.primaryEmailAddressId)?.emailAddress;
  if (!email) throw new Error('Akun Clerk harus memiliki email utama terverifikasi.');
  const fullName = [clerkUser.firstName, clerkUser.lastName].filter(Boolean).join(' ') || email;

  return withTransaction(async (client) => {
    await client.query('SELECT pg_advisory_xact_lock($1, $2)', [731204, 1]);
    const current = await client.query("SELECT clerk_user_id, is_active FROM users WHERE role = 'super_admin' FOR UPDATE");
    if (current.rows.length) {
      if (current.rows.length === 1 && current.rows[0].clerk_user_id === clerkUserId && current.rows[0].is_active === true) return { status: 'already_provisioned' };
      throw new Error('Super Admin sudah ada. Provisioning otomatis untuk akun lain ditolak.');
    }
    const profile = await client.query('SELECT id, role FROM users WHERE clerk_user_id = $1 FOR UPDATE', [clerkUserId]);
    if (profile.rows.length) throw new Error('Profil target sudah ada dengan role lain. Tinjau dan ubah secara manual melalui prosedur terkontrol.');
    await client.query("INSERT INTO users (clerk_user_id, email, full_name, role, is_active) VALUES ($1, $2, $3, 'super_admin', TRUE)", [clerkUserId, email, fullName]);
    return { status: 'provisioned' };
  });
}

async function main() {
  const args = process.argv.slice(2);
  const idIndex = args.indexOf('--clerk-user-id');
  const clerkUserId = idIndex >= 0 ? args[idIndex + 1] : '';
  if (!clerkUserId) throw new Error('Gunakan --clerk-user-id user_...');
  if (!process.stdin.isTTY) throw new Error('Provisioning hanya dapat dijalankan dari terminal interaktif pemilik.');
  if (!process.env.CLERK_SECRET_KEY || !process.env.DATABASE_URL) throw new Error('CLERK_SECRET_KEY dan DATABASE_URL harus tersedia dari file environment lokal yang dilindungi.');
  const { createInterface } = require('node:readline/promises');
  const readline = createInterface({ input: process.stdin, output: process.stdout });
  const confirmation = await readline.question(`Ketik ulang Clerk User ID ${clerkUserId} untuk mengonfirmasi provisioning Super Admin: `);
  readline.close();
  const { createClerkClient } = require('@clerk/backend');
  const { Pool } = require('@neondatabase/serverless');
  const clerk = createClerkClient({ secretKey: process.env.CLERK_SECRET_KEY });
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  try {
    const result = await provisionFirstSuperAdmin({
      clerkUserId, confirmation,
      getClerkUser: (id) => clerk.users.getUser(id),
      withTransaction: async (callback) => {
        const client = await pool.connect();
        try { await client.query('BEGIN'); const result = await callback(client); await client.query('COMMIT'); return result; }
        catch (error) { await client.query('ROLLBACK'); throw error; }
        finally { client.release(); }
      },
    });
    console.log(result.status === 'provisioned' ? 'Super Admin berhasil diprovision.' : 'Akun ini sudah menjadi Super Admin aktif; tidak ada perubahan.');
  } finally { await pool.end(); }
}

if (require.main === module) main().catch((error) => { console.error(`Provisioning dibatalkan: ${error.message}`); process.exitCode = 1; });
module.exports = { provisionFirstSuperAdmin };
