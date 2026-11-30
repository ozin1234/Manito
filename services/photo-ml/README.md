# K-ROAD 사진 머신러닝

현재 세 범주 확장, 포트홀 재현율 보완, 전달 모델 실행은 [세 범주 사진 ML 안내](../../docs/PHOTO_ML_CATEGORIES.md)를 따른다. 아래 내용은 초기 도로 전용 기준 실험의 재현 기록이다. 초기 결과를 현재 모델의 성능으로 사용하지 않는다.

사진에서 시각 특징을 추출하는 사전학습 MobileNetV3 Small과, 사람이 확인한 유형으로 별도 학습하는 분류기를 제공한다. Gemini 자체의 가중치를 튜닝하는 기능은 아니다. 기존 Gemini 사진 판독·BM25 RAG·객관식 확인·비공개 관리자 접수는 계속 사용한다.

## 바로 실행

Python 3.10~3.12와 Node 24가 필요하다. 저장소 루트에서 실행한다. Python 환경은 이 체크아웃의 `.venv`에만 설치한다. GPU 없이 CPU로 실행하며, 공식 PyTorch 가중치 약 10MB와 공개 사진 압축 파일 약 236MB를 처음 한 번 내려받는다. 실제 모델과 사진·캐시는 `.local/photo-ml/`에 보관한다.

```powershell
node --run ml:bootstrap
node --run ml:serve
```

첫 명령은 CPU 의존성 설치 → 고정 버전 공개 자료 준비 → 검수·권한·중복·촬영 구간 분리 검사 → 학습 → 검증 기준 선택 → 평가 → 로컬 전용 인증 설정까지 수행한다. 이미 있는 정답표·모델·환경설정은 덮어쓰지 않는다. 실패하거나 다시 학습할 때는 새 모델 디렉터리를 사용한다.

두 번째 명령은 `http://127.0.0.1:8791`에서 인증된 예측 API를 시작한다. 인증값은 Git에서 제외된 `.env.photo-ml`에 자동 생성된다. 기존 `.env`를 변경하지 않는다. 서버에는 사진 데이터만 보내며 위치·접수증·Gemini 키를 보내지 않는다. 사진을 서버 디스크에 자동 저장하거나 재학습하지 않는다.

이미 학습된 모델을 전달받았다면 공개 사진을 다시 내려받지 않고 `node --run ml -- setup`, `node --run ml:init`, `node --run ml:serve` 순서로 실행할 수 있다. 모델 파일은 `.local/photo-ml/models/public-road-v2/`에 둔다.

K-ROAD 화면·API와 함께 시작하려면 기존 프로젝트 설정과 Gemini 키가 있는 `.env`를 준비한 뒤 다음 명령을 사용한다. `ml:serve`를 이미 켰다면 본인이 시작한 프로세스를 종료하고 실행한다. 다른 프로세스를 자동으로 종료하지 않는다.

```powershell
node scripts/setup.mjs --admin
# .env에 GEMINI_API_KEY를 서버 전용으로 설정한다.
node --run ml:dev
```

`ml:dev`는 모델 서버의 준비 상태를 확인한 뒤 기존 웹·API를 실행한다. `.env.photo-ml`의 `shadow` 설정을 상속한다. 일반 `node --run dev`는 ML 설정을 별도로 상속하지 않으면 기존 동작을 유지한다. 웹·API·모델 포트는 서로 달라야 한다.

## 실제로 학습하는 범위

초기 공개 모델은 저자가 직접 표시한 브라질 도로 사진의 포트홀 마스크와 균열 마스크를 이용한다. 포트홀이 있는 사진은 `pothole`, 포트홀 없이 균열이 있는 사진은 `road_damage`로 학습한다. 둘 다 있으면 포트홀을 주된 유형으로 삼는 공개 자료용 규칙이다. 마스크가 비어 있다고 전체 장면이 정상이라고 판단하지 않으며 그런 사진은 학습에서 제외한다.

이 초기 모델은 **두 유형을 구별하는 실험 모델**이다. 쓰레기·가로등·침수·결빙·정상 사진을 분류하도록 학습하지 않았다. 도로 파손 사진만 학습한 모델에 다른 사진을 넣어도 둘 중 하나의 점수가 나오므로, 이 점수를 전체 서비스의 유형 판정이나 안전 확률로 쓰면 안 된다. 실제 사진이 두 유형에 속하는지도 기존 Gemini가 판단한다.

학습 코드는 현재 API의 구체 유형 12개, 기타 3개, `none`, `unknown` 정답표를 지원한다. 전체 유형 학습에는 해당 유형의 실제 사진과 독립 검수가 필요하다. `unknown`·기타 유형은 점수가 높아도 판단을 보류한다. 한 장에서 주된 유형 하나를 분류하며, 객체 좌표·파손 깊이·사고 위험률·법 위반 여부를 예측하지 않는다.

## 직접 모은 사진으로 재학습

```powershell
node --run ml -- prepare data/private/field-photos .local/photo-ml/field.draft.jsonl
# 사진을 확인하고 아래 필드를 직접 검수한 다음 새 manifest.jsonl로 저장한다.
node --run ml -- validate .local/photo-ml/field.jsonl --image-root data/private/field-photos
node --run ml -- train .local/photo-ml/field.jsonl .local/photo-ml/models/field-v1 --image-root data/private/field-photos --dataset-kind field --cache-dir .local/photo-ml/field-features
node --run ml -- evaluate .local/photo-ml/models/field-v1
node --run ml -- predict .local/photo-ml/models/field-v1 data/private/field-photos/photo.jpg
```

정답표는 한 줄에 사진 한 장인 JSONL이다. 예시의 값은 직접 확인한 경우에만 `true`로 바꾼다. 서비스의 사진 분석 동의가 곧 모델 학습 동의는 아니다. 공개/사용 권한, 얼굴·번호판 처리, 내부 정책을 확인한 자료만 별도로 준비한다. 기존 접수함 사진을 자동으로 학습 자료로 복사하지 않는다.

```json
{"id":"field-001","file":"photo.jpg","issueType":"pothole","incidentId":"site-001","split":"train","humanVerified":false,"trainingAllowed":false,"source":"촬영·라이선스·학습 사용 근거"}
```

- `file`: 지정한 이미지 루트 안의 상대 경로. JPG·PNG·WebP, 3MiB 이하, 각 변 32픽셀 이상, 2천만 픽셀 이하.
- `issueType`: `kroad_photo_ml/taxonomy.py`의 유형. Gemini 예측을 검수 없이 정답으로 사용하지 않는다.
- `incidentId`: 같은 사건·장소·연속 촬영 묶음. 같은 묶음은 한 split에만 둔다. 장소가 다른 사진이어도 사실상 같은 연속 주행 구간이면 함께 묶는다.
- `split`: `train`, `validation`, `test`. 모든 학습 유형이 각 split에 있어야 하며 학습에는 유형별 서로 다른 사건 2개 이상이 필요하다. 이 최소치는 실행 조건이며 충분한 성능을 뜻하지 않는다.
- `humanVerified`, `trainingAllowed`: 검수와 학습 사용 권한이 모두 확인돼야 한다. 준비 명령은 자동으로 `false`를 쓴다.

바이트가 같은 사진은 전체에서 중복을 거절한다. 다른 split 간 dHash 해밍 거리 3 이하인 비슷한 사진도 거절한다. 이 검사는 모든 유사 사진을 잡지 못하므로 사건·장소 검수도 필요하다. 공개 데이터 준비에서는 학습 → 검증 → 시험 순으로 유지하고 다른 split에 걸친 유사 사진을 제외한다.

## 학습·평가 방식

1. MobileNetV3 Small의 `IMAGENET1K_V1` 가중치를 고정해 576개 시각 특징을 추출한다. EXIF 방향을 반영하고 이미지를 잘라내지 않는 224픽셀 여백 처리를 동일하게 적용한다. 이 CNN의 가중치는 이번 학습에서 변경하지 않는다.
2. 학습 사진에서만 특징의 평균·표준편차를 계산한다. 선형 분류기(C 0.01/0.1/1)와 이진 분류일 때 RBF SVM(C 0.1/1/10)을 **검증 macro-F1**로 비교한다. 시험 사진으로 모델이나 파라미터를 고르지 않는다.
3. 검증 사진에서 선택적 응답 기준을 고정한다. 최소 10건과 정밀도 목표 0.9를 만족하지 못하면 자동으로 전부 보류한다. 모델의 점수는 보정된 확률이나 실제 안전 확률이 아니다.
4. 고정한 모델을 시험 사진으로 평가한다. 정확도, macro-F1, 유형별 정밀도·재현율, 혼동행렬, 선택적 응답 비율·정밀도, 학습 최빈 유형만 예측하는 기준 모델을 기록한다. `none` 시험 사진이 없으면 정상 사진 오탐률은 측정하지 않은 값(null)이다.
5. 모델은 `model.json`, 숫자만 저장한 `head.npz`, `evaluation.json`으로 저장한다. pickle/joblib 모델 로딩을 사용하지 않는다. 모델 ID와 파일 해시, 배열 크기·유한값을 확인한 뒤 로딩한다. 사진·원본 경로·접수증·키는 모델 보고서에 쓰지 않는다.

공개 모델의 평가는 원자료의 다른 촬영 구간에 대한 개발 평가다. 한국 현장이나 일반 사용자의 정확도를 추정하는 값으로 발표하지 않는다. 모델을 수정하며 같은 시험군을 반복 관찰했다면 신규 독립 현장 시험군을 추가해야 한다.

## API 연결과 장애 처리

서버 전용 설정은 다음과 같다. `.env.example`에는 이름과 빈 값만 둔다.

| 이름 | 역할 |
| --- | --- |
| `KROAD_PHOTO_ML_MODE` | 기본 `off`. `shadow`는 예측을 기록하되 Gemini 프롬프트에 넣지 않는다. `assist`는 자격 있는 모델의 보류하지 않은 결과만 보조 정보로 전달한다. |
| `KROAD_PHOTO_ML_URL` | ML 서버의 루트 주소. 로컬은 `http://127.0.0.1:8791`, 원격은 HTTPS. 사용자 입력으로 지정하지 않는다. |
| `KROAD_PHOTO_ML_TOKEN` | ML API 전용 32자 이상 인증값. Gemini 키와 별개이며 브라우저에 보내지 않는다. |
| `KROAD_PHOTO_ML_TIMEOUT_MS` | 기본 1500ms, 허용 100~5000ms. 실패 시 ML 요청을 재시도하지 않고 기존 Gemini로 진행한다. |
| `KROAD_ML_PYTHON` | 선택 사항. 다른 가상환경 Python 실행 파일의 절대 경로. |
| `KROAD_ML_SYSTEM_PYTHON` | 선택 사항. 가상환경을 처음 만들 때 사용할 Python 실행 파일. |

`GET /healthz`, `POST /v1/classify`는 모두 Bearer 인증이 필요하다. POST 입력은 `{"photoDataUrl":"data:image/jpeg;base64,..."}`다. 반환은 `protocol`, `modelId`, `datasetKind`, `assistEligible`, `abstained`, 유형별 `candidates`다. 점수를 내림차순으로 반환한다. 요청 크기·실제 이미지 형식·픽셀 수를 검사하고 동시에 한 번만 추론한다. 대기열을 무한히 쌓지 않는다. 인증 오류는 401, 입력 오류는 400/413/415, 추론 불가·처리 중은 503이다.

Node API는 응답 크기·모델 ID·유형·점수 범위·합·중복을 검증하며 리디렉션을 따라 인증값을 보내지 않는다. 오류·타임아웃·모델 미설정 때 기존 Gemini·RAG로 계속 진행한다. AI 키가 없거나 Gemini가 실패하면 ML만으로 제보를 만들어 대신 저장하지 않는다. 결과는 비공개 대화 저장의 `photoClassifier`에서 확인할 수 있으며 키와 사진 원문은 이 메타데이터에 포함하지 않는다.

`assist` 자격의 기본 실험 기준은 실제 현장 자료(`field`), 정상 사진을 포함한 유형별 시험 5장 이상·전체 30장 이상, macro-F1 0.7 이상·최빈 기준 초과, 선택 응답 10건 이상·정밀도 0.9 이상·응답 비율 0.2 이상, 정상 오탐률 0.1 이하다. 이는 초기 연구용 선택 기준이며 기관이 승인한 운영 기준이나 통계적 성능 보장이 아니다. 실제 도입 전에 충분한 현장 검증과 검토가 필요하다. 공개·합성 자료는 점수가 좋아도 항상 `assistEligible=false`다.

Cloudflare Worker 안에서 PyTorch를 실행하지 않는다. 향후 배포 시 별도의 인증·HTTPS가 있는 Python ML 서버를 준비하고 위 환경변수를 등록해야 한다. 이 브랜치의 추가만으로 운영 사이트에 모델이 배포되지는 않는다. 학습 자료·모델은 소스 Git에서 제외하고 별도 보관한다.

## 검증과 자료 출처

```powershell
node --run test:ml
node --run test
node --run check
node --run build:cloud
```

Python 단위 검사는 합성 이미지·가짜 특징을 이용해 데이터 분리, 직렬화 수학, 학습·예측·인증 API를 검증한다. 실제 이미지 특징 추출과 공개 사진 점수는 별도 실행 보고서에서 확인한다. GitHub CI는 외부 사진·CNN 다운로드 없이 Python 단위 검사를 실행한다.

- 원본: [Passos 외, Cracks and Potholes in Road Images](https://github.com/biankatpas/Cracks-and-Potholes-in-Road-Images-Dataset), [자료 DOI](https://doi.org/10.17632/t576ydh9v8.4).
- 소스 버전: `1f200541d2e88596fb9dcd91f4262c1ac5f6202e`. 압축 파일 SHA-256은 코드에 고정하고 다른 파일은 거절한다. 사진·마스크·정답 매핑·분리 규칙·제외 목록을 로컬 `provenance.json`에 기록한다.
- 저자 GitHub 자료의 MIT 라이선스는 로컬 `SOURCE_LICENSE.txt`와 [공개 자료 사용 기록](../../docs/PHOTO_ML_DATA_SOURCE.md)에 보존한다.
- [Torchvision 모델·전처리 안내](https://docs.pytorch.org/vision/main/models.html), [scikit-learn의 데이터 누출 방지](https://scikit-learn.org/stable/common_pitfalls.html#data-leakage).
