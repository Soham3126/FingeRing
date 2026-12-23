// Finds the hands away from the game's own thread, so the game stays smooth.
let tracker, kind = 'GPU';
self.onmessage = async ({ data }) => {
  if (data.type === 'init') {
    try {
      const { FilesetResolver, HandLandmarker } = await import(data.base + 'mp/vision_bundle.mjs');
      const files = await FilesetResolver.forVisionTasks(data.base + 'mp/wasm');
      const make = delegate => HandLandmarker.createFromOptions(files, {
        baseOptions: { modelAssetPath: data.base + 'mp/hand_landmarker.task', delegate },
        runningMode: 'VIDEO', numHands: 2,
        minHandDetectionConfidence: 0.4, minHandPresenceConfidence: 0.3, minTrackingConfidence: 0.3 });
      try { tracker = await make('GPU'); } catch (e) { kind = 'CPU'; tracker = await make('CPU'); }
      self.postMessage({ type: 'ready', kind });
    } catch (e) { self.postMessage({ type: 'failed', msg: String(e) }); }
    return;
  }
  try {
    const t0 = performance.now();
    const found = tracker.detectForVideo(data.picture, data.ms).landmarks;
    self.postMessage({ type: 'hands', ms: data.ms, took: performance.now() - t0, tips: found.map(h => [h[8].x, h[8].y]) });
  } catch (e) { self.postMessage({ type: 'failed', msg: String(e) }); }
  data.picture.close();
};
