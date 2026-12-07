import fs from 'fs';
import path from 'path';
import { createHash } from 'crypto';
import { spawn } from 'child_process';

/** Builds into a disposable directory so compiler errors cannot alter the live dist. */
export class SourceWatcher {
  private interval?: NodeJS.Timeout;
  private compiler?: ReturnType<typeof spawn>;
  private stopped = false;
  private building = false;
  private snapshot = '';
  private changedAt = 0;
  private dirty = false;

  constructor(private readonly workspace: string,
    private readonly apply: (directory: string) => Promise<void>,
    private readonly report: (message: string) => void,
    private readonly pollMs = 1000,
    private readonly debounceMs = 1000) {}

  start(): void {
    this.snapshot = this.fingerprint();
    this.interval = setInterval(() => this.poll(), this.pollMs);
    this.report('Watch aktif: src, tsconfig.json, package.json dan package-lock.json.');
  }

  stop(): void {
    this.stopped = true;
    if (this.interval) clearInterval(this.interval);
    this.compiler?.kill('SIGKILL');
  }

  private fingerprint(): string {
    const files: string[] = [];
    const source = path.join(this.workspace, 'src');
    const visit = (directory: string) => {
      if (!fs.existsSync(directory)) return;
      for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
        const filename = path.join(directory, entry.name);
        if (entry.isDirectory()) visit(filename);
        else if (entry.isFile() && /\.(ts|json)$/.test(entry.name)) files.push(filename);
      }
    };
    visit(source);
    files.push(...['tsconfig.json', 'package.json', 'package-lock.json'].map(name => path.join(this.workspace, name)));
    const hash = createHash('sha256');
    for (const filename of files.sort()) {
      hash.update(path.relative(this.workspace, filename));
      try { hash.update(fs.readFileSync(filename)); }
      catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
        hash.update('missing');
      }
    }
    return hash.digest('hex');
  }

  private poll(): void {
    if (this.stopped) return;
    try {
      const next = this.fingerprint();
      if (next !== this.snapshot) {
        this.snapshot = next;
        this.changedAt = Date.now();
        this.dirty = true;
      }
      if (this.dirty && !this.building && Date.now() - this.changedAt >= this.debounceMs) {
        void this.build();
      }
    } catch (err) { this.report(`Watch gagal membaca kod: ${String(err)}`); }
  }

  private async build(): Promise<void> {
    this.building = true;
    this.dirty = false;
    const version = this.snapshot;
    let directory: string | undefined;
    try {
      const stagingRoot = path.join(this.workspace, '.mizuki-build');
      fs.mkdirSync(stagingRoot, { recursive: true });
      directory = fs.mkdtempSync(path.join(stagingRoot, 'build-'));
      this.report('Perubahan kod dikesan; build berasingan dimulakan.');
      const success = await this.compile(directory);
      if (this.stopped) return;
      if (this.fingerprint() !== version) {
        this.snapshot = this.fingerprint();
        this.changedAt = Date.now();
        this.dirty = true;
        this.report('Kod berubah semasa build; tunggu build versi terkini.');
        return;
      }
      if (!success) {
        this.report('Build gagal; bot versi lama terus berjalan.');
        return;
      }
      if (!fs.existsSync(path.join(directory, 'index.js'))) {
        this.report('Build tidak menghasilkan index.js; bot versi lama dikekalkan.');
        return;
      }
      await this.apply(directory);
      this.report('Build berjaya; bot dimuat semula.');
    } catch (err) { this.report(`Watch build gagal: ${String(err)}`); }
    finally {
      // directory is generated directly beneath this workspace's staging root.
      if (directory && path.dirname(directory) === path.join(this.workspace, '.mizuki-build')) {
        try { fs.rmSync(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }); }
        catch (err) { this.report(`Folder build sementara tidak dapat dibersihkan: ${String(err)}`); }
      }
      this.building = false;
    }
  }

  private compile(directory: string): Promise<boolean> {
    return new Promise((resolve) => {
      this.compiler = spawn(process.execPath, [
        path.join(this.workspace, 'node_modules/typescript/bin/tsc'),
        '--project', path.join(this.workspace, 'tsconfig.json'),
        '--outDir', directory, '--noEmitOnError', 'true', '--incremental', 'false',
        '--noEmit', 'false',
      ], { cwd: this.workspace, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      const compiler = this.compiler;
      let output = '';
      const collect = (chunk: Buffer) => { output += chunk.toString('utf8').slice(0, Math.max(0, 64_000 - output.length)); };
      compiler.stdout?.on('data', collect);
      compiler.stderr?.on('data', collect);
      const timeout = setTimeout(() => compiler.kill('SIGKILL'), 120_000);
      compiler.on('error', (err) => { output += err.message; });
      compiler.on('close', (code) => {
        clearTimeout(timeout);
        this.compiler = undefined;
        if (code !== 0 && output.trim()) this.report(output.trim());
        resolve(code === 0);
      });
    });
  }
}
