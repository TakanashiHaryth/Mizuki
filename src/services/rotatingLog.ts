import fs from 'fs';
import path from 'path';

/** Keeps a fixed number of bounded files; never scans/deletes unrelated logs. */
export class RotatingLog {
  private size: number;

  constructor(private readonly filePath: string, private readonly maxBytes: number,
    private readonly archives: number) {
    if (!Number.isInteger(maxBytes) || maxBytes < 1 || !Number.isInteger(archives) || archives < 1) {
      throw new Error('Invalid log rotation limits');
    }
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    this.size = fs.existsSync(filePath) ? fs.statSync(filePath).size : 0;
  }

  write(data: Buffer | string): void {
    const buffer = Buffer.isBuffer(data) ? data : Buffer.from(data);
    let offset = 0;
    while (offset < buffer.length) {
      if (this.size >= this.maxBytes) this.rotate();
      const length = Math.min(buffer.length - offset, this.maxBytes - this.size);
      fs.appendFileSync(this.filePath, buffer.subarray(offset, offset + length), { mode: 0o600 });
      this.size += length;
      offset += length;
    }
  }

  private rotate(): void {
    const last = `${this.filePath}.${this.archives}`;
    if (fs.existsSync(last)) fs.unlinkSync(last);
    for (let index = this.archives - 1; index >= 1; index--) {
      const source = `${this.filePath}.${index}`;
      if (fs.existsSync(source)) fs.renameSync(source, `${this.filePath}.${index + 1}`);
    }
    if (fs.existsSync(this.filePath)) fs.renameSync(this.filePath, `${this.filePath}.1`);
    this.size = 0;
  }
}
