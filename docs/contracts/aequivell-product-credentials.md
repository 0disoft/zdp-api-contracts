# Aequivell 제품 자격 증명 계약

## 상태

`contract-only`, 기본 비활성이다. 허용 환경은 `local`과 `staging`뿐이며 production base URL,
live login, 결제 차감을 선언하지 않는다. Core schema는
`contracts/apis/core-api/product-credentials.yaml`(issue), `-revoke.yaml`, `-verify.yaml`,
Money mutation은 `contracts/apis/money-api/aequivell-credits.yaml`, read는
`contracts/apis/money-api/aequivell-credits-read.yaml`이 소유한다.

## Core 발급과 폐기

`POST /v1/auth/product-credentials`는 승인되고 만료되지 않은 Core product-link challenge만 교환한다.
요청 body는 다음 세 필드로 닫혀 있다.

```json
{
  "challenge_ref": "approved challenge",
  "client_correlation_ref": "original correlation",
  "proof_verifier": "one-use verifier"
}
```

Core는 `product_ref=aequivell`, 동일한 `client_correlation_ref`, S256 proof를 대조한다. 성공하면
원래 link의 subject, tenant, personal account를 현재 활성 계정과 consent로 다시 확인하고
`device_ref`를 최초 `client_instance_ref`로 묶는다. `device_ref`는 발급된 설치 identity의 binding이며
cryptographic DPoP 증명이 아니다.

issue와 revoke는 기존 ProductLink Trusted Edge proof를 요구한다. 요청은 `x-request-id`,
`x-trace-id`, `Idempotency-Key`와 proof v1의 version, key ID, timestamp, signature,
`x-zdp-client-ip-hash`, `x-zdp-device-fingerprint-hash`를 함께 보낸다. proof는 method, canonical path,
request ID, idempotency key, canonical body digest, timestamp와 key ID를 묶는다. Edge secret은 desktop에
전달하지 않는다.

응답은 `credential_ref`, `access_token`, `product_ref: aequivell`,
`audience: aequivell-money`, `device_ref`, `scopes`, `expires_at`이다. `access_token`은 무작위 opaque
bearer이며 DB에는 SHA-256 hash만 저장한다. 유효기간은 최대 900초이고 refresh는 이번 slice에 없다.
만료되면 브라우저 re-link가 필요하다. challenge당 credential은 하나이며, 발급 응답이 유실되거나
replay된 경우 plaintext token을 다시 만들지 않는다. 새 로그인으로 새 challenge를 시작해야 한다.

`POST /v1/auth/product-credentials/revoke`는 Bearer opaque product token과 빈 JSON body `{}`를
받는다. 성공 응답은 `200 {}`이며 현재 product credential만 폐기한다. Core session revoke로 확장하지 않는다.

금지 항목은 Cookie, Origin, account session, raw authorization header payload, raw error, token log다.
모든 응답은 `Cache-Control: no-store`다.

## Scope allowlist

challenge의 `requested_scope_refs`와 서버 allowlist의 교집합만 발급한다.

- `aequivell:entitlements:read`
- `aequivell:credits:read`
- `aequivell:credits:reserve`
- `aequivell:credits:capture`
- `aequivell:credits:release`

기본 grant, client, feature price는 비어 있으며 fail-closed다. DB grant나 client를 자동 seed하지 않는다.

## Core service verify

`POST /v1/internal/product-credentials/verify`는 Core service identity capability
`product-credentials:verify`, audience `core-api`를 요구한다. 오직 Money service만 호출할 수 있는
private route다. 요청 body는 `access_token`, `audience: aequivell-money`, `required_scope`다.
요청 header는 service Bearer `Authorization`, `x-request-id`, `x-trace-id`, `x-zdp-audit-request-id`이며
`Idempotency-Key`는 요구하지 않는다. 이 POST는 durable state를 만들지 않는 read-only verification이다.

Core는 매번 token hash, 만료, 폐기, 현재 계정과 consent를 확인한 뒤
`credential_ref`, product, audience, `subject_ref`, `tenant_ref`, `personal_account_ref`, `device_ref`,
`scopes`, `expires_at`을 반환한다. receipt를 bearer로 바꾸는 shortcut은 허용하지 않는다.

Core introspection의 `tenant_ref`는 identity/consent audit tenant다. Money의 personal wallet tenant는
verified `personal_account_ref`에서 기존 customer-wallet convention으로 파생한다. 두 tenant는 같아야
하지 않으며 caller가 tenant를 지정하거나 Core audit tenant로 wallet을 선택할 수 없다.

## Money credit API

모든 `POST /v1/products/aequivell/*` route는 Bearer product token만 인증 근거로 사용한다. Cookie,
Origin, account session, client owner·amount·tenant claim은 받지 않는다. Money는 idempotent replay를
포함한 모든 요청에서 Core private verifier를 다시 호출한다. entitlements, balance, status read도
`x-request-id`와 `x-trace-id`를 필수로 보낸다. read에는 `Idempotency-Key`를 요구하지 않는다.
quote, reserve, capture, release mutation은
`Idempotency-Key`, `X-Request-ID`, `X-Trace-ID`를 모두 요구한다. Money wrapper는 응답에 request/trace를
echo하고 모든 응답에 `Cache-Control: no-store`를 넣는다.

| operation | body | 성공 응답 |
| --- | --- | --- |
| `POST /entitlements` | `{}` | `product_ref`, `credential_ref`, `subject_ref`, `device_ref`, `checked_at`, `expires_at`, `features` |
| `POST /credits/balance` | `{}` | `available_credit_unit` string, `as_of` |
| `POST /credits/quote` | `feature_ref`, `operation_ref` | `quote_ref`, `operation_ref`, `feature_ref`, `amount_credit_unit` string, `policy_version`, `expires_at` |
| `POST /credits/reserve` | `quote_ref`, `operation_ref` | Hold |
| `POST /credits/capture` | `hold_ref`, `operation_ref` | Hold |
| `POST /credits/release` | `hold_ref`, `operation_ref` | Hold |
| `POST /credits/status` | `operation_ref` | Hold 또는 `404 not_found` |

Hold는 `hold_ref`, `quote_ref`, `operation_ref`, `feature_ref`,
`state: active|captured|released|expired`, `amount_credit_unit` string, `expires_at`, optional
`receipt_ref`로 닫힌다. 금액은 client가 정하지 않는다. 서버가 등록한 feature price와 활성 grant를
사용하며, grant가 없거나 price가 비어 있으면 quote를 만들지 않는다.

한 action은 한 unit을 full reservation으로 잡는다. reserve는 final spend 없이 원자적으로 자금을
막고, capture와 release는 잡힌 전액을 transactionally 처리한다. 같은 subject·product·operation·action에
동일 payload digest인 idempotency key만 replay한다. 동일 operation이 두 번째 hold를 만들 수 없다.
만료 hold는 영구 lock으로 남지 않아야 하며 canonical Money lot·ledger를 연결하되 중복 balance ledger를
만들지 않는다. DB migration은 additive, unseeded다.

응답 유실은 `/credits/status`로 reconcile한다. 오류 body는 `{"code": string}`이고 `400`은 strict
body 검증, `401`은 credential 인증, `403`은 entitlement/scope, `404`는 없는 operation, `409`는
conflicting replay/state, `503`은 unavailable이다. raw token, customer payload, provider error, stack
trace는 응답이나 로그에 넣지 않는다.

## 검증과 승격 경계

`bun run check`, 특히 `contracts:check`, Bun test와 `openapi:check`가 YAML·catalog·typed schema의
일관성을 확인한다. 실제 DB migration, ledger transaction, login, debit, deploy는 이 저장소의 검증 범위가
아니며 실행되지 않았다.
