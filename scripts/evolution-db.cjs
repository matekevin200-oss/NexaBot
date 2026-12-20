'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { Client } = require('pg');

async function migrate(direction, directory) {
  if (!['up','down','status'].includes(direction) || !process.env.DATABASE_URL) {
    throw Error('Usage: DATABASE_URL=... node scripts/evolution-db.cjs status | up /backup/dir | down /backup/dir');
  }
  const db = new Client({ connectionString:process.env.DATABASE_URL,
    ssl: process.env.DATABASE_SSL === 'false' ? false : {rejectUnauthorized:true} });
  await db.connect();
  try {
    await db.query('SELECT pg_advisory_lock(600105)');
    const { rows:[state] } = await db.query(`SELECT to_regclass('nexa6_theme') IS NOT NULL AS installed,
      to_regclass('nexabot_owner_settings') IS NOT NULL AND to_regclass('nexabot_public_panels') IS NOT NULL
      AND to_regclass('nexabot_role_panels') IS NOT NULL AND to_regclass('nexabot_game_voice_settings') IS NOT NULL
      AND to_regclass('nexabot_ticket_open_locks') IS NOT NULL AND to_regclass('nexabot_audit_logs') IS NOT NULL AS ready`);
    if (direction === 'status') return console.log(state);
    if (!state.ready) throw Error('Initialize the existing NEXA database first.');
    if (state.installed === (direction==='up')) return console.log('Already in the requested state.');
    if (!directory || !path.isAbsolute(directory)) throw Error('An absolute, private backup directory is required.');
    const root=fs.realpathSync(path.resolve(__dirname,'..'));
    const dir=fs.realpathSync(directory);
    if (dir===root || dir.startsWith(root+path.sep) || (fs.statSync(dir).mode & 0o077)) {
      throw Error('Use a 0700 directory outside the repository.');
    }
    const p=db.connectionParameters;
    const env={PATH:process.env.PATH, PGHOST:p.host, PGPORT:String(p.port), PGDATABASE:p.database,
      PGUSER:p.user, PGPASSWORD:p.password, PGSSLMODE:p.ssl?'verify-full':'disable'};
    if (process.env.PGSSLROOTCERT) env.PGSSLROOTCERT=process.env.PGSSLROOTCERT;
    const file=path.join(dir,`nexa-before-${direction}-${Date.now()}.dump`);
    const fd=fs.openSync(file,'wx',0o600);
    try {
      const dump=spawnSync('pg_dump',['--format=custom','--no-password'],{env,stdio:['ignore',fd,'inherit']});
      if (dump.status!==0) throw Error('Backup failed. No migration executed.');
      fs.fsyncSync(fd);
    } finally { fs.closeSync(fd); }
    const verify=spawnSync('pg_restore',['--list',file],{env,encoding:'utf8',maxBuffer:16*1024*1024});
    if (verify.status!==0 || !verify.stdout.includes('nexabot_owner_settings')) throw Error('Backup verification failed.');
    console.log('Backup verified', file);
    const sql=fs.readFileSync(path.resolve(__dirname,'../migrations/006_evolution.'+direction+'.sql'),'utf8');
    await db.query('BEGIN');
    try {
      await db.query("SET LOCAL lock_timeout='5s'");
      await db.query(sql);
      await db.query('COMMIT');
    } catch (error) {
      await db.query('ROLLBACK');
      throw error;
    }
    console.log('Evolution migration completed',direction);
  } finally { await db.end(); }
}
migrate(...process.argv.slice(2)).catch(error=>{
  console.error(error.code || 'Migration failed', String(error.message).replace(/postgres(?:ql)?:\/\/\S+/gi,'[redacted]'));
  process.exitCode=1;
});
