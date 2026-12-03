// Chạy trong AudioWorklet: gom mẫu mic thành khối 4096 rồi gửi về luồng chính.
class MicCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buf = new Float32Array(4096);
    this.n = 0;
    this.port.onmessage = ({data}) => {
      if (data === 'flush') {
        this.flush();
        this.port.postMessage('flushed');
      }
    };
  }
  flush() {
    if (!this.n) return;
    const samples = this.n === this.buf.length ? this.buf : this.buf.slice(0, this.n);
    this.port.postMessage(samples, [samples.buffer]);
    this.buf = new Float32Array(4096);
    this.n = 0;
  }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch) {
      let offset = 0;
      while (offset < ch.length) {
        const size = Math.min(ch.length - offset, this.buf.length - this.n);
        this.buf.set(ch.subarray(offset, offset + size), this.n);
        this.n += size;
        offset += size;
        if (this.n === this.buf.length) this.flush();
      }
    }
    return true;
  }
}
registerProcessor('mic-capture', MicCapture);
