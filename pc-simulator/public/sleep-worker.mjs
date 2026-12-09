// Makes sleep sound pieces off the page's thread (public/sleep-sounds.mjs asks for them), so the eyes never wait.
import { makePiece } from './sleep-sounds.mjs';

onmessage = ({ data }) => {
  const out = makePiece(data.kind, data.index, data.length);
  postMessage({ id: data.id, out }, [out.buffer]);
};
