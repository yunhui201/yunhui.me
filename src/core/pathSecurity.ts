import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { codexHome } from './codex.js';

const CONTROL_CHARS = /[\x00-\x1f\x7f]/;
const ALLOWED_EXTERNAL_PROTOCOLS = new Set(['https:', 'ms-windows-store:']);

export interface SafeOpenRootOptions {
  storeDir: string;
  userDataDir?: string;
  homeDir?: string;
  clientHome?: string;
  codexHomeDir?: string;
  extraRoots?: string[];
}

export interface SafeOpenTarget {
  kind: 'directory' | 'file';
  realPath: string;
}

export interface SafeOpenHandlers {
  openDirectory: (dir: string) => Promise<string>;
  showItemInFolder: (file: string) => void;
}

function realpath(target: string): string {
  return typeof fs.realpathSync.native === 'function'
    ? fs.realpathSync.native(target)
    : fs.realpathSync(target);
}

function normalizeForComparison(filePath: string): string {
  const trimmed = filePath.replace(/[\\/]+$/, '');
  const normalized = trimmed || filePath;
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
}

/** Reject UNC shares, mixed-slash UNC, NT object prefixes (\??\, /??/), device namespaces and malformed drive paths. */
export function isUncOrDevicePath(raw: string): boolean {
  if (/^[\\/]{2}/.test(raw)) return true;
  if (/^[\\/]\?\?[\\/]/.test(raw)) return true;
  if (/^[a-zA-Z]:[\\/]{2,}/.test(raw)) return true;
  if (/^[a-zA-Z]:(?![\\/])/.test(raw)) return true;
  if (/^[\\/]{2,}[?.][\\/]/.test(raw)) return true;
  return false;
}

/** Allow only HTTPS and Microsoft Store links without embedded credentials. */
export function allowedExternalUrl(raw: unknown): string {
  if (typeof raw !== 'string') throw new Error('不支持的外部链接');
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 4096 || CONTROL_CHARS.test(trimmed)) {
    throw new Error('不支持的外部链接');
  }
  let u: URL;
  try {
    u = new URL(trimmed);
  } catch {
    throw new Error('不支持的外部链接');
  }
  if (!ALLOWED_EXTERNAL_PROTOCOLS.has(u.protocol) || u.username || u.password) {
    throw new Error('不支持的外部链接');
  }
  return u.href;
}

export function defaultSafeOpenRoots(options: SafeOpenRootOptions): string[] {
  const home = options.homeDir ?? os.homedir();
  const clientHome = options.clientHome ?? process.env.AURORA_CLIENT_HOME;
  const candidates: Array<string | undefined> = [
    options.storeDir,
    options.userDataDir,
    options.codexHomeDir ?? codexHome(),
    path.join(home, '.codex'),
    path.join(home, '.claude'),
    path.join(home, '.gemini'),
    path.join(home, '.opencode'),
    path.join(home, '.config', 'opencode'),
  ];
  if (clientHome) {
    candidates.push(
      path.join(clientHome, '.codex'),
      path.join(clientHome, '.claude'),
      path.join(clientHome, '.gemini'),
      path.join(clientHome, '.opencode'),
      path.join(clientHome, '.config', 'opencode'),
    );
  }
  if (options.extraRoots) candidates.push(...options.extraRoots);

  const seen = new Set<string>();
  const out: string[] = [];
  for (const candidate of candidates) {
    if (!candidate || typeof candidate !== 'string') continue;
    const trimmed = candidate.trim();
    if (!trimmed || CONTROL_CHARS.test(trimmed) || isUncOrDevicePath(trimmed)) continue;
    const resolved = path.resolve(trimmed);
    const key = normalizeForComparison(resolved);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(resolved);
  }
  return out;
}

function isWithinRoot(realTarget: string, realRoot: string): boolean {
  const parsedRoot = path.parse(realRoot);
  if (normalizeForComparison(realRoot) === normalizeForComparison(parsedRoot.root)) {
    return false;
  }
  const targetNorm = normalizeForComparison(realTarget);
  const rootNorm = normalizeForComparison(realRoot);
  return targetNorm === rootNorm || targetNorm.startsWith(rootNorm + path.sep);
}

/**
 * Validate a local path before opening it from IPC.
 * Prevents UNC credential leaks, arbitrary executable launches, and directory escapes.
 */
export function resolveSafeOpenPath(rawPath: unknown, allowedRoots: readonly string[]): SafeOpenTarget {
  if (typeof rawPath !== 'string') throw new Error('无效的本地路径');
  if (!rawPath.trim() || rawPath.length > 4096 || CONTROL_CHARS.test(rawPath)) {
    throw new Error('无效的本地路径');
  }
  if (isUncOrDevicePath(rawPath)) {
    throw new Error('出于安全限制，不允许打开网络共享或设备路径');
  }
  if (process.platform === 'win32' && rawPath.indexOf(':', 2) >= 0) {
    throw new Error('出于安全限制，不允许打开含 NTFS 备用数据流的路径');
  }
  if (!path.isAbsolute(rawPath)) {
    throw new Error('仅支持打开绝对本地路径');
  }

  let realTarget: string;
  try {
    realTarget = realpath(rawPath);
  } catch {
    throw new Error('目标路径不存在或无法访问');
  }

  if (isUncOrDevicePath(realTarget)) {
    throw new Error('出于安全限制，不允许打开指向网络共享或设备的路径');
  }
  if (process.platform === 'win32' && realTarget.indexOf(':', 2) >= 0) {
    throw new Error('出于安全限制，不允许打开含 NTFS 备用数据流的路径');
  }

  const resolvedRoots: string[] = [];
  for (const root of allowedRoots) {
    if (typeof root !== 'string' || !root.trim() || CONTROL_CHARS.test(root) || isUncOrDevicePath(root)) continue;
    try {
      const realRoot = realpath(root);
      if (isUncOrDevicePath(realRoot)) continue;
      if (fs.statSync(realRoot).isDirectory()) resolvedRoots.push(realRoot);
    } catch {
      /* Ignore non-existent candidate roots. */
    }
  }

  if (!resolvedRoots.some((root) => isWithinRoot(realTarget, root))) {
    throw new Error('出于安全限制，仅允许打开云汇受管目录或客户端配置目录');
  }

  let stat: fs.Stats;
  try {
    stat = fs.statSync(realTarget);
  } catch {
    throw new Error('目标路径不存在或无法访问');
  }

  if (stat.isDirectory()) return { kind: 'directory', realPath: realTarget };
  if (stat.isFile()) return { kind: 'file', realPath: realTarget };
  throw new Error('仅支持打开受管目录或在文件管理器中定位受管文件');
}

export async function openSafePath(
  rawPath: unknown,
  allowedRoots: readonly string[],
  handlers: SafeOpenHandlers,
): Promise<{ ok: boolean; message: string; kind: 'directory' | 'file'; realPath: string }> {
  const target = resolveSafeOpenPath(rawPath, allowedRoots);
  if (target.kind === 'file') {
    handlers.showItemInFolder(target.realPath);
    return { ok: true, message: '', kind: 'file', realPath: target.realPath };
  }
  const error = await handlers.openDirectory(target.realPath);
  return { ok: !error, message: error || '', kind: 'directory', realPath: target.realPath };
}
