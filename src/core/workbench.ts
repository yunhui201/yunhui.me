export const WORKBENCH_URL = 'https://ai.yunhui.me';
export const WORKBENCH_SSO_PATH = '/sso';

export const YUNHUI_ALLOWED_EXTERNAL_ORIGINS = [
  'https://ai.yunhui.me',
  'https://api.yunhui.me',
  'https://yunhui.me',
] as const;

const ALLOWED_ORIGIN_SET = new Set<string>(YUNHUI_ALLOWED_EXTERNAL_ORIGINS);
const MAX_DECODE_ROUNDS = 3;
const MAX_REDIRECT_DEPTH = 2;

const DISALLOWED_QUERY_KEYS = new Set([
  'jwt',
  'token',
  'access_token',
  'accesstoken',
  'refresh_token',
  'refreshtoken',
  'id_token',
  'idtoken',
  'auth_token',
  'authtoken',
  'session_token',
  'sessiontoken',
  'api_key',
  'apikey',
  'authorization',
  'secret',
  'password',
  'key',
]);

const REDIRECT_PARAM_KEYS = new Set([
  'returnto',
  'return_to',
  'redirect',
  'redirect_uri',
  'next',
  'callback',
  'url',
]);

const SENSITIVE_ASSIGNMENT_PATTERN =
  /(?:^|[&#/?;])(jwt|token|access_token|accesstoken|refresh_token|refreshtoken|id_token|idtoken|auth_token|authtoken|session_token|sessiontoken|api_key|apikey|authorization|secret|password|key)=/i;

const JWT_SEGMENT_PATTERN = /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/;
const API_KEY_PATTERN = /(?:^|[^A-Za-z0-9])sk-[A-Za-z0-9_-]{6,}/i;
const VALID_TICKET_PATTERN = /^[A-Za-z0-9_-]{16,128}$/;
const SCHEME_PREFIX_PATTERN = /^[A-Za-z][A-Za-z0-9+.-]*:/;

function decodeOnce(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text.replace(/%([0-9A-Fa-f]{2})/g, (match, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return code >= 0x20 && code <= 0x7e ? String.fromCharCode(code) : match;
    });
  }
}

function decodeVariants(text: string): string[] {
  const variants = [text];
  let current = text;
  for (let i = 0; i < MAX_DECODE_ROUNDS; i++) {
    const next = decodeOnce(current);
    if (next === current) break;
    variants.push(next);
    current = next;
  }
  return variants;
}

function assertNoSecretInText(text: string): void {
  for (const variant of decodeVariants(text)) {
    if (JWT_SEGMENT_PATTERN.test(variant) || API_KEY_PATTERN.test(variant)) {
      throw new Error('外链中禁止携带明文令牌或 API 密钥');
    }
  }
}

function assertAllowedParamKey(key: string): string {
  for (const variant of decodeVariants(key)) {
    const normalized = variant.trim().toLowerCase();
    if (DISALLOWED_QUERY_KEYS.has(normalized)) {
      throw new Error(`外部链接不允许携带敏感参数：${key}`);
    }
  }
  return key.trim().toLowerCase();
}

function validateRedirectParam(key: string, value: string, depth: number): void {
  if (depth >= MAX_REDIRECT_DEPTH) {
    throw new Error(`外部链接不允许嵌套跳转参数：${key}`);
  }
  for (const variant of decodeVariants(value)) {
    if (/[\x00-\x1f\x7f\\]/.test(variant)) {
      throw new Error(`外部链接跳转参数格式无效：${key}`);
    }
    const trimmed = variant.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith('//')) {
      throw new Error(`外部链接跳转参数不允许指向外部域名：${key}`);
    }
    if (SCHEME_PREFIX_PATTERN.test(trimmed) || trimmed.includes('://')) {
      validateYunHuiExternalUrlInternal(trimmed, depth + 1);
      continue;
    }
    if (!trimmed.startsWith('/')) {
      throw new Error(`外部链接跳转参数仅允许站内相对路径或云汇白名单域：${key}`);
    }
    const resolved = new URL(trimmed, WORKBENCH_URL);
    if (resolved.origin !== WORKBENCH_URL) {
      throw new Error(`外部链接跳转参数不允许跨站跳转：${key}`);
    }
    validateYunHuiExternalUrlInternal(resolved.href, depth + 1);
  }
}

function validateParams(params: URLSearchParams, depth: number): void {
  for (const [key, value] of params.entries()) {
    const normalizedKey = assertAllowedParamKey(key);
    assertNoSecretInText(key);
    assertNoSecretInText(value);
    const isRedirect = decodeVariants(key).some((variant) =>
      REDIRECT_PARAM_KEYS.has(variant.trim().toLowerCase()),
    );
    if (isRedirect || REDIRECT_PARAM_KEYS.has(normalizedKey)) {
      validateRedirectParam(key, value, depth);
    }
  }
}

function validateHashFragment(hash: string, depth: number): void {
  if (!hash) return;
  assertNoSecretInText(hash);
  const rawBody = hash.startsWith('#') ? hash.slice(1) : hash;
  for (const variant of decodeVariants(rawBody)) {
    if (SENSITIVE_ASSIGNMENT_PATTERN.test(variant)) {
      throw new Error('外部链接片段中不允许携带敏感参数');
    }
    const candidates = new Set<string>();
    const stripped = variant.replace(/^[/?]+/, '');
    if (stripped) candidates.add(stripped);
    const queryIndex = variant.indexOf('?');
    if (queryIndex >= 0) {
      const afterQuery = variant.slice(queryIndex + 1);
      if (afterQuery) candidates.add(afterQuery);
    }
    for (const candidate of candidates) {
      validateParams(new URLSearchParams(candidate), depth);
    }
  }
}

function validateYunHuiExternalUrlInternal(raw: unknown, depth: number): string {
  if (typeof raw !== 'string' || !raw || raw.length > 2048 || /[\x00-\x20\x7f\\]/.test(raw)) {
    throw new Error('外部链接格式无效');
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('外部链接格式无效');
  }
  if (url.protocol !== 'https:') {
    throw new Error('仅允许使用 HTTPS 协议打开云汇官方站点');
  }
  if (url.username || url.password || url.port) {
    throw new Error('外部链接不允许包含凭据或自定义端口');
  }
  if (!ALLOWED_ORIGIN_SET.has(url.origin)) {
    throw new Error('仅允许打开云汇官方白名单域名（ai.yunhui.me / api.yunhui.me / yunhui.me）');
  }
  assertNoSecretInText(url.pathname);
  assertNoSecretInText(url.search);
  for (const variant of decodeVariants(url.search)) {
    if (SENSITIVE_ASSIGNMENT_PATTERN.test(variant)) {
      throw new Error('外部链接查询参数中不允许携带敏感参数');
    }
  }
  validateParams(url.searchParams, depth);
  validateHashFragment(url.hash, depth);
  return url.href;
}

export function validateYunHuiExternalUrl(raw: unknown): string {
  return validateYunHuiExternalUrlInternal(raw, 0);
}

export function validateWorkbenchTicket(raw: unknown): string {
  if (
    typeof raw !== 'string' ||
    !VALID_TICKET_PATTERN.test(raw) ||
    raw.toLowerCase().includes('sk-') ||
    raw.includes('eyJ')
  ) {
    throw new Error('工作台一次性登录票据无效，禁止拼接明文 JWT 或 API 密钥');
  }
  return raw;
}

export function resolveWorkbenchUrl(options?: { targetUrl?: unknown; ticket?: unknown } | null): string {
  const opts = options && typeof options === 'object' ? options : {};
  const hasTicket = opts.ticket !== undefined && opts.ticket !== null && opts.ticket !== '';
  const hasTarget = opts.targetUrl !== undefined && opts.targetUrl !== null && opts.targetUrl !== '';
  if (hasTicket) {
    const ticket = validateWorkbenchTicket(opts.ticket);
    if (hasTarget) {
      const validatedTarget = new URL(validateYunHuiExternalUrl(opts.targetUrl));
      if (validatedTarget.origin !== WORKBENCH_URL) {
        throw new Error('一次性登录票据仅允许用于云汇在线工作台（ai.yunhui.me）');
      }
    }
    const ssoUrl = new URL(WORKBENCH_SSO_PATH, WORKBENCH_URL);
    ssoUrl.searchParams.set('ticket', ticket);
    return validateYunHuiExternalUrl(ssoUrl.href);
  }
  if (hasTarget) {
    return validateYunHuiExternalUrl(opts.targetUrl);
  }
  return WORKBENCH_URL;
}
