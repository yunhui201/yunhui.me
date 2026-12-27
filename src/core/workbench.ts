export const WORKBENCH_URL = 'https://ai.yunhui.me';
export const WORKBENCH_SSO_PATH = '/sso';

export const YUNHUI_ALLOWED_EXTERNAL_ORIGINS = [
  'https://ai.yunhui.me',
  'https://api.yunhui.me',
  'https://yunhui.me',
] as const;

const ALLOWED_ORIGIN_SET = new Set<string>(YUNHUI_ALLOWED_EXTERNAL_ORIGINS);
const DISALLOWED_QUERY_KEYS = new Set([
  'jwt',
  'token',
  'access_token',
  'accesstoken',
  'refresh_token',
  'refreshtoken',
  'session_token',
  'sessiontoken',
  'api_key',
  'apikey',
  'authorization',
  'secret',
  'password',
  'key',
]);

const JWT_SEGMENT_PATTERN = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/;
const API_KEY_PATTERN = /(?:^|[\s/?&#=:])sk-[A-Za-z0-9_-]{6,}/i;
const VALID_TICKET_PATTERN = /^[A-Za-z0-9_-]{16,128}$/;

function assertNoSecretInText(text: string): void {
  if (JWT_SEGMENT_PATTERN.test(text) || API_KEY_PATTERN.test(text)) {
    throw new Error('外链中禁止携带明文令牌或 API 密钥');
  }
}

export function validateYunHuiExternalUrl(raw: unknown): string {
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
  assertNoSecretInText(url.hash);
  for (const [key, value] of url.searchParams.entries()) {
    if (DISALLOWED_QUERY_KEYS.has(key.toLowerCase())) {
      throw new Error(`外部链接不允许携带敏感参数：${key}`);
    }
    assertNoSecretInText(value);
  }
  return url.href;
}

export function validateWorkbenchTicket(raw: unknown): string {
  if (typeof raw !== 'string' || !VALID_TICKET_PATTERN.test(raw) || /^sk-/i.test(raw) || /^eyJ/i.test(raw)) {
    throw new Error('工作台一次性登录票据无效，禁止拼接明文 JWT 或 API 密钥');
  }
  return raw;
}

export function resolveWorkbenchUrl(options: { targetUrl?: unknown; ticket?: unknown } = {}): string {
  const hasTicket = options.ticket !== undefined && options.ticket !== null && options.ticket !== '';
  const hasTarget = options.targetUrl !== undefined && options.targetUrl !== null && options.targetUrl !== '';
  if (hasTicket) {
    const ticket = validateWorkbenchTicket(options.ticket);
    if (hasTarget) {
      const validatedTarget = new URL(validateYunHuiExternalUrl(options.targetUrl));
      if (validatedTarget.origin !== WORKBENCH_URL) {
        throw new Error('一次性登录票据仅允许用于云汇在线工作台（ai.yunhui.me）');
      }
    }
    const ssoUrl = new URL(WORKBENCH_SSO_PATH, WORKBENCH_URL);
    ssoUrl.searchParams.set('ticket', ticket);
    return validateYunHuiExternalUrl(ssoUrl.href);
  }
  if (hasTarget) {
    return validateYunHuiExternalUrl(options.targetUrl);
  }
  return WORKBENCH_URL;
}
