// PDF.js requests only the byte ranges it needs; large PDFs are never loaded
// into a single ArrayBuffer in the Android WebView.
export function createBlobRangeTransport(pdfjs, blob) {
  return new class extends pdfjs.PDFDataRangeTransport {
    constructor() {
      super(blob.size, null);
      this.closed = false;
    }

    async requestDataRange(begin, end) {
      try {
        const bytes = new Uint8Array(await blob.slice(begin, end).arrayBuffer());
        if (!this.closed) this.onDataRange(begin, bytes);
      } catch (error) {
        if (!this.closed) console.error('Unable to read PDF range:', error);
      }
    }

    abort() { this.closed = true; }
  }();
}
