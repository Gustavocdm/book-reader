import { Directory, Filesystem } from '@capacitor/filesystem';

export const BOOK_FOLDER = 'Entrelinhas';
const CHUNK_SIZE = 192 * 1024;

export function bookFilePath(name, id, format = 'pdf') {
  const safe = name.normalize('NFC').replace(/[^\p{L}\p{N} ()_-]+/gu, ' ').trim().slice(0, 80) || 'Livro';
  if (!['pdf', 'jri'].includes(format)) throw new Error('Unsupported book format');
  return `${BOOK_FOLDER}/${safe}-${id}.${format}`;
}

function encode(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  }
  return btoa(binary);
}

function decode(data) {
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function createNativeBookFiles(fs, directory = Directory.Documents) {
  return {
    async ensureFolder() {
      const permission = await fs.checkPermissions();
      if (permission.publicStorage !== 'granted') {
        const requested = await fs.requestPermissions();
        if (requested.publicStorage !== 'granted') throw new Error('Public documents permission denied');
      }
      try { await fs.mkdir({ path: BOOK_FOLDER, directory }); }
      catch (error) {
        if (error.code !== 'OS-PLUG-FILE-0010') throw error;
      }
    },
    async store(file, id, name) {
      await this.ensureFolder();
      const path = bookFilePath(name, id, /\.jri$/i.test(file.name) ? 'jri' : 'pdf');
      try {
        for (let offset = 0; offset < file.size; offset += CHUNK_SIZE) {
          const bytes = new Uint8Array(await file.slice(offset, offset + CHUNK_SIZE).arrayBuffer());
          const options = { path, directory, data: encode(bytes) };
          if (!offset) await fs.writeFile(options);
          else await fs.appendFile(options);
        }
        if ((await fs.stat({ path, directory })).size !== file.size) throw new Error('Incomplete PDF copy');
        return path;
      } catch (error) {
        try { await fs.deleteFile({ path, directory }); } catch { /* No partial file to remove. */ }
        throw error;
      }
    },
    async size(path) {
      return (await fs.stat({ path, directory })).size;
    },
    async read(path, begin, end) {
      const chunks = [];
      for (let offset = begin; offset < end; offset += CHUNK_SIZE) {
        const result = await fs.readFile({ path, directory, offset, length: Math.min(CHUNK_SIZE, end - offset) });
        chunks.push(decode(result.data));
      }
      const bytes = new Uint8Array(end - begin);
      let position = 0;
      for (const chunk of chunks) { bytes.set(chunk, position); position += chunk.length; }
      if (position !== bytes.length) throw new Error('Incomplete PDF read');
      return bytes;
    },
    async remove(path) {
      await fs.deleteFile({ path, directory });
    }
  };
}

export const nativeBookFiles = createNativeBookFiles(Filesystem);
