# 급여 계산기 클라우드 동기화 설계

기존 설계: `2026-12-12-salary-calculator-design.md`. 이 문서는 그중 "데이터는 각 브라우저에만 저장" 부분을 바꾼다.

## 목적

컴퓨터에서 입력한 직원, 근무시간, 확정 기록이 휴대폰에서도 그대로 보이게 한다. 사이트 주소는 공개되어 있으므로 허용된 구글 계정으로 로그인한 사람만 데이터를 읽고 쓸 수 있어야 한다.

## 결정 사항

- 사용자 선택: Firebase(Firestore) + 구글 로그인.
- 계산 방식, 화면 구성, 확정·백업 기능은 그대로 둔다.

## 하지 않는 것

- 계정별로 다른 데이터를 따로 두는 기능(모두 같은 데이터 하나를 본다)
- 권한 등급(읽기 전용 등)
- 빌드 도구 도입

## 실패로 보는 경우

- 로그인하지 않았거나 허용되지 않은 계정이 데이터를 읽을 수 있는 것
- 처음 로그인할 때 이미 컴퓨터에 있던 데이터가 사라지는 것
- 한 기기에서 저장한 내용이 다른 기기의 오래된 화면 때문에 통째로 덮어써지는 것(근무시간 한 칸 수정이 다른 기기의 직원 추가를 지우는 경우 포함)

## 설계

- **SDK:** Firebase JS SDK 13.5.0을 gstatic CDN의 ES module로 불러온다(`https://www.gstatic.com/firebasejs/13.5.0/firebase-app.js` 등). 설정값은 `js/firebase-config.js`에 둔다. 웹 설정값은 비밀이 아니므로 공개 저장소에 올려도 된다. 보안은 Firestore 규칙이 담당한다.
- **로그인:** 구글 로그인(`signInWithPopup`, 휴대폰에서 팝업이 막히면 `signInWithRedirect`). 로그인 전에는 로그인 화면만 보인다. 허용되지 않은 계정이면 "허용되지 않은 계정입니다" 안내와 로그아웃 버튼을 보인다. 사이드바(휴대폰은 상단)에 로그인한 계정과 로그아웃 버튼을 둔다.
- **허용 계정:** Firestore 보안 규칙에 이메일 목록으로 적는다. 처음에는 사장님 계정 하나. 나중에 사람을 더하려면 규칙의 목록에 이메일을 추가한다(구현자 판단: 질문에 답이 없어서 목록 방식으로 정해 두 경우 모두 대응).
- **데이터 위치:** 문서 하나 `payroll/main`에 `{ state: <기존 State 객체>, updatedAt: serverTimestamp(), updatedBy: email }`. 데이터가 작아서(직원 수십 명, 수년치 기록이 수백 KB 이하) 1MB 문서 한도 안에 든다.
- **실시간 반영:** `onSnapshot`으로 문서를 구독하고, 바뀌면 화면을 다시 그린다. 근무시간 입력 중인 칸이 있으면 그 칸의 포커스와 값을 잃지 않게 한다.
- **덮어쓰기 방지:** 저장은 트랜잭션(`runTransaction`)으로 최신 문서를 읽은 뒤 그 위에 이번 변경만 다시 적용해서 쓴다. 즉 `commit`은 "새 state"가 아니라 "state를 바꾸는 함수"(`state => setHours(state, ...)`)를 받는다. 근무시간 입력은 0.5초 debounce한다.
- **오프라인:** Firestore의 `persistentLocalCache`를 켠다. 인터넷이 끊겨도 마지막 데이터를 보고 입력할 수 있고, 다시 연결되면 올라간다. 연결 상태를 작게 표시한다("저장됨" / "저장 중" / "오프라인").
- **처음 옮기기:** 로그인 직후 클라우드 문서가 없고 이 브라우저의 localStorage(`salary-app-v1`)에 데이터가 있으면 "이 컴퓨터의 데이터를 클라우드로 옮길까요?"를 묻고 올린다. 둘 다 있으면 클라우드를 쓰고, 로컬 데이터는 지우지 않고 남겨 둔다(백업 화면에서 "이 기기에 남은 예전 데이터 내보내기" 제공).
- **백업:** 내보내기/불러오기는 그대로 둔다. 불러오기는 클라우드 문서를 덮어쓴다(확인 창 유지).
- **보안 규칙(사용자가 Firebase 콘솔에 붙여 넣음):**

```
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /payroll/main {
      allow read, write: if request.auth != null
        && request.auth.token.email_verified == true
        && request.auth.token.email in ['허용할구글계정@gmail.com'];
    }
  }
}
```

## 사용자가 할 일 (Firebase 콘솔)

프로젝트 생성, Firestore 생성, Authentication에서 Google 사용 설정, 승인된 도메인에 `kimminjae-32.github.io` 추가, 웹 앱 등록 후 설정값 전달, 보안 규칙 붙여 넣기.

## 구현자에게 맡기는 부분

- 로그인 화면의 세부 디자인과 문구
- 연결 상태 표시 위치
- 순수 로직(`js/payroll.js`)은 그대로 두고, 저장 계층(`js/storage.js` 대체 또는 `js/cloud.js` 추가)만 바꾸는 구조를 유지한다.
