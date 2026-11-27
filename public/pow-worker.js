// Хэрэглэгч форм бөглөж байх зуур арын урсгалд (Web Worker) proof-of-work боддог.
import { searchNonce } from './shared/sha256.js';

self.onmessage = (event) => {
  const { token, difficulty } = event.data;
  let from = 0;
  for (;;) {
    const nonce = searchNonce(token, difficulty, from, 5000);
    if (nonce !== null) {
      self.postMessage({ token, nonce });
      return;
    }
    from += 5000;
  }
};
