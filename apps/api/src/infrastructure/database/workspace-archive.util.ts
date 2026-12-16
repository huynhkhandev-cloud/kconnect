import { Zip, ZipDeflate, ZipPassThrough } from 'fflate';

export interface ArchiveFile {
  path: string;
  content: AsyncIterable<Uint8Array>;
}

// Feed one source chunk at a time so the GridFS writer controls backpressure.
export async function* zipWorkspace(files: AsyncIterable<ArchiveFile>) {
  const chunks: Uint8Array[] = [];
  let size = 0;
  let entries = 0;
  const zip = new Zip((err, chunk) => {
    if (err) throw err;
    size += chunk.byteLength;
    if (size >= 0xffffffff) throw new Error('Workspace exceeds the ZIP32 archive limit');
    chunks.push(chunk);
  });
  try {
    for await (const file of files) {
      if (++entries >= 65535) throw new Error('Workspace exceeds the ZIP32 entry limit');
      const entry = file.path.endsWith('.jsonl')
        ? new ZipDeflate(file.path, { level: 3 })
        : new ZipPassThrough(file.path);
      zip.add(entry);
      for await (const bytes of file.content) {
        entry.push(bytes);
        if (entry.size >= 0xffffffff)
          throw new Error('Workspace data exceeds the ZIP32 file limit');
        yield* chunks.splice(0);
      }
      entry.push(new Uint8Array(), true);
      yield* chunks.splice(0);
    }
    zip.end();
    yield* chunks;
  } finally {
    zip.terminate();
  }
}
