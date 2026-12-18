// Generate only the selected demo. Audio data never travels over the network.
export async function renderDemo(item, signal) {
  return new Promise((resolve, reject) => {
    const aborted = () => new DOMException('已取消试听', 'AbortError');
    if (signal?.aborted) return reject(aborted());
    const worker = new Worker(new URL('./music.worker.js', import.meta.url), { type: 'module' });
    function finish() {
      signal?.removeEventListener('abort', cancel);
      worker.terminate();
    }
    function cancel() {
      finish();
      reject(aborted());
    }
    signal?.addEventListener('abort', cancel, { once: true });
    worker.onmessage = ({ data }) => {
      finish();
      resolve(data);
    };
    worker.onerror = worker.onmessageerror = () => {
      finish();
      reject(new Error('本地试听合成失败，请重试或切换曲目。'));
    };
    worker.postMessage({ seed: item.seed, duration: item.duration });
  });
}
