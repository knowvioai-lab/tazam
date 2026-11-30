import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import bcrypt from 'bcryptjs';
import { pool, slugify } from '../lib/core.js';

const here = path.dirname(fileURLToPath(import.meta.url));

export const GENRES = ['Action', 'Adventure', 'Comedy', 'Drama', 'Romance', 'Science Fiction', 'Fantasy', 'Horror', 'Thriller', 'Mystery', 'Animation', 'Documentary',
  'Historical', 'Family', 'Educational', 'Experimental', 'Afrofuturism'];
const SECTIONS = [
  ['top_ten', 'Top 10 Most Streamed Movies'], ['continue_watching', 'Continue Watching'], ['recommended', 'Recommended for You'], ['trending_series', 'Trending Series'],
  ['new_releases', 'New Releases'], ['latest_episodes', 'Latest Episodes'], ['free_to_watch', 'Free to Watch'], ['premium', 'Premium Exclusives'],
  ['upcoming_premieres', 'Upcoming Premieres'], ['popular_creators', 'Popular Creators'], ['because_you_watched', 'Because You Watched'], ['hidden_gems', 'Hidden Gems'],
  ['genres', 'Explore by Genre'], ['from_following', 'From Creators You Follow'],
];

export async function migrate() {
  const c = await pool.connect();
  try {
    await c.query('SELECT pg_advisory_lock(424242)');
    await c.query(fs.readFileSync(path.join(here, 'schema.sql'), 'utf8'));
    for (const g of GENRES) await c.query('INSERT INTO genres (name, slug) VALUES ($1,$2) ON CONFLICT DO NOTHING', [g, slugify(g)]);
    for (const [i, [key, title]] of SECTIONS.entries()) await c.query('INSERT INTO homepage_sections (key, title, position) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [key, title, i]);
    await c.query(`INSERT INTO subscription_plans (code, name, price_cents, features) VALUES
      ('free','Free',0,ARRAY['Unlimited discovery feed','Free movies and short films','Free introductory episodes','Trailers and previews','Follow creators','Like, comment and share','Personalized recommendations','Ad-supported viewing']),
      ('premium','Premium',499,ARRAY['Everything in Free','Unlimited standard premium movies','Unlimited standard premium series','Access across all participating creators','Ad-free standard viewing','Full HD streaming','Personalized cinema experience','Watch history sync'])
      ON CONFLICT (code) DO NOTHING`);
    const prem = (await c.query(`SELECT id FROM subscription_plans WHERE code='premium'`)).rows[0];
    // Country-specific pricing examples (configurable by super admin). usd_rate converts local → USD for revenue accounting.
    for (const [country, cur, amt, rate] of [['Nigeria', 'NGN', 250000, 0.00066], ['Ghana', 'GHS', 4500, 0.0667], ['Kenya', 'KES', 39900, 0.00775], ['South Africa', 'ZAR', 6900, 0.054], ['United Kingdom', 'GBP', 399, 1.26], ['India', 'INR', 19900, 0.012]])
      await c.query(`INSERT INTO regional_prices (plan_id, country, currency, amount_minor, usd_rate) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`, [prem.id, country, cur, amt, rate]);
    for (const [t, bps] of [['subscription', 7500], ['premiere', 9000], ['fanclub', 9000], ['tip', 9000], ['advertising', 7000]])
      await c.query(`INSERT INTO revenue_share_rules (revenue_type, creator_bps, platform_bps, version, effective_at) VALUES ($1,$2,$3,1,'2020-01-01') ON CONFLICT DO NOTHING`, [t, bps, 10000 - bps]);
    // Bootstrap super administrator from environment
    if (process.env.ADMIN_EMAIL && process.env.ADMIN_PASSWORD) {
      const ex = (await c.query('SELECT id FROM users WHERE lower(email)=lower($1)', [process.env.ADMIN_EMAIL])).rows[0];
      if (!ex) {
        const u = (await c.query(`INSERT INTO users (full_name, username, email, country, date_of_birth, password_hash, email_verified) VALUES ('Super Admin','admin',$1,'Nigeria','1990-01-01',$2,true) RETURNING id`,
          [process.env.ADMIN_EMAIL.toLowerCase(), await bcrypt.hash(process.env.ADMIN_PASSWORD, 11)])).rows[0];
        for (const r of ['viewer', 'admin']) await c.query('INSERT INTO user_roles VALUES ($1,$2)', [u.id, r]);
        await c.query('INSERT INTO user_preferences (user_id, onboarded) VALUES ($1,true)', [u.id]);
        console.log(`Created super admin ${process.env.ADMIN_EMAIL}`);
      }
    }
  } finally {
    await c.query('SELECT pg_advisory_unlock(424242)').catch(() => {});
    c.release();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) { await migrate(); console.log('Migrations applied'); await pool.end(); }
