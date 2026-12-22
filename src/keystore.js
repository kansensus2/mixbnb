import { randomBytes, scrypt as scryptCb, createCipheriv, createDecipheriv } from 'node:crypto';
import { promisify } from 'node:util';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { generateMnemonic, english, mnemonicToAccount, privateKeyToAccount } from 'viem/accounts';

const scrypt = promisify(scryptCb);
const KDF = { N: 2 ** 17, r: 8, p: 1, maxmem: 256 * 1024 * 1024 };
export const home = () => process.env.MIXBNB_HOME ?? join(homedir(), '.mixbnb');
const file = () => join(home(), 'keystore.json');

export const accountFrom = (secret) => {
  const s = secret.trim();
  return /^(0x)?[0-9a-fA-F]{64}$/.test(s)
    ? privateKeyToAccount(s.startsWith('0x') ? s : `0x${s}`)
    : mnemonicToAccount(s.replace(/\s+/g, ' '));
};

export async function readKeystore() {
  try { return JSON.parse(await readFile(file(), 'utf8')); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
}

export async function createKeystore(password, secret) {
  if (typeof password !== 'string' || password.length < 10) throw new Error('password must have at least 10 characters');
  const generated = !secret;
  secret ??= generateMnemonic(english);
  const account = accountFrom(secret);
  const salt = randomBytes(16), iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', await scrypt(password, salt, 32, KDF), iv);
  const ct = Buffer.concat([c.update(secret.trim(), 'utf8'), c.final()]);
  const hex = (b) => b.toString('hex');
  await mkdir(home(), { recursive: true, mode: 0o700 });
  // 'wx': never overwrite an existing wallet
  await writeFile(file(), JSON.stringify({ version: 1, address: account.address, salt: hex(salt), iv: hex(iv), tag: hex(c.getAuthTag()), ct: hex(ct) }, null, 2), { flag: 'wx', mode: 0o600 });
  return { account, mnemonic: generated ? secret : undefined };
}

export async function unlock(password) {
  const k = await readKeystore();
  if (!k) throw new Error('no wallet yet');
  const b = (h) => Buffer.from(h, 'hex');
  const d = createDecipheriv('aes-256-gcm', await scrypt(String(password), b(k.salt), 32, KDF), b(k.iv));
  d.setAuthTag(b(k.tag));
  try { return accountFrom(Buffer.concat([d.update(b(k.ct)), d.final()]).toString('utf8')); }
  catch { throw new Error('wrong password'); }
}
