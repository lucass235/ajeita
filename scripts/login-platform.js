'use strict';

// Login feito pelo usuario em um perfil exclusivo do AJEITA. Nao acessa
// senhas nem cookies de outros sites do navegador pessoal.
const fs = require('node:fs/promises');
const path = require('node:path');
const puppeteer = require('puppeteer-core');

const platforms = {
  tiktok: { name: 'TikTok', domain: /(^|\.)tiktok\.com$/i, url: 'https://www.tiktok.com/login', cookies: ['sessionid', 'sessionid_ss'] },
  instagram: { name: 'Instagram', domain: /(^|\.)instagram\.com$/i, url: 'https://www.instagram.com/accounts/login/', cookies: ['sessionid'] },
  facebook: { name: 'Facebook', domain: /(^|\.)facebook\.com$/i, url: 'https://www.facebook.com/login/', cookies: ['c_user', 'xs'], requireAll: true }
};
const key = process.argv[2];
const platform = platforms[key];

async function main() {
  if (!platform) throw new Error('Plataforma de login invalida.');
  const dataDir = path.resolve(__dirname, '../data', key);
  await fs.mkdir(dataDir, {recursive:true});
  const chromeSetting = `${key.toUpperCase()}_LOGIN_CHROME_PATH`;
  const candidates = [
    process.env[chromeSetting],
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
  ].filter(Boolean);
  let executablePath;
  for (const candidate of candidates) {
    try { await fs.access(candidate); executablePath = candidate; break; } catch {}
  }
  if (!executablePath) throw new Error('Chrome/Edge nao encontrado. Configure ' + chromeSetting + '.');
  const browser = await puppeteer.launch({
    executablePath,
    headless:false,
    userDataDir:path.join(dataDir, 'browser'),
    defaultViewport:null,
    args:['--start-maximized']
  });
  let stopped = false;
  browser.on('disconnected', () => { stopped = true; });
  try {
    const page = (await browser.pages())[0] || await browser.newPage();
    await page.goto(platform.url, {waitUntil:'domcontentloaded', timeout:60000})
      .catch(error => {if (error.name !== 'TimeoutError') throw error;});
    console.log(`Entre no ${platform.name} na janela aberta. A sessao sera salva automaticamente.`);
    const deadline = Date.now() + 20 * 60 * 1000;
    while (!stopped && Date.now() < deadline) {
      const cookies = await browser.cookies().catch(error => { if (stopped) return []; throw error; });
      const platformCookies = cookies.filter(c => platform.domain.test(c.domain));
      const foundCookie = name => platformCookies.some(c => c.name === name && c.value);
      if (platform.requireAll ? platform.cookies.every(foundCookie) : platform.cookies.some(foundCookie)) {
        const rows = platformCookies.filter(c => !/[\t\r\n]/.test(c.domain + c.name + c.value + c.path)).map(c => [
          (c.httpOnly ? '#HttpOnly_' : '') + c.domain,
          c.domain.startsWith('.') ? 'TRUE' : 'FALSE',
          c.path || '/', c.secure ? 'TRUE' : 'FALSE',
          c.expires > 0 ? Math.floor(c.expires) : 0, c.name, c.value
        ].join('\t'));
        const cookieFile = path.join(dataDir, 'cookies.txt');
        const stagingFile = path.join(dataDir, 'cookies.tmp');
        await fs.writeFile(stagingFile, '# Netscape HTTP Cookie File\n' + rows.join('\n') + '\n', {mode:0o600});
        await fs.rename(stagingFile, cookieFile);
        console.log(`LOGIN_${key.toUpperCase()}_CONCLUIDO: sessao salva localmente para o AJEITA.`);
        return;
      }
      await new Promise(resolve => setTimeout(resolve, 2000));
    }
    console.log(`Login nao concluido. Execute npm run login:${key} para tentar novamente.`);
  } finally {
    if (!stopped) await browser.close();
  }
}

main().catch(error => {console.error('Falha no login: ' + error.message);process.exitCode=1;});
