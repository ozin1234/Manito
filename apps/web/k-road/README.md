# K-ROAD 디자인 사이트 소스

`apps/web/public/k-road.html`은 이 폴더에서 만들어지는 생성 파일입니다. 직접 고치지 말고 아래 원본을 고친 뒤 다시 빌드합니다.

| 파일 | 내용 |
| --- | --- |
| `design.html` | 사용자 디자인 원본. 문구·레이아웃의 기준 |
| `app.js` | 화면 로직 전체 (실제 `/api/v1` 연결). 리뷰는 주로 이 파일 |
| `build.mjs` | 디자인 + `app.js` + `../data`의 공개 민원 JSON을 합쳐 `public/k-road.html` 생성 |

## 빌드

```
cd apps/web
pnpm install          # 처음 한 번
pnpm run build:k-road # = node k-road/build.mjs
```

- `build.mjs`는 디자인의 목업 부분을 정확한 횟수 검사(`sub`)로 바꿉니다. 디자인 문구가 바뀌어 일치하지 않으면 어느 문자열인지 알려 주며 멈춥니다.
- Tailwind CSS(apps/web의 v4)로 실제 쓰는 클래스만 컴파일해 페이지에 넣고, Leaflet(`node_modules/leaflet`)도 페이지에 넣습니다. 그래서 `cdn.tailwindcss.com`, `unpkg.com` 요청이 없습니다.
- 디자인의 Tailwind 설정(`tailwind.config` 블록)은 빌드 때 읽어 v4 테마로 바꿉니다. v3와 v4의 기본값 차이(테두리 색, `shadow-sm`)는 `build.mjs`에서 v3 값으로 고정합니다.
- 웹폰트(Pretendard, Inter)는 아직 외부에서 불러옵니다.
- 공개 민원 JSON(`../data`)이 바뀌면 다시 빌드합니다.

## 확인

빌드한 페이지는 배포 주소의 `/k-road.html`에서 열어야 접수·조회가 동작합니다(같은 출처 `/api/v1`). 브라우저 개발자 도구 Network에서 `tailwindcss.com`, `unpkg.com` 요청이 없어야 합니다.
