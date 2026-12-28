// PDF.js requests only the byte ranges it needs, from a Blob or the
// Android Documents folder; no whole-PDF ArrayBuffer is created.
export function createRangeTransport(pdfjs, source) {
  return new class extends pdfjs.PDFDataRangeTransport {
    constructor() {
      super(source.size, null);
      this.closed = false;
    }

    async requestDataRange(begin, end) {
      try {
        const bytes = source.read
          ? await source.read(begin, end)
          : new Uint8Array(await source.slice(begin, end).arrayBuffer());
        if (!this.closed) this.onDataRange(begin, bytes);
      } catch (error) {
        if (!this.closed) console.error('Unable to read PDF range:', error);
      }
    }

    abort() { this.closed = true; }
  }();
}

export const createBlobRangeTransport = createRangeTransport;
