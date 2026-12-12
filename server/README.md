# 급여 계산기 API 서버

웹 화면은 GitHub Pages에서 제공하고 Cafe24에서는 PocketBase API를 실행합니다.

1. 서버의 CPU 아키텍처에 맞는 [PocketBase v0.40.6 Linux 바이너리](https://github.com/pocketbase/pocketbase/releases/tag/v0.40.6)를 받아 `/root/salary-server/pocketbase`에 둡니다. 이 저장소의 `server/pb_hooks`와 `server/pb_migrations`를 같은 디렉터리에 복사합니다.
2. `/root/salary-server`에서 관리자를 만들고 PM2를 시작합니다.

   ```sh
   cd /root/salary-server
   chmod +x pocketbase
   ./pocketbase superuser create '관리자-이메일' '관리자-비밀번호'
   pm2 start ./pocketbase --name salary-server --interpreter none -- serve --http 127.0.0.1:8090 --origins=https://kimminjae-32.github.io --automigrate=false
   pm2 save
   ```

3. [nginx 설정 예시](nginx-salary.conf.example)의 도메인을 실제 DuckDNS 이름으로 바꿔 별도의 nginx 사이트로 등록합니다. `nginx -t` 후 nginx를 다시 로드하고 `certbot --nginx -d 실제도메인`으로 HTTPS를 설정합니다.
4. `https://실제도메인/_/`에 관리자로 로그인해 `users` 컬렉션에서 급여 사용자의 아이디(예를 들어 `admin`), 이메일, 비밀번호를 설정합니다. 아이디 또는 이메일로 로그인할 수 있습니다. 공개 가입은 잠겨 있습니다.
5. `js/server-config.js`의 `serverUrl`에 API의 HTTPS 주소를 넣고 GitHub Pages에 반영합니다.

PocketBase는 서버 시간 기준 매일 오전 4시에 백업하며 최근 7개를 보관합니다. 관리자 화면의 백업 메뉴에서 내려받을 수 있습니다.

## PocketBase API 참고

v0.40.6에서 마이그레이션 콜백과 컬렉션 및 레코드 저장, 업데이트 요청 훅, 요청 본문, API 오류 및 쓰기 트랜잭션을 확인했습니다. [마이그레이션](https://pocketbase.io/docs/js-migrations/) · [이벤트 훅](https://pocketbase.io/docs/js-event-hooks/) · [요청과 오류](https://pocketbase.io/docs/js-routing/) · [레코드와 트랜잭션](https://pocketbase.io/docs/js-records/) · [로그인 식별자와 인덱스](https://pocketbase.io/docs/api-collections/)


## 수동 배포

서버 설치 후 이 저장소에서 Git Bash를 열고 `bash server/deploy.sh HOST`를 실행합니다. `HOST`는 서버 IP 또는 도메인입니다. SSH로 `root`에 로그인할 수 있어야 합니다. 스크립트는 훅과 마이그레이션을 임시 디렉터리에 받은 뒤 교체하고, `salary-server`를 재시작해 API 상태를 확인합니다. 새 마이그레이션은 재시작할 때 자동으로 적용됩니다. `2_ledger.js`는 가계부 컬렉션 `ledger_entries`, `ledger_categories`와 기본 분류 13개를 만듭니다.
