# K-ROAD Spring 접수 모듈

개인과제 제출용 실행본입니다. 이 모듈에서 사진 제보, 관리자 접수·배정·처리, 시민 접수증 조회까지 Spring Boot와 H2로 실행됩니다. 같은 저장소의 기존 K-ROAD 웹과 Node AI 서비스도 포함됩니다. Spring 화면은 수동 분야 선택 방식이며, 운영 Gemini·RAG와 운영 D1 데이터는 연결하지 않습니다.

## 실행

Java 17 이상, Maven 3.9 이상을 사용합니다. 저장소 루트부터 시작합니다.

```powershell
cd services/spring-intake
$env:KROAD_SPRING_ADMIN_KEY = [guid]::NewGuid().ToString()
$env:KROAD_SPRING_ADMIN_KEY
mvn clean verify
java -jar target/kroad-spring-1.0.0.jar
```

브라우저에서 http://127.0.0.1:8080 으로 접속합니다. 표시한 관리자 키를 관리자 접수함에 입력합니다. 기본 바인딩은 로컬 전용입니다. H2 파일은 이 디렉터리의 target 아래에 저장됩니다. 새 시연 데이터를 유지할 때에는 clean 없이 다시 시작하세요.

## 시연

1. 예시 JPEG/PNG와 제목·분야를 입력하고 동의하여 접수합니다. 좌표를 비우면 위치 확인 필요로 저장됩니다.
2. 관리자 접수함에서 접수된 사진을 확인합니다. 담당 부서를 지정하고 처리 중으로 변경합니다. 시민 안내를 적고 처리 완료를 누릅니다.
3. 내 민원에서 접수증으로 조회하여 네 단계 처리 이력과 안내를 확인합니다.

## 데이터베이스와 로직

| 테이블 | PK | FK와 역할 |
|---|---|---|
| department | id | 담당 부서 이름 고유 |
| report | id | department_id → department.id, 배정 전 NULL, receipt 고유 |
| report_location | report_id | report.id, 좌표가 있으면 1행 |
| report_photo | report_id | report.id, 메타데이터 제거한 사진 1행 |
| case_event | id | report_id → report.id, 제보별 revision 고유 |

Controller → Service → Repository를 생성자 주입으로 연결합니다. 접수와 이력 저장, 상태 변경과 이력 저장은 각각 한 트랜잭션입니다. 상태 순서를 건너뛰거나 오래된 revision을 보내면 409, 입력 오류는 400, 인증 실패는 401, 존재하지 않는 접수증은 404입니다. 관리자 키와 접수증으로 조회 범위를 제한합니다.

운영 사이트와 시청 시스템에는 별도 배포나 연결이 없습니다. Spring 모듈에는 실민원, API 키, 팀원 정보, 운영 관리자 정보가 포함되지 않습니다.

## 기존 K-ROAD와 연결

기존 Worker의 Gemini 설정과 D1/R2는 운영 저장소로 유지합니다. 호스팅 연결은 접수 직전과 관리자 이력을 기록하기 직전에 Spring에 분야·위험도·위치 제공 여부 또는 상태 전이만 확인합니다. 사진·정확한 위치·접수증·민원 내용은 Spring 쪽으로 보내지 않습니다. H2는 독립 실행 화면용입니다.

- Spring 서비스에 `KROAD_HOSTED_ACCESS_KEY`를 설정합니다.
- Worker에 `KROAD_SPRING_WORKFLOW_ORIGIN`과 동일한 비밀값의 `KROAD_SPRING_WORKFLOW_KEY`를 설정합니다.
- `KROAD_SPRING_WORKFLOW_MODE=test`는 운영 테스트 키로 등록된 제보만 Spring 검증을 거칩니다. `off`가 기본값이며, `required`는 모든 해당 접수·처리에서 4초 내 Spring 검증을 요구합니다.
- 시험 전용 제보를 등록하려면 Worker의 `KROAD_TEST_KEY`가 따로 필요합니다. `required`는 장애·기동 지연이 발생하면 접수와 상태 변경을 503으로 돌려보내므로, 충분히 빠르고 안정적인 인스턴스에서 검증 후 전환합니다.
