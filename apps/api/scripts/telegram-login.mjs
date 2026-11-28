#!/usr/bin/env node
/**
 * One-time sign-in of the Telegram account that reads suppliers' channels.
 *
 *   node apps/api/scripts/telegram-login.mjs
 *
 * Asks for api_id / api_hash (from https://my.telegram.org → API development
 * tools), the phone number, the login code Telegram sends, and the 2-step
 * password if the account has one. The resulting session string is written to
 * a file in your home folder (never printed, never committed). Put its content
 * in the server env as TELEGRAM_USER_SESSION, with TELEGRAM_API_ID and
 * TELEGRAM_API_HASH, then delete the file.
 *
 * Optional: set TELEGRAM_USER_PROXY_URL=socks5://host:port first if Telegram
 * is only reachable through a proxy.
 */
import { createInterface } from 'node:readline/promises';
import { writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { stdin, stdout } from 'node:process';
import telegram from 'telegram';
import sessions from 'telegram/sessions/index.js';

const { TelegramClient } = telegram;
const { StringSession } = sessions;

const rl = createInterface({ input: stdin, output: stdout });
const ask = async (question) => (await rl.question(question)).trim();

/** Reads a line without echoing it (for the 2-step password). */
async function askHidden(question) {
  if (!stdin.isTTY) return ask(question);
  rl.pause();
  stdout.write(question);
  return new Promise((resolve) => {
    let value = '';
    stdin.setRawMode(true);
    stdin.resume();
    const onData = (chunk) => {
      for (const ch of chunk.toString('utf8')) {
        if (ch === '\r' || ch === '\n') {
          stdin.setRawMode(false);
          stdin.off('data', onData);
          stdout.write('\n');
          rl.resume();
          resolve(value);
          return;
        }
        if (ch === '\u0003') process.exit(1);
        if (ch === '\u007f' || ch === '\b') value = value.slice(0, -1);
        else value += ch;
      }
    };
    stdin.on('data', onData);
  });
}

function proxyFrom(url) {
  if (!url) return undefined;
  const parsed = new URL(url);
  return {
    ip: parsed.hostname,
    port: Number(parsed.port || 1080),
    socksType: parsed.protocol.startsWith('socks4') ? 4 : 5,
    ...(parsed.username ? { username: decodeURIComponent(parsed.username), password: decodeURIComponent(parsed.password) } : {}),
  };
}

const apiId = Number(await ask('api_id: '));
const apiHash = await ask('api_hash: ');
if (!apiId || !apiHash) {
  console.error('api_id و api_hash لازم است (از my.telegram.org).');
  process.exit(1);
}
const proxy = proxyFrom(process.env.TELEGRAM_USER_PROXY_URL?.trim());
const client = new TelegramClient(new StringSession(''), apiId, apiHash, { connectionRetries: 3, ...(proxy ? { proxy } : {}) });
client.setLogLevel('error');

await client.start({
  phoneNumber: () => ask('شماره موبایل حساب تلگرام (مثل +98912...): '),
  phoneCode: () => ask('کدی که تلگرام فرستاد: '),
  password: () => askHidden('رمز دومرحله‌ای (اگر ندارید Enter): '),
  onError: (error) => console.error('خطا:', error.message),
});

const file = join(homedir(), 'tamas-telegram-session.txt');
writeFileSync(file, `${client.session.save()}\n`, { mode: 0o600 });
await client.disconnect();
rl.close();
console.log(`\nورود موفق بود. نشست در این فایل ذخیره شد:\n  ${file}`);
console.log('محتوای آن را در env سرور با نام TELEGRAM_USER_SESSION بگذارید (همراه TELEGRAM_API_ID و TELEGRAM_API_HASH) و بعد فایل را پاک کنید.');
process.exit(0);
