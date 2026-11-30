# K-ROAD 세 범주 사진 ML

생활불편·도로·안전재난의 사진 단서를 별도 학습 모델로 분석한다. 기존 Gemini 사진 판독, BM25 RAG, 객관식 확인, K-ROAD 비공개 관리자 접수는 유지한다. 음성·OCR·화면 디자인·DB 스키마는 변경하지 않는다.

**현재 실사용 성능 기준은 미통과다.** 새 도로 후보는 기존 시험군에서 재현율이 16.8%→5.0%로 낮아졌고, 별도 일본·체코 시험에서는 2.7%였다. 기본 묶음은 원래 도로 기준 모델을 보존하고, 새 다섯 유형의 점수는 `shadow` 비교로만 실행한다. 새 후보가 수용 기준을 통과하지 못하면 기본 모델로 교체할 수 없다. 실제 서비스의 판단은 기존 Gemini·RAG가 담당한다.

## 유형별 범위

| 서비스 범주 | 유형 | 이번 공개 자료 학습 | 정답의 실제 의미 |
| --- | --- | --- | --- |
| 생활불편 | 흩어진 쓰레기 | 학습 | TACO·pLitterStreet 제작자가 표시한 야외 쓰레기 단서. 무단 투기 여부까지 확정하지 않음 |
| 생활불편 | 쓰레기 더미 | 학습 | pLitterStreet 제작자가 표시한 폐기물 묶음. 불법 투기 여부를 확정하지 않음 |
| 생활불편 | 가로등 고장·생활 시설물 파손 | 학습기 지원, 정답 자료 미확보 | 일반 가로등 물체 사진을 고장이나 불법 행위의 정답으로 바꾸지 않음 |
| 도로 | 포트홀 | 학습 | 제작자 객체 박스의 포트홀 존재 단서 |
| 도로 | 노면 파손 | 학습 | 제작자 균열 정답 중심. 모든 보도 파손·재포장 문제를 학습한 것이 아님 |
| 도로 | 통행 장애물·차량 사고 | 학습기 지원, 정답 자료 미확보 | 다른 분야 사진을 임의로 이 유형의 정답으로 사용하지 않음 |
| 안전재난 | 침수 | 학습 | 제작자 침수 물 영역의 시각 단서. 깊이·수위·발생 원인·긴급도를 확정하지 않음 |
| 안전재난 | 결빙·낙석·안전시설 이상 | 학습기 지원, 정답 자료 미확보 | 눈·산·표지판이 보인다는 이유로 위험이나 고장을 학습시키지 않음 |

미학습 유형도 기존 Gemini·RAG로 처리한다. 모델의 `coverage`와 인증된 `/healthz`의 `trainedIssues`·`pendingIssues`가 실제 학습 여부를 구분한다. 학습 완료와 운영 성능 통과는 다른 상태다.

## 자료와 학습

도로 전문 모델에는 이탈리아·인도 개발 사진 2,612장을 사용하고, 일본·체코 599장은 모델 선택에서 분리한다. 객체 크기를 학습 사진에서 확인해 작은 앵커·객체가 남는 학습 자르기·전체 사진과 네 구역의 추론을 사용한다. 촬영 묶음, 동일·유사 사진, 파일 해시와 정답표 해시를 검사한다.

세 범주 공통 분류 자료는 **원본 전체 사진 2,992개와 배경 자르기 644개, 총 3,636개 항목**이다. 자르기를 새로운 원본 사진이나 독립 사건으로 세지 않는다. 정답 자료를 제공한 제작자의 수작업 표기를 사용하며, 모든 사진을 K-ROAD 팀이 개별 재검수했다는 뜻은 아니다.

- [TACO v0.2](https://zenodo.org/records/3354286): Proença·Simões, 저자 데이터 기탁 CC BY 4.0. 소프트웨어 MIT와 사진의 이용 조건을 혼동하지 않는다. 원본 다각형으로 쓰레기 영역을 읽고, batch 1~4/5/6~7을 학습/개발 검증/시험으로 미리 나눈다.
- [Image Dataset for Roadway Flooding](https://data.mendeley.com/datasets/t395bwcvbw/1): Sazara·Cetin·Iftekharuddin, CC BY 4.0. 원저자를 명시한 [공개 미러](https://www.kaggle.com/datasets/saurabhshahane/roadway-flooding-image-dataset)를 이용하고 ZIP SHA-256을 고정한다. 가까운 사진은 같은 시각 묶음에 둔다.
- [이탈리아 도로 객체 자료](https://zenodo.org/records/18528034), [RDD2022](https://doi.org/10.6084/m9.figshare.21431547.v1): 저자 CC BY 4.0. 포트홀과 균열 표기를 각각 사용한다. 일부 미분류 제작자 코드를 새로운 의미로 추측하지 않는다.
- [pLitterStreet](https://zenodo.org/records/8288500): 저자 CC BY 4.0. 전체 거리 사진 554장을 추가해 쓰레기·더미 표기와 비교한다. 정답이 없는 프레임을 정상이라고 바꾸지 않는다. 비디오 묶음을 나누지 않으며, 이미 확인한 TACO 시험군은 개발 검증으로 옮기고 새 쓰레기 시험은 미사용 촬영 묶음만 남긴다. 침수·도로의 공통 분류 시험은 재사용한 예비 자료로 따로 표시한다.

각 사진의 `targets`에 있는 유형만 학습한다. 쓰레기 정답만 있는 사진은 침수의 비교군으로 자동 사용하지 않는다. 포트홀과 균열이 같이 표기된 사진은 두 단서를 모두 학습할 수 있다. 배경 자르기의 의미는 해당 영역에 제작자 표적 정답이 없다는 것이며, 다른 민원이나 위험도 없다는 의미가 아니다.

자료 제작자·공개 버전·라이선스·가공 내역은 [출처 표기](PHOTO_ML_SOURCE_CREDITS.md)에 보존한다.

공유 MobileNetV3 Large의 평균·최댓값 시각 특징 위에 유형별 선형/RBF 분류기를 학습한다. 유형별 개발 검증에서 정밀도 85% 이상·오탐률 10% 이하를 만족하는 범위의 재현율을 우선 선택한다. 원본 사진과 정사각형 비교 자르기 사이의 여백 모양을 힌트로 삼는 문제를 검사했고, 공통 분류기는 여백 없이 같은 크기로 변환한다. 입력 변형과 배경 자르기의 문맥 차이는 여전히 남을 수 있다.

## 실행

학습된 전달 ZIP의 모델 폴더를 저장소의 `.local/photo-ml/models/kroad-civic-v1/`에 둔다. Python 3.10~3.12, Node 24와 해당 K-ROAD 프로젝트의 `.env`가 필요하다.

```powershell
node scripts/photo-ml.mjs setup
node scripts/init-photo-ml.mjs --model-dir .local/photo-ml/models/kroad-civic-v1
node --run ml:dev
```

선택 명령은 `.env.photo-ml`의 모델 경로만 추가·변경한다. 기존 Gemini 키·모델명, ML 인증값·URL·모드는 유지한다. 최초 ML 설정은 `shadow`다. 모델 서버는 8791에서 시작하며 웹·API 포트는 기존 `.env`의 `MANITO_WEB_PORT`, `MANITO_API_PORT`를 사용한다. 서로 다른 포트를 사용하며 다른 서버를 자동으로 종료하지 않는다.

`ml:bootstrap`은 전달된 새 묶음이 있으면 의존성과 설정만 준비한다. 새 묶음이 없으면 이전 도로 전용 기준 실험을 재현한다는 안내를 출력한다. 세 범주 모델을 새로 학습하는 명령은 아래와 같다. 기존 자료·모델 출력 폴더는 덮어쓰지 않는다.

```powershell
node --run ml -- recall-prepare .local/photo-ml/recall-data
node --run ml -- civic-prepare .local/photo-ml/civic-data --recall-manifest .local/photo-ml/recall-data/manifest.jsonl
node --run ml -- civic-expand-litter .local/photo-ml/civic-data/manifest.jsonl .local/photo-ml/civic-expanded
node --run ml -- civic-train .local/photo-ml/civic-expanded/manifest.jsonl .local/photo-ml/models/civic-new --cache-dir .local/photo-ml/civic-features
node --run ml -- ssd-train .local/photo-ml/recall-data/manifest.jsonl .local/photo-ml/models/road-new --epochs 6 --batch-size 4
node --run ml -- recall-evaluate .local/photo-ml/recall-data/manifest.jsonl .local/photo-ml/models/road-new
```

새 도로 모델이 봉인한 외부 기준을 통과한 경우에만 `bundle-create road-new civic-new kroad-civic-new`로 교체 묶음을 만들 수 있다. 이번에는 미통과여서 기존 `public-road-v2`와 새 `civic-v3`를 묶었다. 같은 구성을 재생성하려면 두 기존 모델 폴더를 보존하고 다음을 실행한다.

```powershell
node --run ml -- bundle-create .local/photo-ml/models/public-road-v2 .local/photo-ml/models/civic-v3 .local/photo-ml/models/kroad-civic-new --rejected-road-candidate .local/photo-ml/models/ssd-road-v3
```

이 결과는 새 학습이다. 이번 실험과 정확한 초기화를 맞추려면 검증 기록의 seed·의존성·정답표·초기 체크포인트 SHA-256도 같아야 한다. 전달 모델을 실행하는 데 원본 사진의 재다운로드나 재학습은 필요 없다. 추론용 CNN 가중치도 숫자 NPZ로 묶었으므로 모델 로딩 시 외부 모델 코드를 내려받지 않는다.

이번 결과와 실제 실행·검사 범위는 [2026-11-30 검증 기록](PHOTO_ML_VALIDATION_20261130.md)을 참고한다. 포트홀 시험은 실패했으므로 기존 모델보다 좋아졌다고 발표하지 않는다.

## 환경변수와 API

| 이름 | 역할 |
| --- | --- |
| `GEMINI_API_KEY`, `UWAT_MODEL` | 기존 서버의 Gemini 설정. ML 설치로 바꾸지 않음 |
| `KROAD_PHOTO_ML_MODEL_DIR` | 서버가 읽을 모델 폴더 |
| `KROAD_PHOTO_ML_MODE` | `off`, `shadow`, `assist`. 실제 적용 자격과 함께 검사 |
| `KROAD_PHOTO_ML_URL` | 서버 간 예측 주소, 로컬은 루프백 HTTP·원격은 HTTPS |
| `KROAD_PHOTO_ML_TOKEN` | ML 서버 전용 인증값 |
| `KROAD_PHOTO_ML_TIMEOUT_MS` | 제한된 예측 대기 시간, 기본 1500ms |

사진 입력은 기존 인증 `POST /v1/classify` 계약을 유지한다. 보존한 도로 기준 모델의 후보와, 다섯 유형의 독립 점수·임계값·판정을 담은 `evidence`를 반환한다. 독립 점수끼리 합이 1인 확률로 해석하지 않는다. `candidates`는 호환용 순위이며 안전 확률이 아니다. 확인되지 않은 유형으로 `ready=true`, 동의, 접수 완료를 강제하지 않는다.

다른 범주의 공통 분류 결과는 예비 비교 모드다. 배경 자르기는 실제 전체 사진의 정상 비교군을 대신하지 못하고, TACO batch·침수의 시각 묶음도 실제 사건 독립성을 보장하지 않는다. 형식·인증·시간 제한·모델 오류 때 기존 Gemini·RAG가 계속 처리한다. 운영 Worker에서 ML을 쓰려면 별도 Python 추론 서버에 HTTPS와 인증을 구성해야 하며, 코드 병합만으로 Python 모델이 운영에 실행되지는 않는다.

## 자체 사진의 다른 유형 추가

`prepare` 명령으로 미검수 정답표를 만들고, 직접 확인한 유형만 `targets`에 기록한다. 확인하지 못한 유형은 필드 자체를 생략한다. 한 장에 여러 유형을 표기할 수 있다. 같은 사건·장소·연속 사진은 한 split에만 둔다.

```json
{"id":"field-001","file":"photo.jpg","issueType":"facility_damage","targets":{"facility_damage":true,"streetlight_fault":false},"incidentId":"site-001","split":"train","humanVerified":false,"trainingAllowed":false,"source":"촬영 권한·별도 학습 동의·검수 근거"}
```

검수·학습 권한이 실제 확인되기 전에는 두 확인 필드를 true로 바꾸지 않는다. 현재 접수함 사진을 자동으로 학습 자료에 저장하지 않는다. 각 유형에 정답·비교 사진이 학습/개발 검증/시험 모두 있어야 `civic-train`이 진행된다. 이 공개 실험용 명령은 자료를 넣었다는 이유만으로 운영 적용 자격을 부여하지 않는다.
