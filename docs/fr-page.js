// The browser side of FingeRing: camera, hand tracking and the feedback screen.
// Camera pictures are used inside this page only and are never uploaded.
(() => {
  const base = new URL('.', document.currentScript.src).href;

  // The game engine is stored compressed (engine.bin) so it is small enough to upload.
  const plainFetch = window.fetch.bind(window);
  window.fetch = async (input, options) => {
    if (!String(input.url || input).endsWith('index.wasm')) return plainFetch(input, options);
    const packed = await plainFetch(base + 'engine.bin');
    if (!packed.ok) return packed;
    return new Response(packed.body.pipeThrough(new DecompressionStream('gzip')),
      { headers: { 'Content-Type': 'application/wasm' } });
  };
  let state = 'idle', status = '', error = false, hidden = false;
  let video, worker, local, busy = false, lastMs = 0, lastTime = -1;
  let queue = [], frame = 0, away = 0, leftAt = 0, box = null;
  const small = document.createElement('canvas');
  const pen = small.getContext('2d', { willReadFrequently: true });
  small.width = 240; small.height = 180;

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) leftAt = performance.now();
    else if (leftAt) { away += (performance.now() - leftAt) / 1000; leftAt = 0; }
  });

  const fail = (msg, e) => { state = 'failed'; error = true; status = msg; if (e) console.error(e); };

  function result(ms, tips) {
    busy = false;
    let light = 0;
    const d = pen.getImageData(0, 0, small.width, small.height).data;
    for (let i = 0; i < d.length; i += 4 * 61) light += (d[i] + d[i + 1] + d[i + 2]) / 3;
    queue.push({ ms, aspect: video.videoWidth / video.videoHeight,
      b: Math.round(light / Math.ceil(d.length / (4 * 61))),
      p: tips.map(([x, y]) => [+(1 - x).toFixed(4), +y.toFixed(4)]) });   // mirrored
    if (queue.length > 5) queue.shift();
  }

  async function onPageTracker() {
    const { FilesetResolver, HandLandmarker } = await import(base + 'mp/vision_bundle.mjs');
    const files = await FilesetResolver.forVisionTasks(base + 'mp/wasm');
    const make = delegate => HandLandmarker.createFromOptions(files, {
      baseOptions: { modelAssetPath: base + 'mp/hand_landmarker.task', delegate },
      runningMode: 'VIDEO', numHands: 2,
      minHandDetectionConfidence: 0.4, minHandPresenceConfidence: 0.3, minTrackingConfidence: 0.3 });
    try { local = await make('GPU'); } catch (e) { local = await make('CPU'); }
  }

  function startWorker() {
    return new Promise((ok, no) => {
      if (!window.Worker || !window.OffscreenCanvas) return no('no worker');
      const w = new Worker(base + 'fr-worker.js');
      w.onerror = e => no(e.message);
      w.onmessage = ({ data }) => {
        if (data.type === 'ready') { worker = w; ok(); }
        else if (data.type === 'hands') result(data.ms, data.tips);
        else if (worker) { busy = false; console.error(data.msg); }
        else { w.terminate(); no(data.msg); }
      };
      w.postMessage({ type: 'init', base });
    });
  }

  async function picture() {
    if (state !== 'running' || video.currentTime === lastTime || busy) return;
    lastTime = video.currentTime;
    busy = true;
    const ms = Math.max(Math.round(performance.now()), lastMs + 1);
    lastMs = ms;
    pen.save(); pen.translate(small.width, 0); pen.scale(-1, 1);
    pen.drawImage(video, 0, 0, small.width, small.height); pen.restore();
    frame++;
    try {
      if (worker) {
        const bmp = await createImageBitmap(video);
        worker.postMessage({ type: 'picture', picture: bmp, ms }, [bmp]);
      } else {
        result(ms, local.detectForVideo(video, ms).landmarks.map(h => [h[8].x, h[8].y]));
      }
    } catch (e) { busy = false; console.error(e); }
  }

  function watch() {
    if (video.requestVideoFrameCallback) {
      const next = () => { picture(); video.requestVideoFrameCallback(next); };
      video.requestVideoFrameCallback(next);
    } else {
      const next = () => { picture(); requestAnimationFrame(next); };
      requestAnimationFrame(next);
    }
  }

  async function start() {
    state = 'starting'; status = 'Opening camera...';
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: false,
        video: { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } } });
    } catch (e) {
      return fail(e.name === 'NotAllowedError'
        ? 'The browser blocked the camera. Allow it from the address bar, then reload the page.'
        : 'No camera found. Close other apps using the webcam, then reload the page.', e);
    }
    try {
      video = document.createElement('video');
      video.muted = true; video.playsInline = true; video.srcObject = stream;
      video.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;opacity:0.01;pointer-events:none';
      document.body.appendChild(video);
      await video.play();
      small.height = Math.round(small.width * video.videoHeight / video.videoWidth) || 180;
      status = 'Loading hand tracking (the first time takes a little while)...';
      try { await startWorker(); }
      catch (e) { console.warn('tracking on the page instead:', e); await onPageTracker(); }
      state = 'running'; status = 'Camera ready. Show your index fingers.';
      watch();
    } catch (e) { fail('Hand tracking could not start. Try Chrome or Edge on a computer.', e); }
  }

  function closeFeedback() {
    if (box) box.remove();
    box = null;
    const c = document.querySelector('canvas');
    if (c) c.focus();
  }

  function feedback() {
    if (box) return;
    const f = window.FR_FORM || {};
    box = document.createElement('div');
    box.style.cssText = 'position:fixed;inset:0;z-index:10;background:rgba(5,5,18,.88);display:flex;align-items:center;justify-content:center;font:15px/1.45 system-ui,sans-serif;color:#eee';
    const area = 'display:block;box-sizing:border-box;width:100%;height:74px;margin:4px 0 12px;padding:8px;border-radius:8px;border:1px solid #8b5cff;background:#0b0b1e;color:#fff;font:inherit;resize:vertical';
    const button = 'font:600 16px system-ui;padding:9px 22px;margin:4px;border-radius:10px;border:2px solid #22e4ff;background:#15152e;color:#fff;cursor:pointer';
    box.innerHTML = `<div style="width:min(460px,92vw);max-height:94vh;overflow:auto;background:#15152e;border:2px solid #8b5cff;border-radius:16px;padding:20px">
      <h2 style="margin:0 0 10px;color:#ff2fd0">Feedback</h2>` + (f.action ? `
      <label>Rating<select id="fr-rating" style="display:block;margin:4px 0 12px;padding:6px;border-radius:8px;background:#0b0b1e;color:#fff">
        <option value="">Choose...</option><option value="5">5 - Loved it</option><option value="4">4 - Good</option>
        <option value="3">3 - Okay</option><option value="2">2 - Not great</option><option value="1">1 - Did not work for me</option></select></label>
      <label>What went wrong?<textarea id="fr-wrong" maxlength="2000" style="${area}"></textarea></label>
      <label>Suggestions<textarea id="fr-ideas" maxlength="2000" style="${area}"></textarea></label>
      <p style="margin:0 0 10px;color:#b8b8d0;font-size:13px">What you write is sent to the developer through Google Forms. Please leave out personal details. Camera pictures are never sent.</p>
      <p id="fr-note" style="margin:0 0 6px;color:#ffb52e"></p>
      <button id="fr-send" style="${button};border-color:#7cff5a">Send</button>`
      : `<p>Feedback is not switched on yet. Please check back soon.</p>`)
      + `<button id="fr-close" style="${button}">Close</button></div>`;
    document.body.appendChild(box);
    for (const type of ['keydown', 'keyup', 'keypress']) box.addEventListener(type, e => e.stopPropagation());
    box.querySelector('#fr-close').onclick = closeFeedback;
    const send = box.querySelector('#fr-send');
    if (!send) return;
    send.onclick = async () => {
      const get = id => box.querySelector(id).value.trim();
      const answers = { rating: get('#fr-rating'), wrong: get('#fr-wrong'), ideas: get('#fr-ideas') };
      const note = box.querySelector('#fr-note');
      if (!answers.rating && !answers.wrong && !answers.ideas) { note.textContent = 'Fill in at least one box.'; return; }
      const body = new URLSearchParams();
      for (const key in answers) if (answers[key]) body.append(f[key], answers[key]);
      send.disabled = true; note.textContent = 'Sending...';
      try {
        // Google does not let the page read the reply, only that the message left
        await fetch(f.action, { method: 'POST', mode: 'no-cors', body });
        note.textContent = 'Sent. Thank you!'; send.remove();
      } catch (e) { send.disabled = false; note.textContent = 'Could not send. Check your connection and try again.'; }
    };
  }

  window.FR = {
    poll(allowed, hide) {
      hidden = hide;
      if (allowed && state === 'idle') start();
      const out = { status, error, frame, w: small.width, h: small.height, away,
        hands: box ? [] : queue };
      queue = []; away = 0;
      return JSON.stringify(out);
    },
    picture() { return new Uint8Array(pen.getImageData(0, 0, small.width, small.height).data.buffer); },
    feedback,
    fullscreen() {
      if (document.fullscreenElement) document.exitFullscreen();
      else document.documentElement.requestFullscreen().catch(() => {});
    }
  };
})();
