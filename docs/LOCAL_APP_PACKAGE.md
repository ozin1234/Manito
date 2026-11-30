# K-ROAD Windows 실행 패키지

모델 포함 ZIP을 새 폴더에 전부 풀고 **KROAD-START.cmd**를 실행한다. 서버 준비가 끝나면 기본 브라우저에서 K-ROAD가 열린다. Windows에서 웹앱을 여는 실행 묶음이며 Android APK나 iOS 설치 파일이 아니다.

Node.js 24 이상과 Python 3.10~3.12가 필요하다. 첫 실행은 고정 버전 웹/CPU 모델 의존성을 설치하므로 인터넷과 설치 공간이 필요하다. 이미 설치한 환경과 모델은 재사용하며 사진을 다시 받아 학습하지 않는다. 같은 설정으로 이미 켜진 서버가 있으면 그 화면을 연다. 다른 서비스의 포트를 빼앗거나 프로세스를 종료하지 않는다.

새로 푼 복사본의 ML 프로필을 처음 만들 때 8791이 사용 중이면 8810까지 빈 ML 포트를 찾는다. 기존 프로필은 자동으로 바꾸지 않는다. 웹·API 포트가 사용 중이면 해당 복사본의 `.env`에서 서로 다른 빈 포트로 바꾼다.

Gemini 키·관리자 비밀번호·접수 데이터·`.env`는 ZIP에 포함하지 않는다. 새 PC에서는 첫 실행으로 만들어지는 `.env`에 본인의 `GEMINI_API_KEY`, `UWAT_MODEL`을 설정한다. 키가 없으면 화면은 열 수 있어도 사진 분석·접수는 사용할 수 없다. 설정을 바꾸면 기존 실행창에서 Ctrl+C로 종료한 뒤 다시 실행한다. 로컬 관리자 계정이 생성되면 `.local/kroad-admin-access.txt`에서 확인한다. 해당 파일을 Git이나 공개 공유에 넣지 않는다.

서버를 사용하는 동안 실행창을 열어 두고, 종료할 때 실행창에서 Ctrl+C를 누른다. ZIP을 이동할 때에는 새 위치에서 `.venv`와 웹 의존성을 다시 준비해야 할 수 있다. 가상환경·node_modules는 ZIP에 넣지 않는다.

직접 실행·설정 확인은 다음과 같다.

```powershell
node scripts/start-kroad.mjs
node scripts/start-kroad.mjs --check-only
```

학습한 모델은 `.local/photo-ml/models/kroad-civic-v1`에 들어 있다. GitHub 소스에는 대용량 가중치가 없으므로 소스 ZIP만 받아 실행하면 모델을 별도 설치해야 한다. 학습 유형·수치·검증 한계는 [세 범주 ML](PHOTO_ML_CATEGORIES.md)과 [검증 기록](PHOTO_ML_VALIDATION_20261130.md)을 확인한다. 새 모델은 성능 기준 미통과로 shadow 비교 상태다.

`127.0.0.1` 주소는 실행한 PC에서만 열린다. 이 패키지를 main에 병합하는 것과 운영 서버에 Python 모델을 배포하는 것은 별도다. 운영에서는 인증·HTTPS Python 서버와 별도 설정이 필요하다. 이 PC 주소를 휴대폰으로 보내도 연결되지 않으며 휴대폰용 HTTPS 배포가 필요하다.

GitHub CI도 지원 범위의 Python 3.11로 고정한다. runner 기본 Python 3.14에서 고정한 SciPy를 소스 빌드하려다 OpenBLAS가 없어 실패한 것을 확인해 수정했다. 이후 CI에서는 사전 빌드 wheel로 설치하며 실제 ML 검사를 생략하지 않는다.
