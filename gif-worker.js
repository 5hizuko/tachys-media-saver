import { encodeFrame } from './gif-frame.js';

onmessage = ({ data }) => {
  const { id, pixels, width, height, delay, colours } = data;
  const bytes = encodeFrame(pixels, width, height, delay, colours);
  postMessage({ id, bytes }, [bytes.buffer]);
};
