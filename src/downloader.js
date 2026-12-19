'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');
const { normalizeLink } = require('./link');
const { downloadFacebookFallback } = require('./facebook-fallback');
const { downloadTikTokSlideshow, looksLikeTikTokSlideshowError, extractPostUrl, isTikTokHost } = require('./tiktok-slideshow');
const INSTAGRAM_ACCESS_ERROR = /empty media response|age.restricted|restricted video|login.required|login page|log in|registered users/i;

function runProcess(command, args, { timeoutMs = 180000 } = {}) {
  return new Promise((resolve, reject) => {
    let output = '';
    let done = false;
    let timeoutError;
    const child = spawn(command, args, { shell: false, windowsHide: true, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'] });
    const timeout = setTimeout(() => {
      timeoutError = new Error('O tempo limite de ' + Math.round(timeoutMs / 1000) + ' segundos foi excedido.');
      // FFmpeg herda o grupo: nao deixar subprocessos gravando apos a limpeza.
      try {
        if (process.platform !== 'win32' && child.pid) process.kill(-child.pid, 'SIGKILL');
        else child.kill('SIGKILL');
      } catch (err) { if (err.code !== 'ESRCH') child.kill('SIGKILL'); }
    }, timeoutMs);
    function finish(err) {
      if (done) return;
      done = true;
      clearTimeout(timeout);
      if (err) reject(err);
      else resolve(output);
    }
    for (const stream of [child.stdout, child.stderr]) {
      stream.on('data', chunk => { output = (output + chunk.toString('utf8')).slice(-10000); });
    }
    child.on('error', error => finish(new Error('Nao consegui executar ' + command + ': ' + error.message)));
    child.on('close', code => {
      if (done) return;
      if (timeoutError) return finish(timeoutError);
      if (code !== 0) {
        const lines = output.trim().split('\n').slice(-4).join(' ').trim();
        finish(new Error(lines || 'yt-dlp encerrou com codigo ' + code));
      } else finish(null);
    });
  });
}

async function hasVideoStream(filepath) {
  const output = await runProcess('ffprobe', [
    '-v', 'error', '-select_streams', 'v', '-show_entries', 'stream=codec_type', '-of', 'csv=p=0', filepath
  ], { timeoutMs: 30000 });
  return /video/.test(output);
}

function getFriendlyError(error) {
  const message = String(error?.message || error || 'Erro desconhecido');
  if (/Sign in|login required|private|not available|not accessible|unsupported url|not supported/i.test(message)) {
    return 'Nao consegui acessar esse video. Ele pode ser privado, removido ou incompativel com o yt-dlp.';
  }
  if (/larger than max|exceeds max-filesize|File is larger|maior que o limite/i.test(message)) {
    return 'Esse video e maior que o limite configurado.';
  }
  if (/limite de duracao/i.test(message)) {
    return 'Esse video ultrapassa a duracao maxima configurada.';
  }
  if (/ffmpeg|ffprobe/i.test(message)) {
    return 'Nao encontrei o FFmpeg. Instale-o e confira se esta no PATH.';
  }
  if (/No module named yt_dlp/i.test(message)) {
    return 'yt-dlp nao esta instalado. Execute: python -m pip install -U yt-dlp';
  }
  if (/spawn|ENOENT|Nao consegui executar/i.test(message)) {
    return 'Nao encontrei o Python. Instale-o ou ajuste PYTHON_BIN no .env.';
  }
  if (/tim(e|ed) out|tempo limite|timeout/i.test(message)) {
    return 'O download demorou demais. Tente outro video ou tente novamente.';
  }
  return 'Nao consegui baixar ou enviar esse video. Tente um video publico menor.';
}

async function prepareWhatsAppVideo(filepath, { timeoutMs = 180000, maxDurationSeconds = 1200, maxFileMB = 100, startSeconds, clipSeconds, outputPath, fullVideo = false } = {}) {
  const probe = JSON.parse(await runProcess('ffprobe', [
    '-v', 'error', '-show_entries',
    'stream=codec_name,codec_type,profile,pix_fmt,width,height:format=duration,size', '-of', 'json', filepath
  ], { timeoutMs: Math.min(timeoutMs, 30000) }));
  const video = probe.streams.find(stream => stream.codec_type === 'video');
  const audio = probe.streams.find(stream => stream.codec_type === 'audio');
  if (!video) throw new Error('O arquivo baixado nao contem video.');
  if (Number(probe.format?.duration) > maxDurationSeconds) {
    throw new Error('O video excede o limite de duracao configurado.');
  }
  // MP4 e apenas o container: TikTok tambem entrega HEVC + HE-AACv2 nele.
  // Esses codecs sao rejeitados pela validacao de midia do WhatsApp Web.
  const compatibleVideo = video.codec_name === 'h264' && video.pix_fmt === 'yuv420p'
    && Math.max(video.width, video.height) <= 1280;
  const compatibleAudio = !audio || (audio.codec_name === 'aac' && audio.profile === 'LC');
  // Ficar abaixo de 14 MiB permite enviar como video reproduzivel no chat,
  // sem precisar usar o envio como documento para videos maiores.
  // No pedido "completo" o video vai inteiro: o alvo sobe (ate o limite) para manter
  // ~1,2 Mbps; acima de 14 MiB o envio e feito como documento.
  const targetFileMB = fullVideo
    ? Math.min(maxFileMB, Math.max(13.5, Number(probe.format?.duration) * 1.2e6 / 8 / 1048576))
    : Math.min(maxFileMB, 13.5);
  if (clipSeconds === undefined && compatibleVideo && compatibleAudio && Number(probe.format?.size) <= targetFileMB * 1024 * 1024) return filepath;

  const output = outputPath || path.join(path.dirname(filepath), 'whatsapp.mp4');
  const duration = clipSeconds ?? Number(probe.format?.duration);
  // Reserva espaco para audio e container, limitando o bitrate do H.264.
  const maxBitrate = duration > 0
    ? Math.max(64000, Math.floor(targetFileMB * 1024 * 1024 * 8 * 0.9 / duration) - 128000)
    : 2500000;
  await runProcess('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-nostdin', '-y',
    ...(startSeconds !== undefined ? ['-ss', String(startSeconds)] : []), '-i', filepath,
    // FPS fixo evita um ultimo frame ultrapassar os 90s em fontes VFR.
    ...(clipSeconds !== undefined ? ['-t', String(clipSeconds), '-r', '30'] : []),
    '-map', '0:v:0', '-map', '0:a:0?',
    '-vf', "scale=w='min(1280,iw)':h='min(1280,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2",
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '25', '-threads', '2',
    '-maxrate', String(maxBitrate), '-bufsize', String(maxBitrate * 2),
    '-pix_fmt', 'yuv420p', '-profile:v', 'main',
    '-c:a', 'aac', '-profile:a', 'aac_low', '-b:a', '128k', '-ac', '2', '-ar', '44100',
    '-movflags', '+faststart', output
  ], { timeoutMs });
  return output;
}

async function prepareWhatsAppParts(filepath, options = {}) {
  const probe = JSON.parse(await runProcess('ffprobe', [
    '-v', 'error', '-show_entries', 'format=duration', '-of', 'json', filepath
  ], { timeoutMs: 30000 }));
  const duration = Number(probe.format?.duration);
  if (!Number.isFinite(duration) || duration <= 0) throw new Error('Duracao do video invalida.');
  if (duration > (options.maxDurationSeconds ?? 1200)) throw new Error('O video excede o limite de duracao configurado.');
  const parts = [];
  if (options.fullVideo) {
    const output = await prepareWhatsAppVideo(filepath, { ...options, outputPath: path.join(path.dirname(filepath), 'completo.mp4') });
    const stats = await fs.stat(output);
    if (stats.size === 0) throw new Error('Video gerado vazio.');
    if (stats.size > (options.maxFileMB ?? 100) * 1024 * 1024) throw new Error('O arquivo e maior que o limite configurado.');
    return [{ filepath: output, bytes: stats.size }];
  }
  for (let start = 0; start < duration; start += 90) {
    const output = await prepareWhatsAppVideo(filepath, {
      ...options,
      ...(duration > 90 ? {
        startSeconds: start, clipSeconds: Math.min(90, duration - start),
        outputPath: path.join(path.dirname(filepath), `parte-${parts.length + 1}.mp4`)
      } : {})
    });
    const stats = await fs.stat(output);
    if (stats.size === 0) throw new Error('Video gerado vazio.');
    if (stats.size > (options.maxFileMB ?? 100) * 1024 * 1024) throw new Error('O arquivo e maior que o limite configurado.');
    parts.push({ filepath: output, bytes: stats.size });
  }
  return parts;
}

async function downloadVideo(link, options = {}) {
  const url = normalizeLink(link);
  if (!url) throw new Error('Link invalido: somente Facebook, TikTok, Instagram, YouTube e Pinterest.');
  const { hostname, pathname } = new URL(url);
  const isInstagram = /(^|\.)instagram\.com\.?$/i.test(hostname);
  const isFacebook = /(^|\.)(facebook\.com|fb\.watch)\.?$/i.test(hostname);
  const maxFileMB = Math.max(1, Math.min(100, Number(options.maxFileMB) || 100));
  const maxDurationSeconds = Math.max(30, Number(options.maxDurationSeconds) || 1200);
  const timeoutSeconds = Math.max(30, Number(options.timeoutSeconds) || 180);
  const pythonBin = options.pythonBin || (process.platform === 'win32' ? 'python' : 'python3');
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ajeita-'));
  try {
    const cookieArgs = [];
    if (options.tiktokCookiesFile && /(^|\.)tiktok\.com$/i.test(hostname)) {
      // yt-dlp atualiza o cookie jar ao finalizar. A copia por pedido permite
      // montar a sessao original somente para leitura e evita sobrescreve-la.
      const cookieCopy = path.join(tempDir, 'tiktok-cookies.txt');
      try {
        await fs.copyFile(options.tiktokCookiesFile, cookieCopy);
        cookieArgs.push('--cookies', cookieCopy);
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    }
    if (isFacebook) {
      const cookieCopy = path.join(tempDir, 'facebook-cookies.txt');
      try {
        await fs.copyFile(options.facebookCookiesFile || path.resolve(__dirname, '../data/facebook/cookies.txt'), cookieCopy);
        cookieArgs.push('--cookies', cookieCopy);
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    }
    const args = [
      '-m', 'yt_dlp',
      '--ignore-config',
      '--no-playlist',
      '--no-warnings',
      '--no-progress',
      '--no-mtime',
      '--impersonate', 'chrome',
      // YouTube exige um runtime JS para resolver os desafios de extracao.
      '--js-runtimes', 'node',
      '--restrict-filenames',
      '--socket-timeout', '20',
      '--retries', '2',
      '--fragment-retries', '2',
      '--max-filesize', maxFileMB + 'M',
      '--match-filters', 'duration <=? ' + maxDurationSeconds,
      '-f', 'bv*[height<=720][ext=mp4]+ba[ext=m4a]/bv*[height<=720][ext=mp4]+ba/b[height<=720][ext=mp4]/bv*[ext=mp4]+ba/b[ext=mp4]/b',
      '--merge-output-format', 'mp4',
      '--remux-video', 'mp4',
      ...cookieArgs,
      '-o', path.join(tempDir, 'video.%(ext)s'),
      url
    ];
    const isTikTok = isTikTokHost(hostname);
    // Post de fotos do TikTok: o yt-dlp nao baixa as fotos. Monta um video com elas e a musica.
    const slideshowFallback = async (postUrl, originalError) => {
      try {
        await downloadTikTokSlideshow(url, tempDir, {
          pythonBin, runProcess, postUrl,
          timeoutMs: timeoutSeconds * 1000, maxFileMB, maxDurationSeconds,
          cookiesFile: cookieArgs[1]
        });
      } catch (error) {
        // Se nao era mesmo um post de fotos, o erro util e o do yt-dlp.
        if (error?.code === 'NOT_SLIDESHOW' && originalError) throw originalError;
        throw error;
      }
    };
    let output;
    try {
      output = await runProcess(pythonBin, args, { timeoutMs: timeoutSeconds * 1000 });
    } catch (error) {
      if (isInstagram && INSTAGRAM_ACCESS_ERROR.test(error.message)) {
        let ageRestricted = /age.restricted|restricted video/i.test(error.message);
        let accessError = error;
        if (options.instagramCookiesFile) {
          const cookieCopy = path.join(tempDir, 'instagram-cookies.txt');
          try {
            await fs.copyFile(options.instagramCookiesFile, cookieCopy);
            output = await runProcess(pythonBin, [...args.slice(0, -1), '--cookies', cookieCopy, url], { timeoutMs: timeoutSeconds * 1000 });
          } catch (retryError) {
            if (retryError.code !== 'ENOENT' && !INSTAGRAM_ACCESS_ERROR.test(retryError.message)
                && !/video info extraction failed.*HTTP Error (?:401|403|404)/i.test(retryError.message)) throw retryError;
            accessError = retryError;
            ageRestricted ||= /age.restricted|restricted video/i.test(retryError.message);
          }
        }
        if (output === undefined) {
          const shortcode = pathname.match(/\/(?:p|reels?|tv)\/([A-Za-z0-9_-]+)(?:\/|$)/i)?.[1];
          if (!ageRestricted && shortcode && /empty media response/i.test(error.message)) {
            const helper = path.join(__dirname, '..', 'scripts', 'instagram_access.py');
            const access = await runProcess(pythonBin, [helper, shortcode], { timeoutMs: 12000 }).catch(() => '');
            ageRestricted = access.trim() === 'AGE_RESTRICTED';
          }
          const message = ageRestricted
            ? 'O Instagram exige uma conta autorizada a ver este video com restricao de idade.'
            : 'O Instagram nao liberou a midia deste link.';
          const code = ageRestricted ? 'INSTAGRAM_AGE_RESTRICTED' : 'INSTAGRAM_MEDIA_UNAVAILABLE';
          throw Object.assign(new Error(message, { cause: accessError }), { code });
        }
      } else if (isTikTok && looksLikeTikTokSlideshowError(error.message)) {
        output = '';
        await slideshowFallback(extractPostUrl(error.message), error);
      } else if (/(^|\.)facebook\.com$/i.test(hostname) && /Cannot parse data|only available for registered users/i.test(error.message)) {
        // Posts (nao reels) do Facebook: o extrator do yt-dlp costuma quebrar com "Cannot parse data"
        // ou pedir login ("only available for registered users") em videos que o navegador abre normalmente.
        output = '';
        await downloadFacebookFallback(url, tempDir, {
          chromePath: process.env.CHROME_PATH,
          runProcess,
          timeoutMs: timeoutSeconds * 1000,
          maxFileMB
        });
      } else throw error;
    }
    let files = await fs.readdir(tempDir);
    // Slideshow aceito pelo yt-dlp como "video": ele devolve so o audio remuxado em
    // video.mp4, sem fotos. Sem faixa de video, o post de fotos e montado a partir das imagens.
    const downloaded = files.find(file => /^video.*\.mp4$/i.test(file));
    if (isTikTok && downloaded && !await hasVideoStream(path.join(tempDir, downloaded))) {
      await slideshowFallback(null, null);
      files = await fs.readdir(tempDir);
    }
    const filename = files.find(file => /^video.*\.mp4$/i.test(file));
    if (!filename) {
      // O yt-dlp sai com sucesso, sem arquivo, quando o video passa de --max-filesize
      // ou nao atende ao filtro de duracao.
      if (/does not pass filter|duration/i.test(output)) {
        throw Object.assign(new Error('Video acima do limite de duracao (' + Math.round(maxDurationSeconds / 60) + ' min).'), { code: 'TOO_LONG' });
      }
      if (/larger than|max-filesize/i.test(output) || !output.trim()) {
        throw Object.assign(new Error('Video acima do limite de ' + maxFileMB + ' MB (yt-dlp interrompeu o download).'), { code: 'TOO_LARGE' });
      }
      throw new Error('O yt-dlp nao gerou o video. Ultima saida: ' + output.trim().split('\n').slice(-3).join(' ').slice(0, 300));
    }
    const parts = await prepareWhatsAppParts(path.join(tempDir, filename), {
      timeoutMs: timeoutSeconds * 1000,
      maxDurationSeconds,
      maxFileMB,
      fullVideo: Boolean(options.fullVideo)
    });
    return { parts, bytes: parts.reduce((sum, part) => sum + part.bytes, 0), cleanup: () => fs.rm(tempDir, { recursive: true, force: true }) };
  } catch (error) {
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
}

module.exports = { downloadVideo, getFriendlyError, runProcess, prepareWhatsAppVideo, prepareWhatsAppParts };

