# 외부 개발자의 8ailors 로그인

[외부 앱 구현 프로필](../../contracts/apis/core-api/oidc-external-developers.yaml)은
기존 자사 OIDC 계약에 더해 적용한다. 이 파일은 현재 Core·Edge·계정 웹의 연결
계약이며, 기존 typed contract family/SDK 생성 산출물이나 운영 활성화 증거가 아니다.
자사 클라이언트의 기존 중앙 로그아웃 동작을 이 프로필로 바꾸지 않는다.

## 등록과 소유권

개발자는 계정 웹에서 앱 이름, 홈페이지·개인정보 처리방침 주소, 정확한 HTTPS
callback 목록, 공개 JWKS와 scope를 등록한다. Core가 현재 세션에서 소유자를
결정하고 환경과 client ID를 발급한다. 브라우저가 보낸 소유자·승인 상태·증거는
권한으로 인정하지 않는다. 외부 앱은 비활성 상태로 생성하며 운영자 승인 후에만
로그인을 제공한다. 키·callback·scope 등 보안 설정 변경은 재승인 전까지 비활성이다.
변경에는 현재 revision을 사용한다. 다른 소유자의 앱을 읽거나 변경할 수 없다.

등록은 서버 웹 앱과 `private_key_jwt`·RS256을 지원한다. 개인키는 개발자의
서버에 보관하며 등록 폼에는 공개키만 입력한다. SPA·네이티브 앱이나 일반 API
권한·레몬 결제 권한을 이 로그인 등록으로 부여하지 않는다.

## 사용자 동의

Authorization Code와 PKCE S256, state·nonce, 정확한 callback 일치를 유지한다.
외부 앱에 필요한 동의가 없으면 Core authorize는 `consent_required`를 반환한다.
계정 BFF는 기존 인증 요청을 탭별 암호화 HttpOnly flow cookie에 보관하고 동의
화면으로 이동한다. 화면의 앱 이름·주소·scope는 Core의 검증된 review에서 얻는다.
동의 승인은 세션에 결합한 CSRF 검증을 통과한 POST로만 실행한다. 거절은 검증된
callback에 `access_denied`를 반환한다. 승인 후 원래 요청을 재개한다.

Core는 승인 scope, 앱 revision, 현재 계정·세션과 동의를 코드 교환·갱신·상태
조회·UserInfo에서 재검사한다. 연결을 해제한 뒤 재동의하더라도 이전 코드나
access/refresh token이 다시 유효해지면 안 된다. 앱 사이에 같은 내부 계정 ID를
공개하지 않으며 앱별로 안정적인 opaque `sub`를 발급한다.

## 정보 제공과 연결 해제

공개 `/oauth2/userinfo`는 해당 앱의 bearer access token으로만 조회한다.
중앙 세션 cookie는 외부 앱에 전달하지 않는다. Core가 발급한 내부 이메일 연락처
참조는 계정 BFF가 Comm에서 해석하고 공개 응답에서는 제거한다. 이메일은 요청과
동의가 있고 현재 검증된 경우에만 제공한다.

외부 앱의 pairwise sub는 Comm의 내부 연락처 소유자 ID와 다르다. 이메일이 승인된
Core의 비공개 응답은 `email_subject_ref`로 실제 소유자를 전달하며 BFF는 이 값을
조회에만 쓰고 `email_contact_ref`와 함께 공개 응답에서 제거한다. 이메일 scope를
승인한 앱의 정확한 client ID는 Comm의 기존 `OIDC_EMAIL_CLIENT_IDS` 허용 목록에도
추가해야 한다. 이 목록을 와일드카드로 바꾸거나 개발자 입력을 그대로 신뢰하지 않는다.

외부 앱의 토큰 폐기, 연결 해제와 refresh token 재사용 대응은 해당 앱의 grant만
폐기한다. 중앙 SSO 세션과 다른 앱은 유지한다. 반대로 중앙 계정·세션 폐기나
앱 비활성화는 종속 grant를 사용할 수 없게 해야 한다.

## 전달 경계와 공개 위치

계정 웹은 기존 `ZDP_OIDC_GATEWAY` 서비스 바인딩으로 Core에 접근한다. Edge는
manage의 실제 세션 cookie에서 session_binding을 계산해 정확한 본문·경로와
함께 서명한다. UserInfo는 cookie 없이 opaque token만 전달한다. 최종 권한과
정본 DB 접근은 Core가 소유한다. 요청은 16KiB, 앱 관리 응답은 128KiB, 그 밖의
응답은 16KiB와 5초 기한을 유지한다. 자동 재시도와 응답 캐시는 사용하지 않는다.

안내·문서는 공개 사이트 `/[locale]/developers/`, 앱 관리는 계정 사이트
`/[locale]/settings/developer-apps`, 연결 관리는 `/[locale]/settings/connections`다.
공개 ingress·앱 승인·DB 변경·운영 배포는 이 계약 파일의 존재만으로 활성화되지 않는다.
