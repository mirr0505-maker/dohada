// 🚀 R2 Presigned PUT URL 발급 — Supabase Edge Function
//
// 클라이언트 흐름:
//   1) 로그인한 사용자가 POST /functions/v1/r2-presign  { ext }  (jpg·jpeg·png·webp·heic 만)
//   2) Edge Function 이 SigV4 로 PUT presigned URL 생성 (TTL 5분)
//   3) 클라이언트는 그 URL 에 fetch(PUT, body=file) 로 업로드 — 응답의 contentType 을 Content-Type 헤더로 그대로 보내야 서명이 맞는다
//   4) 업로드 후 public URL 을 proofs.photo_url 에 저장
//
// 환경변수 (supabase secrets set 으로 설정):
//   R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY,
//   R2_BUCKET=do-hada-proofs, R2_PUBLIC_BASE_URL (custom domain or r2.dev)
//
// 배포:  supabase functions deploy r2-presign --no-verify-jwt   ← JWT 검증은 우리가 직접
//
// Deno runtime (Supabase Edge Functions 표준)
// @ts-nocheck — Deno globals (Deno, crypto.subtle) 사용. Node TS 검증에서 제외.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { consumeRateLimit, RATE_LIMITED_MESSAGE } from '../_shared/rateLimit.ts';

const ACCOUNT_ID = Deno.env.get('R2_ACCOUNT_ID')!;
const ACCESS_KEY = Deno.env.get('R2_ACCESS_KEY_ID')!;
const SECRET_KEY = Deno.env.get('R2_SECRET_ACCESS_KEY')!;
const BUCKET     = Deno.env.get('R2_BUCKET') ?? 'do-hada-proofs';
const PUBLIC_BASE = Deno.env.get('R2_PUBLIC_BASE_URL') ?? '';
const REGION = 'auto';
const SERVICE = 's3';
const EXPIRES = 300; // 5분

// 🚀 0103 / 규모 대비 7단계: 장당 크기 상한 + 사용자별 발급 속도 제한.
//   앱은 1600px JPEG 로 줄여 올려 보통 1MB 미만 — 줄이는 기능이 없는 옛 빌드의 원본 사진까지 감안해 15MB.
//   크기를 보내면 그 값을 서명(content-length)에 넣어, 신고한 크기와 다른 파일은 저장소가 받지 않는다.
//   ⚠️ 전환기: 크기를 안 보내는 옛 앱 버전은 지금처럼 크기 서명 없이 허용 — 전원 업데이트 후 '크기 필수'로 바꿀 것(SCALE_PLAN).
const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;
const RATE_PER_MINUTE = 30;
const RATE_PER_DAY = 300;

// 업로드 허용 형식 = 사진만. 확장자는 이 목록에서만 고르고, Content-Type 은 서버가 확장자로 정한다
// (클라가 보낸 contentType 은 쓰지 않음). 서명에 Content-Type 을 넣어 업로드도 이 형식으로만 받는다.
const IMAGE_CONTENT_TYPES: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  heic: 'image/heic',
};

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('Method Not Allowed', { status: 405 });

  // JWT 검증 — 로그인된 사용자만 발급
  const authHeader = req.headers.get('Authorization');
  if (!authHeader?.startsWith('Bearer ')) {
    return jsonRes({ error: 'Missing bearer token' }, 401);
  }
  const supabase = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_ANON_KEY')!,
    { global: { headers: { Authorization: authHeader } } },
  );
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return jsonRes({ error: 'Unauthorized' }, 401);

  if (!(await consumeRateLimit(user.id, 'r2-presign', RATE_PER_MINUTE, RATE_PER_DAY))) {
    return jsonRes({ error: 'rate_limited', message: RATE_LIMITED_MESSAGE }, 429);
  }

  // body 파싱
  let body: { ext?: string; size?: number } = {};
  try { body = await req.json(); } catch { /* empty */ }
  const ext = String(body.ext ?? 'jpg').toLowerCase();
  const contentType = IMAGE_CONTENT_TYPES[ext];
  if (!contentType) return jsonRes({ error: 'unsupported_type' }, 400);

  // 크기: 보냈으면 양의 정수 + 상한 이하만. 안 보냈으면(옛 앱) null → 크기 서명 없이 기존 동작
  let size: number | null = null;
  if (body.size !== undefined && body.size !== null) {
    size = Number(body.size);
    if (!Number.isInteger(size) || size <= 0) return jsonRes({ error: 'invalid_size' }, 400);
    if (size > MAX_UPLOAD_BYTES) return jsonRes({ error: 'too_large', maxBytes: MAX_UPLOAD_BYTES }, 413);
  }

  // 키: proofs/<user_id>/<yyyymmdd>/<random>.ext  — 사용자별 폴더로 충돌 방지
  const today = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const rand = crypto.randomUUID().replace(/-/g, '').slice(0, 16);
  const key = `proofs/${user.id}/${today}/${rand}.${ext}`;

  // R2 endpoint: https://<ACCOUNT_ID>.r2.cloudflarestorage.com/<BUCKET>/<KEY>
  const host = `${ACCOUNT_ID}.r2.cloudflarestorage.com`;
  const url = `https://${host}/${BUCKET}/${encodeURIComponent(key).replace(/%2F/g, '/')}`;

  // SigV4 query-string signing (presigned URL)
  const signed = await presignPut({
    host, key: `/${BUCKET}/${key}`, contentType, contentLength: size,
    accessKey: ACCESS_KEY, secretKey: SECRET_KEY, region: REGION, service: SERVICE,
    expires: EXPIRES,
  });

  const publicUrl = PUBLIC_BASE
    ? `${PUBLIC_BASE.replace(/\/$/, '')}/${key}`
    : url.split('?')[0];

  return jsonRes({
    uploadUrl: `${url}?${signed}`,
    publicUrl,
    key,
    contentType,
    expiresIn: EXPIRES,
  });
});

// ─── SigV4 presign (PUT) ─────────────────────────────────────
async function presignPut(p: {
  host: string; key: string; contentType: string; contentLength: number | null;
  accessKey: string; secretKey: string; region: string; service: string; expires: number;
}) {
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');  // 20260526T030000Z
  const dateStamp = amzDate.slice(0, 8);
  const credentialScope = `${dateStamp}/${p.region}/${p.service}/aws4_request`;
  const credential = `${p.accessKey}/${credentialScope}`;

  // 서명할 헤더 — 크기를 받았으면 content-length 도 묶는다 (이름 알파벳순이어야 SigV4 가 맞는다)
  const signedHeaders = p.contentLength !== null ? 'content-length;content-type;host' : 'content-type;host';
  const canonicalHeaders = (p.contentLength !== null ? `content-length:${p.contentLength}\n` : '')
    + `content-type:${p.contentType}\nhost:${p.host}\n`;

  const params = new URLSearchParams({
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': credential,
    'X-Amz-Date': amzDate,
    'X-Amz-Expires': String(p.expires),
    'X-Amz-SignedHeaders': signedHeaders,
  });
  params.sort();

  const canonical = [
    'PUT',
    p.key,
    params.toString(),
    canonicalHeaders,
    signedHeaders,
    'UNSIGNED-PAYLOAD',
  ].join('\n');

  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    await sha256Hex(canonical),
  ].join('\n');

  const kDate    = await hmacRaw(`AWS4${p.secretKey}`, dateStamp);
  const kRegion  = await hmacRaw(kDate, p.region);
  const kService = await hmacRaw(kRegion, p.service);
  const kSigning = await hmacRaw(kService, 'aws4_request');
  const sig      = await hmacHex(kSigning, stringToSign);

  params.append('X-Amz-Signature', sig);
  return params.toString();
}

async function sha256Hex(s: string) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}

async function hmacRaw(key: string | Uint8Array, data: string): Promise<Uint8Array> {
  const k = typeof key === 'string' ? new TextEncoder().encode(key) : key;
  const cryptoKey = await crypto.subtle.importKey(
    'raw', k, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', cryptoKey, new TextEncoder().encode(data));
  return new Uint8Array(sig);
}

async function hmacHex(key: Uint8Array, data: string): Promise<string> {
  const raw = await hmacRaw(key, data);
  return [...raw].map(b => b.toString(16).padStart(2, '0')).join('');
}

function jsonRes(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}
