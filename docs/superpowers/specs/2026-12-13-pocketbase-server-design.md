# 급여 계산기 카페24 서버(PocketBase) 이전 설계

이전 설계: `2026-12-12-cloud-sync-design.md`(Firebase). 사용자가 Firebase 대신 이미 쓰는 카페24 가상서버에 데이터를 두기로 했다. 계산·화면·확정·백업 기능과 "덮어쓰기 금지" 원칙은 그대로다.

## 결정 사항 (사용자)

- 카페24 SSD 가상서버(Ubuntu 22.04, `203.245.30.18`)에 PocketBase를 설치해 데이터와 로그인을 맡긴다.
- 주소는 새 DuckDNS 하위 도메인(사용자가 만든다, 예: `<이름>.duckdns.org`)을 쓴다.

## 사용자 결정 변경 (2026-12-13)

- 사이트 화면은 지금처럼 GitHub Pages(`https://kimminjae-32.github.io/salary/`)에 둔다. 카페24 서버의 PocketBase는 DB와 API만 맡는다.
- 따라서 `pb_public`을 쓰지 않고, PocketBase는 `--origins=https://kimminjae-32.github.io`로 그 출처의 요청만 받는다. API 주소는 `js/server-config.js`에 적는다.
- 서버 배포는 GitHub Actions 대신 코디네이터가 `server/deploy.sh`로 직접 한다(훅·마이그레이션은 거의 바뀌지 않는다).

## 코디네이터가 정한 것

- (변경됨, 위 항목 참고) ~~사이트 화면도 PocketBase가 같은 주소에서 내보낸다.~~
- 로그인은 PocketBase 이메일/비밀번호. 계정은 관리자가 만들고 공개 가입은 막는다.
- 코드는 계속 GitHub 저장소에서 관리하고, `main`에 push하면 GitHub Actions가 서버에 반영한다(codexia-server와 같은 방식).
- PocketBase 서버 v0.40.6, JS SDK 0.29.0(jsDelivr ESM, 버전 고정).

## 하지 않는 것

- 구글 로그인, 권한 등급, 계정별 데이터 분리
- 서버의 다른 서비스(codexia-server, nadja-bot, MariaDB, 기존 nginx 사이트) 변경

## 실패로 보는 경우

- 로그인하지 않은 사람이 데이터를 읽거나 쓰는 것, 누구나 계정을 만들 수 있는 것
- 한 기기의 저장이 다른 기기의 변경을 덮어쓰는 것(오프라인 후 재연결 포함)
- 서버의 다른 서비스가 멈추거나 설정이 바뀌는 것
- 서버 디스크 고장이나 실수로 데이터가 사라졌을 때 되돌릴 백업이 없는 것

## 설계

- **데이터:** 컬렉션 `payroll`에 레코드 하나. 필드 `state`(json), `version`(number), `updated_by`(text). 레코드 id는 고정값 `main0000000000a`(PocketBase id 15자 규칙).
- **덮어쓰기 방지(비교 후 교체):** 클라이언트는 최신 레코드를 읽고 updater를 적용한 뒤 `{ state, version: 읽은 version + 1 }`로 업데이트한다. 서버 훅(`pb_hooks`)이 저장 직전에 "보낸 version == 현재 version + 1"인지 확인하고 아니면 409로 거절한다. 클라이언트는 409를 받으면 다시 읽고 updater를 다시 적용해 재시도한다(최대 5회). 백업 불러오기만 예외로 현재 version + 1로 강제 교체한다.
- **실시간:** `pb.collection('payroll').subscribe('main0000000000a', ...)`(SSE)로 다른 기기의 변경을 받는다.
- **오프라인:** 지금 있는 메모리 대기열(`createWriteQueue`)을 그대로 쓴다. 다시 연결되면 비교 후 교체 방식으로 순서대로 반영한다. 마지막으로 받은 state를 로그인 사용자별 localStorage 키에 캐시해서, 시작할 때나 오프라인일 때 먼저 보여 준다. 로그아웃하면 그 캐시를 지운다.
- **권한(API rules):** `payroll` list/view/update 규칙 `@request.auth.id != ""`, create/delete는 관리자만(null). `users` 컬렉션 create 규칙 null(공개 가입 차단).
- **처음 옮기기:** 레코드가 비어 있고(`version` 0) 이 브라우저 localStorage `salary-app-v1`에 데이터가 있으면 옮길지 묻는다. 로컬 데이터는 지우지 않는다.
- **서버 배치:** `/root/salary-server/`에 `pocketbase` 바이너리, `pb_data/`, `pb_public/`(사이트 파일), `pb_hooks/`, `pb_migrations/`. PM2 프로세스 `salary-server`로 `serve --http 127.0.0.1:8090` 실행. nginx에 새 도메인 server 블록(리버스 프록시, SSE용 `proxy_buffering off`), certbot으로 HTTPS.
- **백업:** PocketBase 자동 백업(매일 새벽, 7개 보관)을 켠다. 관리자 화면(`/_/`)에서 내려받을 수 있다. 앱의 JSON 백업 내보내기/불러오기도 유지한다.
- **배포:** GitHub Actions가 SSH로 사이트 파일·훅·마이그레이션을 서버에 복사하고 `pm2 restart salary-server`. `pb_data`는 건드리지 않는다.
