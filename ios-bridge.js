// Веб/iOS-мост Подсказчика (замена android-bridge.js для Safari и PWA на iPhone).
// Хранит настройки локально на самом телефоне, общается напрямую с routerai / DeepSeek
// (или через свой сервер) и рендерит страницы PDF в JPEG через PDF.js.
import { parse, chatRequest, replyText, hasFiles, unsupported, PROVIDERS, providerName } from './core.js';

const STORAGE_KEY = 'podskazchik_cfg_v1';

const ERR = {
  offline: 'Нет связи с сервером. Проверь интернет и отправь ещё раз.',
  setup: 'Сначала настрой подключение: кнопка ⚙ вверху.',
  noModel: 'Укажи имя модели в настройках ⚙.',
  bad: 'Сообщение пустое или слишком длинное. Начни новое задание кнопкой «＋».',
  key: name => 'Ключ ' + name + ' не подошёл. Проверь его в настройках ⚙.',
  model: name => name + ' не принял запрос. Проверь имя модели в настройках ⚙.',
  money: name => 'На счёте ' + name + ' закончились деньги. Пополни баланс.',
  files: 'Модель не смогла прочитать вложение. Нужна модель, которая понимает фото и PDF (настройки ⚙).',
  big: 'Файлы слишком большие. Убери часть или начни новое задание кнопкой «＋».',
  busy: 'Слишком много запросов. Попробуй через минуту.',
  down: 'Помощник сейчас недоступен. Попробуй ещё раз через минуту.'
};

function loadConfig() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { provider: 'deepseek', apiKey: '', model: '', apiBase: '', serverUrl: '' };
    const d = JSON.parse(raw) || {};
    return {
      provider: providerName(d.provider),
      apiKey: typeof d.apiKey === 'string' ? d.apiKey.trim() : '',
      model: typeof d.model === 'string' ? d.model.trim() : '',
      apiBase: typeof d.apiBase === 'string' ? d.apiBase.trim() : '',
      serverUrl: typeof d.serverUrl === 'string' ? d.serverUrl.trim() : ''
    };
  } catch (e) {
    return { provider: 'deepseek', apiKey: '', model: '', apiBase: '', serverUrl: '' };
  }
}

function saveConfig(cfg) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg));
}

function activeMode(cfg) {
  if (cfg.serverUrl) return 'server';
  if (cfg.apiKey) return 'direct';
  return 'none';
}

// Быстрый импорт настроек по одноразовой ссылке #setup=... (фрагмент # не уходит по сети).
(function importFromHash() {
  const h = location.hash || '';
  const m = h.match(/(?:^#|&)setup=([A-Za-z0-9\-_]+)/);
  if (!m) return;
  try {
    const b64 = m[1].replace(/-/g, '+').replace(/_/g, '/');
    const jsonStr = decodeURIComponent(escape(atob(b64)));
    const incoming = JSON.parse(jsonStr);
    if (incoming && typeof incoming === 'object') {
      const cur = loadConfig();
      saveConfig({
        provider: providerName(incoming.provider || cur.provider),
        apiKey: typeof incoming.apiKey === 'string' ? incoming.apiKey.trim() : cur.apiKey,
        model: typeof incoming.model === 'string' ? incoming.model.trim() : cur.model,
        apiBase: typeof incoming.apiBase === 'string' ? incoming.apiBase.trim() : cur.apiBase,
        serverUrl: typeof incoming.serverUrl === 'string' ? incoming.serverUrl.trim() : cur.serverUrl
      });
    }
  } catch (e) {
    // Игнорируем некорректный хэш
  }
  history.replaceState(null, '', location.pathname + location.search);
})();

const fail = error => ({ ok: false, data: { error } });

// Стили и верстка окна настроек ⚙ в родном дизайне Подсказчика.
const style = document.createElement('style');
style.textContent = `
#cfgDlg{width:min(94vw,480px);max-height:90dvh;margin:auto;padding:0;border:1px solid var(--border);border-radius:16px;background:var(--surface);color:var(--text);box-shadow:0 16px 40px rgba(0,0,0,.25)}
#cfgDlg::backdrop{background:rgba(15,20,30,.55)}
.cfg-head{position:sticky;top:0;display:flex;align-items:center;justify-content:space-between;padding:12px 16px;border-bottom:2px solid var(--pen);background:var(--surface)}
.cfg-head h2{margin:0;font-size:20px;color:var(--accent)}
.cfg-body{padding:14px 16px;display:flex;flex-direction:column;gap:12px;overflow-y:auto}
.cfg-field{display:flex;flex-direction:column;gap:5px}
.cfg-field label{font-size:14px;font-weight:600}
.cfg-field small{font-size:13px;color:var(--muted);line-height:1.35}
.cfg-row{display:flex;gap:8px}
.cfg-input{width:100%;min-height:42px;border:1px solid var(--border);border-radius:10px;background:var(--bg);color:var(--text);padding:8px 11px;font:inherit;font-size:16px}
.cfg-status{font-size:14px;padding:8px 11px;border-radius:10px;background:var(--bg);border:1px solid var(--border)}
.cfg-status.ok{border-color:var(--ok);color:var(--ok);font-weight:600}
.cfg-adv{border:1px solid var(--border);border-radius:10px;padding:8px 11px;background:var(--bg)}
.cfg-adv summary{cursor:pointer;font-size:14px;font-weight:600;color:var(--muted)}
.cfg-adv[open] summary{margin-bottom:10px}
.cfg-foot{display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap;padding:12px 16px;border-top:1px solid var(--border);background:var(--surface)}
.cfg-save{min-height:42px;border:0;border-radius:10px;background:var(--accent);color:var(--on-accent);font:inherit;font-weight:600;padding:0 18px;cursor:pointer}
.cfg-danger{color:var(--pen);border-color:var(--pen)}
.cfg-tip{font-size:13px;color:var(--muted);background:var(--bg);border-radius:10px;padding:9px 11px;line-height:1.4}
`;
document.head.appendChild(style);

const dlg = document.createElement('dialog');
dlg.id = 'cfgDlg';
dlg.setAttribute('aria-labelledby', 'cfgTitle');
dlg.innerHTML = `
  <form method="dialog" id="cfgForm">
    <div class="cfg-head">
      <h2 id="cfgTitle">⚙ Подключение</h2>
      <button type="button" class="ghost" id="cfgClose" aria-label="Закрыть">✕</button>
    </div>
    <div class="cfg-body">
      <div id="cfgStatus" class="cfg-status"></div>

      <div class="cfg-field">
        <label for="cfgProv">Поставщик нейросети</label>
        <select id="cfgProv" class="cfg-input">
          <option value="deepseek">DeepSeek (api.deepseek.com)</option>
          <option value="routerai">routerai (routerai.ru)</option>
        </select>
      </div>

      <div class="cfg-field">
        <label for="cfgKey">API-ключ</label>
        <div class="cfg-row">
          <input id="cfgKey" type="password" class="cfg-input" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Вставь ключ sk-…">
          <button type="button" class="ghost" id="cfgEye" title="Показать ключ" aria-label="Показать ключ">👁</button>
        </div>
        <small id="cfgKeyHint">Ключ хранится только в памяти этого устройства.</small>
      </div>

      <div class="cfg-field">
        <label for="cfgModel">Модель</label>
        <input id="cfgModel" type="text" class="cfg-input" autocomplete="off" autocapitalize="off" spellcheck="false">
        <small id="cfgModelHint"></small>
      </div>

      <details class="cfg-adv" id="cfgAdv">
        <summary>Дополнительно (свой сервер или адрес API)</summary>
        <div class="cfg-field" style="margin-bottom:10px">
          <label for="cfgBase">Свой адрес API (необязательно)</label>
          <input id="cfgBase" type="url" class="cfg-input" placeholder="https://…">
          <small>Оставь пустым для стандартного адреса поставщика.</small>
        </div>
        <div class="cfg-field">
          <label for="cfgSrv">Адрес своего сервера Подсказчика (необязательно)</label>
          <input id="cfgSrv" type="url" class="cfg-input" placeholder="https://…">
          <small>Если заполнено — ключ берётся с сервера, а поле ключа выше не используется.</small>
        </div>
      </details>

      <div class="cfg-tip" id="cfgIosTip" hidden>
        📱 <b>Совет для iPhone:</b> чтобы сделать иконку на рабочем столе, нажми в Safari кнопку <b>«Поделиться»</b> → <b>«На экран Домой»</b>, затем открой иконку и вставь ключ там.
      </div>
    </div>
    <div class="cfg-foot">
      <button type="button" class="ghost cfg-danger" id="cfgClear">Стереть ключ</button>
      <button type="button" class="ghost" id="cfgCancel">Отмена</button>
      <button type="submit" class="cfg-save">Сохранить</button>
    </div>
  </form>
`;
document.body.appendChild(dlg);

const elProv = dlg.querySelector('#cfgProv');
const elKey = dlg.querySelector('#cfgKey');
const elEye = dlg.querySelector('#cfgEye');
const elKeyHint = dlg.querySelector('#cfgKeyHint');
const elModel = dlg.querySelector('#cfgModel');
const elModelHint = dlg.querySelector('#cfgModelHint');
const elBase = dlg.querySelector('#cfgBase');
const elSrv = dlg.querySelector('#cfgSrv');
const elStatus = dlg.querySelector('#cfgStatus');
const elAdv = dlg.querySelector('#cfgAdv');
const elIosTip = dlg.querySelector('#cfgIosTip');

function maskKey(k) {
  if (!k) return '';
  if (k.length <= 8) return '••••';
  return k.slice(0, 4) + '••••' + k.slice(-4);
}

function updateProviderHints() {
  const p = providerName(elProv.value);
  if (p === 'deepseek') {
    elModel.placeholder = 'По умолчанию: deepseek-flash (или deepseek-chat)';
    elModelHint.textContent = 'Для фото и PDF оставь deepseek-flash (или укажи нужную модель DeepSeek).';
  } else {
    elModel.placeholder = 'Например: google/gemini-2.5-flash';
    elModelHint.textContent = 'Укажи имя модели как в личном кабинете routerai (для фото и PDF выбери мультимодальную модель).';
  }
}

function openSettings(msg) {
  const cfg = loadConfig();
  const mode = activeMode(cfg);
  elProv.value = cfg.provider;
  elKey.type = 'password';
  elKey.value = '';
  elKey.placeholder = cfg.apiKey ? 'Ключ сохранён (' + maskKey(cfg.apiKey) + ') — пусто, чтобы не менять' : 'Вставь ключ sk-…';
  elKeyHint.textContent = cfg.apiKey
    ? 'Ключ уже сохранён на этом устройстве. Оставь поле пустым, если не хочешь его менять.'
    : 'Ключ хранится только в памяти этого телефона и никуда кроме выбранного API не передаётся.';
  elModel.value = cfg.model;
  elBase.value = cfg.apiBase;
  elSrv.value = cfg.serverUrl;
  elAdv.open = Boolean(cfg.apiBase || cfg.serverUrl);

  if (msg) {
    elStatus.textContent = msg;
    elStatus.className = 'cfg-status';
  } else if (mode === 'server') {
    elStatus.textContent = '✓ Работаю через сервер: ' + cfg.serverUrl;
    elStatus.className = 'cfg-status ok';
  } else if (mode === 'direct') {
    const pTitle = PROVIDERS[cfg.provider].title;
    const mName = cfg.model || PROVIDERS[cfg.provider].model || 'не указана';
    elStatus.textContent = '✓ Ключ ' + pTitle + ' сохранён (модель: ' + mName + ')';
    elStatus.className = 'cfg-status ok';
  } else {
    elStatus.textContent = 'Ключ ещё не сохранён. Вставь API-ключ и нажми «Сохранить».';
    elStatus.className = 'cfg-status';
  }

  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isStandalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  elIosTip.hidden = !(isIOS && !isStandalone);

  updateProviderHints();
  if (!dlg.open) dlg.showModal();
}

elProv.addEventListener('change', updateProviderHints);
elEye.addEventListener('click', () => {
  elKey.type = elKey.type === 'password' ? 'text' : 'password';
});
dlg.querySelector('#cfgClose').addEventListener('click', () => dlg.close());
dlg.querySelector('#cfgCancel').addEventListener('click', () => dlg.close());

dlg.querySelector('#cfgClear').addEventListener('click', () => {
  const cfg = loadConfig();
  cfg.apiKey = '';
  cfg.serverUrl = '';
  saveConfig(cfg);
  elKey.value = '';
  elSrv.value = '';
  elKey.placeholder = 'Вставь ключ sk-…';
  elStatus.textContent = 'Ключ стёрт.';
  elStatus.className = 'cfg-status';
});

dlg.querySelector('#cfgForm').addEventListener('submit', e => {
  e.preventDefault();
  const prev = loadConfig();
  const prov = providerName(elProv.value);
  const newKey = elKey.value.trim() || prev.apiKey;
  const model = elModel.value.trim();
  const apiBase = elBase.value.trim();
  const serverUrl = elSrv.value.trim();

  if (serverUrl && !/^https?:\/\//i.test(serverUrl)) {
    elStatus.textContent = 'Адрес сервера должен начинаться с https://';
    elStatus.className = 'cfg-status';
    return;
  }
  if (apiBase && !/^https?:\/\//i.test(apiBase)) {
    elStatus.textContent = 'Адрес API должен начинаться с https://';
    elStatus.className = 'cfg-status';
    return;
  }
  if (!serverUrl && !newKey) {
    elStatus.textContent = 'Вставь API-ключ (или укажи адрес своего сервера).';
    elStatus.className = 'cfg-status';
    return;
  }
  if (!serverUrl && prov === 'routerai' && !model) {
    elStatus.textContent = 'Для routerai нужно указать имя модели (например, google/gemini-2.5-flash).';
    elStatus.className = 'cfg-status';
    return;
  }

  saveConfig({ provider: prov, apiKey: newKey, model, apiBase, serverUrl });
  dlg.close();
});

// Транспорт запросов чата (вызывается из index.html).
window.podskazchikChat = async payload => {
  const cfg = loadConfig();
  const mode = activeMode(cfg);

  if (mode === 'server') {
    try {
      const url = cfg.serverUrl.replace(/\/$/, '') + '/api/chat';
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(60000)
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data && data.text) return { ok: true, data };
      return fail((data && data.error) || ERR.down);
    } catch (e) {
      return fail(ERR.offline);
    }
  }

  if (mode === 'direct') {
    const p = parse(payload);
    if (!p) return fail(ERR.bad);
    const prov = providerName(cfg.provider);
    const name = PROVIDERS[prov].title;
    const bad = unsupported(p, prov);
    if (bad) return fail(bad);

    const model = cfg.model || PROVIDERS[prov].model;
    if (!model) {
      openSettings(ERR.noModel);
      return fail(ERR.noModel);
    }

    const base = (cfg.apiBase || PROVIDERS[prov].base).replace(/\/$/, '');
    let res;
    try {
      res = await fetch(base + '/chat/completions', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'authorization': 'Bearer ' + cfg.apiKey
        },
        body: JSON.stringify(chatRequest(p, model, prov)),
        signal: AbortSignal.timeout(60000)
      });
    } catch (e) {
      return fail(ERR.offline);
    }

    if (res.status === 401 || res.status === 403) return fail(ERR.key(name));
    if (res.status === 402) return fail(ERR.money(name));
    if (res.status === 413) return fail(ERR.big);
    if (res.status === 400 && hasFiles(p)) return fail(ERR.files);
    if (res.status === 400 || res.status === 404 || res.status === 422) return fail(ERR.model(name));
    if (res.status === 429) return fail(ERR.busy);
    if (!res.ok) return fail(ERR.down);

    const data = await res.json().catch(() => null);
    const text = replyText(data);
    return text ? { ok: true, data: { text } } : fail(ERR.down);
  }

  openSettings();
  return fail(ERR.setup);
};

// 📄 Конвертация PDF → картинки страниц в браузере (замена Android PdfRenderer на PDF.js),
// чтобы PDF работали с любой моделью, понимающей фото (включая DeepSeek).
const PDFJS_SOURCES = [
  {
    lib: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.8.69/build/pdf.min.mjs',
    worker: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.8.69/build/pdf.worker.min.mjs'
  },
  {
    lib: 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.8.69/pdf.min.mjs',
    worker: 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.8.69/pdf.worker.min.mjs'
  }
];

let pdfjsPromise = null;
async function loadPdfJs() {
  if (pdfjsPromise) return pdfjsPromise;
  pdfjsPromise = (async () => {
    for (const src of PDFJS_SOURCES) {
      try {
        const mod = await import(src.lib);
        mod.GlobalWorkerOptions.workerSrc = src.worker;
        return mod;
      } catch (e) {
        // пробуем резервный CDN
      }
    }
    pdfjsPromise = null;
    throw new Error('pdfjs_unavailable');
  })();
  return pdfjsPromise;
}

window.podskazchikPdfPages = async (base64, maxPages) => {
  try {
    const pdfjs = await loadPdfJs();
    const bin = atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);

    const doc = await pdfjs.getDocument({ data: bytes }).promise;
    const total = doc.numPages;
    const count = Math.min(total, Math.max(1, maxPages || 4));
    const pages = [];
    const MAX_SIDE = 1600;

    for (let p = 1; p <= count; p++) {
      const page = await doc.getPage(p);
      const vp1 = page.getViewport({ scale: 1 });
      const scale = Math.min(2.5, MAX_SIDE / Math.max(vp1.width, vp1.height, 1));
      const vp = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(vp.width);
      canvas.height = Math.round(vp.height);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport: vp }).promise;
      const jpg = canvas.toDataURL('image/jpeg', 0.85).split(',')[1];
      pages.push(jpg);
    }
    await doc.destroy();
    return { total, pages };
  } catch (e) {
    if (e && e.name === 'PasswordException') {
      return { error: 'PDF защищён паролем. Сфотографируй нужные страницы.' };
    }
    return { error: 'Не получилось открыть PDF. Сфотографируй нужные страницы.' };
  }
};

// Добавляем кнопку настроек ⚙ в шапку рядом с «＋» (точно как в Android-приложении).
const gear = document.createElement('button');
gear.className = 'ghost';
gear.textContent = '⚙';
gear.title = 'Подключение';
gear.setAttribute('aria-label', 'Подключение');
gear.addEventListener('click', () => openSettings());
const hdr = document.querySelector('header');
if (hdr) hdr.appendChild(gear);

// Регистрируем Service Worker для быстрого открытия с экрана «Домой» на iPhone.
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}

// Если запущено через домашний сервер на ПК и на телефоне ключ ещё не введён —
// подхватываем настройки, подготовленные на компьютере (на внешнем хостинге 404 просто игнорируется).
if (location.protocol === 'http:' && activeMode(loadConfig()) === 'none') {
  fetch('/__local_cfg', { cache: 'no-store' })
    .then(r => (r.ok ? r.json() : null))
    .then(d => {
      if (d && (d.apiKey || d.serverUrl)) {
        saveConfig({
          provider: providerName(d.provider),
          apiKey: String(d.apiKey || '').trim(),
          model: String(d.model || '').trim(),
          apiBase: String(d.apiBase || '').trim(),
          serverUrl: String(d.serverUrl || '').trim()
        });
      }
    })
    .catch(() => {});
}

