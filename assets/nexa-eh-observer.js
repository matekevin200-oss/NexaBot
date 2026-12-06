(() => {
  'use strict';

  const root = document.querySelector('[data-eh-observer]');
  if (!root) return;

  const lang = root.dataset.language === 'hu' ? 'hu' : 'en';
  const t = (en, hu) => lang === 'hu' ? hu : en;
  const share = root.querySelector('[data-observer-share]');
  const start = root.querySelector('[data-observer-start]');
  const stop = root.querySelector('[data-observer-stop]');
  const video = root.querySelector('[data-observer-preview]');
  const preview = root.querySelector('[data-observer-crop-preview]');
  const status = root.querySelector('[data-observer-status]');
  const results = document.querySelector('[data-observer-results]');
  const cropInputs = [...root.querySelectorAll('[data-observer-crop]')];
  if (!share || !start || !stop || !video || !status || cropInputs.length !== 4) return;

  const path = new URL(root.dataset.action || '', window.location.href);
  if (path.origin !== window.location.origin || path.pathname !== window.location.pathname) return;

  const quickStart = root.dataset.observerQuickStart === 'true';
  const cropKey = `nexa:eh-observer:crop:v1:${path.pathname}:${root.dataset.factionId}`;
  const shareLabel = share.textContent;
  let savedCrop = loadCrop();
  if (savedCrop) cropInputs.forEach(input => { input.value = savedCrop[input.dataset.observerCrop]; });

  const scanDelay = 4_000;
  const usernamePattern = /^@[A-Za-z0-9_]{3,20}$/;
  const timestamp = new Intl.DateTimeFormat(lang === 'hu' ? 'hu-HU' : 'en-GB', {
    timeZone: 'Europe/Budapest', dateStyle: 'short', timeStyle: 'medium'
  });
  const canvas = document.createElement('canvas');
  let generation = 0;
  let requestingShare = false;
  let preparing = false;
  let stream;
  let worker;
  let timer;
  let runId;
  let runExpiresAt;
  let fixedCrop;
  let baseline = false;
  let previous = new Set();
  const submitted = new Set();

  function show(message) {
    if (status.textContent !== message) status.textContent = message;
  }

  function validCrop(values) {
    const { left, top, width, height } = values || {};
    if ([left, top, width, height].every(Number.isFinite) && left >= 0 && top >= 0 && width > 0 && height > 0
      && left + width <= 100 && top + height <= 100) return { left, top, width, height };
    return null;
  }

  function crop() {
    return validCrop(Object.fromEntries(cropInputs.map(input => [input.dataset.observerCrop, input.valueAsNumber])));
  }

  function loadCrop() {
    try { return validCrop(JSON.parse(localStorage.getItem(cropKey))); }
    catch { return null; }
  }

  function saveCrop(selection) {
    savedCrop = selection;
    try { localStorage.setItem(cropKey, JSON.stringify(selection)); }
    catch { /* Continue without persisted browser settings. */ }
  }

  function canQuickStart(selection = crop()) {
    return quickStart && savedCrop && selection && Object.keys(savedCrop).every(key => savedCrop[key] === selection[key]);
  }

  function updateButtons() {
    const selection = crop();
    const label = canQuickStart(selection) ? t('Share window and start', 'Ablak megosztása és indítás') : shareLabel;
    if (share.textContent !== label) share.textContent = label;
    share.disabled = requestingShare || Boolean(stream);
    start.disabled = requestingShare || !stream || !video.videoWidth || !selection || preparing || Boolean(runId);
    stop.disabled = !requestingShare && !stream && !preparing;
    cropInputs.forEach(input => { input.disabled = preparing || Boolean(runId); });
  }

  function draw(target, area, maxSide) {
    if (!area || video.readyState < 2) return false;
    const left = Math.round(video.videoWidth * area.left / 100);
    const top = Math.round(video.videoHeight * area.top / 100);
    const width = Math.min(video.videoWidth - left, Math.round(video.videoWidth * area.width / 100));
    const height = Math.min(video.videoHeight - top, Math.round(video.videoHeight * area.height / 100));
    if (width < 16 || height < 16) return false;

    const scale = Math.min(2, maxSide / Math.max(width, height));
    target.width = Math.round(width * scale);
    target.height = Math.round(height * scale);
    const context = target.getContext('2d', { alpha: false });
    if (!context) return false;
    context.drawImage(video, left, top, width, height, 0, 0, target.width, target.height);
    return true;
  }

  function previewCrop() {
    if (preview) preview.hidden = !stream || !draw(preview, fixedCrop || crop(), 640);
    updateButtons();
  }

  async function post(action, values = {}, usernames = [], keepalive = false) {
    const body = new URLSearchParams({ action, csrf: root.dataset.csrf, faction: root.dataset.factionId, ...values });
    usernames.forEach(username => body.append('username', username));
    const response = await fetch(path, { method: 'POST', credentials: 'same-origin', cache: 'no-store', redirect: 'error', body, keepalive, headers: { Accept: 'application/json' } });
    if (!response.ok) throw Object.assign(new Error('Observation request failed'), { status: response.status });
    const data = await response.json();
    if (!data.ok) throw new Error('Invalid observation response');
    return data;
  }

  function closeRun(id) {
    if (id) void post('observe_stop', { run_id: id }, [], true).catch(() => undefined);
  }

  function end(message = t('Window sharing and observation stopped.', 'Az ablakmegosztás és a megfigyelés leállt.')) {
    generation++;
    clearTimeout(timer);
    const stoppedRun = runId;
    runId = undefined;
    runExpiresAt = undefined;
    requestingShare = false;
    preparing = false;
    fixedCrop = undefined;
    stream?.getTracks().forEach(track => track.stop());
    stream = undefined;
    video.pause();
    video.srcObject = null;
    video.hidden = true;
    if (preview) {
      preview.hidden = true;
      preview.width = 0;
      preview.height = 0;
    }
    canvas.width = 0;
    canvas.height = 0;
    if (worker) void worker.terminate().catch(() => undefined);
    worker = undefined;
    baseline = false;
    previous = new Set();
    submitted.clear();
    updateButtons();
    show(message);
    closeRun(stoppedRun);
  }

  async function shareWindow() {
    if (!navigator.mediaDevices?.getDisplayMedia) {
      show(t('Window sharing requires a compatible desktop browser.', 'Az ablakmegosztáshoz kompatibilis asztali böngésző kell.'));
      return;
    }
    const current = ++generation;
    requestingShare = true;
    updateButtons();
    try {
      const capture = await navigator.mediaDevices.getDisplayMedia({
        audio: false,
        video: { displaySurface: 'window', cursor: 'never', frameRate: { ideal: 2, max: 4 } },
        selfBrowserSurface: 'exclude', surfaceSwitching: 'exclude', monitorTypeSurfaces: 'exclude'
      });
      const track = capture.getVideoTracks()[0];
      if (current !== generation || track?.getSettings()?.displaySurface !== 'window') {
        capture.getTracks().forEach(item => item.stop());
        if (current === generation) end(t('Choose a game window instead of an entire screen or browser tab.', 'A teljes képernyő vagy egy böngészőlap helyett a játékablakot válaszd ki.'));
        return;
      }
      stream = capture;
      track.addEventListener('ended', () => { if (current === generation) end(); }, { once: true });
      video.srcObject = stream;
      video.hidden = false;
      await video.play();
      if (current !== generation) return;
      requestingShare = false;
      previewCrop();
      if (canQuickStart()) {
        await startObserving();
        return;
      }
      show(t('Crop the preview to the roster, with the @usernames visible.', 'A kivágásban csak a játékoslista és a látható @felhasználónevek legyenek.'));
    } catch (error) {
      if (current === generation) end(error.name === 'NotAllowedError'
        ? t('Window sharing was declined or cancelled.', 'Az ablakmegosztást nem engedélyezték vagy megszakították.')
        : t('The window could not be shared. Try selecting it again.', 'Az ablak megosztása sikertelen. Válaszd ki újra az ablakot.'));
    }
  }

  function recognizedNames(data) {
    const names = new Set();
    for (const block of data.blocks || []) {
      for (const paragraph of block.paragraphs || []) {
        for (const line of paragraph.lines || []) {
          for (const word of line.words || []) {
            if (!usernamePattern.test(word.text)) continue;
            // Tesseract gives unknown handles a low dictionary score even when their individual characters are clear.
            const symbols = word.symbols || [];
            if (symbols.map(symbol => symbol.text).join('') === word.text && symbols.every(symbol => symbol.confidence >= 86)) {
              names.add(word.text.toLowerCase());
            }
          }
        }
      }
    }
    return names;
  }

  function showRecords(rows = []) {
    if (!results || !rows.length) return;
    const update = document.createDocumentFragment();
    for (const observation of rows) {
      const name = '@' + String(observation.username || '').replace(/^@/, '');
      const date = new Date(observation.observed_at);
      if (!usernamePattern.test(name) || !Number.isFinite(date.getTime())) continue;
      const row = document.createElement('tr');
      const kind = observation.is_baseline ? t('Initial roster snapshot', 'Kezdő pillanatkép') : t('First observed', 'Először észlelve');
      for (const value of [name, timestamp.format(date), kind]) {
        const cell = document.createElement('td');
        cell.textContent = value;
        row.append(cell);
      }
      update.append(row);
    }
    if (update.childElementCount) results.querySelector('[data-observer-empty]')?.remove();
    results.prepend(update);
  }

  async function scan(current) {
    if (current !== generation || !runId || !worker) return;
    if (Date.now() >= runExpiresAt) {
      end(t('The observation session expired. Share the window again to continue.', 'A megfigyelési munkamenet lejárt. A folytatáshoz oszd meg újra az ablakot.'));
      return;
    }
    const track = stream?.getVideoTracks()[0];
    if (track?.muted || !draw(canvas, fixedCrop, 1800)) {
      previous = new Set();
      show(t('Waiting for a visible roster in the shared window.', 'Várakozás a megosztott ablakban látható játékoslistára.'));
      timer = setTimeout(() => scan(current), scanDelay);
      return;
    }

    try {
      const { data } = await worker.recognize(canvas, {}, { blocks: true });
      if (current !== generation) return;
      const names = recognizedNames(data);
      const repeated = [...names].filter(name => previous.has(name));
      const stableBaseline = repeated.length > 0 && repeated.length === names.size && repeated.length === previous.size;
      previous = names;
      const newNames = repeated.filter(name => !submitted.has(name)).slice(0, 44);
      if (newNames.length && (baseline || stableBaseline)) {
        const { inserted } = await post('observe_names', { run_id: runId }, newNames);
        if (current !== generation) return;
        newNames.forEach(name => submitted.add(name));
        baseline = true;
        showRecords(inserted);
      }
      show(!baseline
        ? t('Reading the initial roster. Keep the @usernames visible for two scans.', 'A kezdő lista beolvasása. Hagyd láthatóan az @felhasználóneveket két beolvasás idejére.')
        : !names.size
          ? t('No readable @usernames in the crop. Keep the roster open.', 'A kivágásban nincs olvasható @felhasználónév. Tartsd nyitva a játékoslistát.')
          : t('Observing the shared roster.', 'A megosztott játékoslista figyelése folyamatban.'));
    } catch (error) {
      if (current !== generation) return;
      if ([401, 403, 404, 409, 410].includes(error.status)) {
        end(t('Access to this observation session has ended.', 'A megfigyelési munkamenethez való hozzáférés megszűnt.'));
        return;
      }
      show(t('Reading or saving failed temporarily. Retrying shortly.', 'A beolvasás vagy mentés átmenetileg sikertelen. Hamarosan újrapróbálkozunk.'));
    }
    if (current === generation) timer = setTimeout(() => scan(current), scanDelay);
  }

  async function startObserving() {
    if (requestingShare || !stream || preparing || runId) return;
    const selection = crop();
    if (!draw(canvas, selection, 1800)) {
      show(t('Choose a valid crop within the video preview.', 'Adj meg egy érvényes kivágást az előnézeten belül.'));
      return;
    }
    const current = generation;
    fixedCrop = selection;
    preparing = true;
    updateButtons();
    show(t('Starting the on-device text reader.', 'A helyi szövegfelismerő indítása.'));
    try {
      const localWorker = await window.Tesseract.createWorker('eng', 1, {
        workerPath: '/assets/eh-ocr/worker.min.js', corePath: '/assets/eh-ocr/', langPath: '/assets/eh-ocr/',
        workerBlobURL: false, cacheMethod: 'none'
      });
      if (current !== generation) {
        await localWorker.terminate();
        return;
      }
      worker = localWorker;
      await worker.setParameters({ tessedit_pageseg_mode: window.Tesseract.PSM.SPARSE_TEXT });
      if (current !== generation) return;
      const session = await post('observe_start');
      if (current !== generation) {
        closeRun(session.id);
        return;
      }
      runId = session.id;
      runExpiresAt = Date.parse(session.expires_at);
      if (!runId || !Number.isFinite(runExpiresAt)) throw new Error('Invalid observation session');
      saveCrop(selection);
      preparing = false;
      updateButtons();
      show(t('Reading the initial roster.', 'A kezdő játékoslista beolvasása.'));
      void scan(current);
    } catch (_error) {
      if (current === generation) end(t('Observation could not start. Reload the page and try again.', 'A megfigyelés nem indult el. Töltsd újra az oldalt, és próbáld újra.'));
    }
  }

  share.addEventListener('click', shareWindow);
  start.addEventListener('click', startObserving);
  stop.addEventListener('click', () => end());
  cropInputs.forEach(input => input.addEventListener('input', previewCrop));
  video.addEventListener('loadeddata', previewCrop);
  video.addEventListener('resize', previewCrop);
  window.addEventListener('pagehide', () => end());
  updateButtons();
})();
