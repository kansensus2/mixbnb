import { randomBytes, scrypt as scryptCb, createCipheriv, createDecipheriv } from 'node:crypto';
import { promisify } from 'node:util';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { generateMnemonic, english, mnemonicToAccount, privateKeyToAccount } from 'viem/accounts';

const scrypt = promisify(scryptCb);
const KDF = { N: 2 ** 17, r: 8, p: 1, maxmem: 256 * 1024 * 1024 };
export const home = () => process.env.MIXBNB_HOME ?? join(homedir(), '.mixbnb');
// The first wallet is keystore.json, as in earlier versions. Others are wallets/<address>.json.
const first = () => join(home(), 'keystore.json');
const folder = () => join(home(), 'wallets');

export const accountFrom = (secret) => {
  const s = secret.trim();
  return /^(0x)?[0-9a-fA-F]{64}$/.test(s)
    ? privateKeyToAccount(s.startsWith('0x') ? s : `0x${s}`)
    : mnemonicToAccount(s.replace(/\s+/g, ' '));
};

const missing = (value) => (e) => { if (e.code === 'ENOENT') return value; throw e; };
const load = async (path) => JSON.parse(await readFile(path, 'utf8'));
const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

async function files() {
  const more = (await readdir(folder()).catch(missing([]))).filter((f) => /^0x[0-9a-f]{40}\.json$/.test(f)).sort();
  const all = await Promise.all([first(), ...more.map((f) => join(folder(), f))].map((p) => load(p).catch(missing(null))));
  return all.filter(Boolean).sort((a, b) => (a.created ?? '').localeCompare(b.created ?? ''));
}
/** Every wallet on this computer: name and address, no secrets. */
export const listWallets = async () => (await files()).map((k, i) => ({ address: k.address, name: k.name ?? `Wallet ${i + 1}` }));

export async function createKeystore(password, secret, name) {
  if (typeof password !== 'string' || password.length < 10) throw new Error('password must have at least 10 characters');
  const generated = !secret;
  secret ??= generateMnemonic(english);
  let account;
  try { account = accountFrom(secret); } catch { throw new Error('this is not a valid recovery phrase or private key'); }
  const known = await listWallets();
  const twin = known.find((w) => same(w.address, account.address));
  if (twin) throw new Error(`this wallet is already here as "${twin.name}"`);
  name = String(name ?? '').trim().slice(0, 40) || `Wallet ${known.length + 1}`;
  if (known.some((w) => w.name === name)) throw new Error(`there is already a wallet named "${name}"`);
  const salt = randomBytes(16), iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', await scrypt(password, salt, 32, KDF), iv);
  const ct = Buffer.concat([c.update(secret.trim(), 'utf8'), c.final()]);
  const hex = (b) => b.toString('hex');
  await mkdir(folder(), { recursive: true, mode: 0o700 });
  const path = known.length ? join(folder(), `${account.address.toLowerCase()}.json`) : first();
  // 'wx': never overwrite an existing wallet
  await writeFile(path, JSON.stringify({ version: 1, name, created: new Date().toISOString(), address: account.address, salt: hex(salt), iv: hex(iv), tag: hex(c.getAuthTag()), ct: hex(ct) }, null, 2), { flag: 'wx', mode: 0o600 });
  return { account, mnemonic: generated ? secret : undefined };
}

export async function unlock(address, password) {
  const k = (await files()).find((x) => same(x.address, address));
  if (!k) throw new Error('no such wallet');
  const b = (h) => Buffer.from(h, 'hex');
  const d = createDecipheriv('aes-256-gcm', await scrypt(String(password), b(k.salt), 32, KDF), b(k.iv));
  d.setAuthTag(b(k.tag));
  try { return accountFrom(Buffer.concat([d.update(b(k.ct)), d.final()]).toString('utf8')); }
  catch { throw new Error('wrong password'); }
}
