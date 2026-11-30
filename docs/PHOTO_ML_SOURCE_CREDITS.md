# 사진 ML 공개 자료·가중치 출처

공개 민원 해당 여부와 데이터 제작자의 시각 정답은 다르다. 아래 자료의 정답을 재구성해 학습했으며 사진 자체를 K-ROAD가 촬영하거나 새로 검수한 것으로 표시하지 않는다. 원본 사진은 소스 Git과 전달 ZIP에 포함하지 않는다. 자료마다 원저자 표기와 라이선스를 유지한다.

| 사용 자료 | 원저자 표기 | 공개판·라이선스 | 이번 변형 |
| --- | --- | --- | --- |
| TACO v0.2 | Pedro F. Proença, Pedro Simões | [2019 공개판](https://zenodo.org/records/3354286), CC BY 4.0 | 폴리곤으로 쓰레기 유무·배경 영역 추출, 공개 batch 분리. 최신 GitHub 전체 이미지를 사용한 것이 아님 |
| pLitterStreet 1.0.0 | Sriram Reddy Mandhati, Lakmal Deshapriya, Chatura Lavanga Mendis, Kavinda Gunasekara, Frank Yrle, Angsana Chaksan | [제작자 공개판](https://zenodo.org/records/8288500), CC BY 4.0 | 거리 사진 554개, 명시한 litter/pile 정답, 촬영 묶음 분리. 빈 정답 프레임 제외 |
| Image Dataset for Roadway Flooding v1 | Cem Sazara, Mecit Cetin, Khan Iftekharuddin | [원본 DOI](https://doi.org/10.17632/t395bwcvbw.1), CC BY 4.0. [Saurabh Shahane의 원저자 표기 미러](https://www.kaggle.com/datasets/saurabhshahane/roadway-flooding-image-dataset) 이용 | 441개 원본·물 영역, 영역 밖 비교 자르기·유사 사진 묶음 |
| Road Damage Dataset (이탈리아) | Giordani·Arcioni 외, DOI에 제공된 제작자 표기 | [공개판](https://zenodo.org/records/18528034), CC BY 4.0 | 포트홀/균열/맨홀 박스, 일부 유형 재구성, 크기 변경·EXIF 제거 |
| RDD2022 | RDD2022 제작진; 원저자·버전은 DOI의 저자 목록을 따름 | [자료 DOI](https://doi.org/10.6084/m9.figshare.21431547.v1), [저자 저장소](https://github.com/sekilab/RoadDamageDetector), CC BY 4.0 | D40 포트홀, D00/D10/D20 균열, 국가별 개발·시험 분리. 일부 ZIP 항목만 Range로 읽음 |
| 초기 브라질 도로 기준 자료 | Passos 외, 원본 저장소의 제작자 표기 | [기존 라이선스·버전 기록](PHOTO_ML_DATA_SOURCE.md) | 이전 정답표·모델 보존, 관찰한 시험군은 회귀 진단 전용 |

CC BY 4.0의 조건과 문구는 [공식 라이선스](https://creativecommons.org/licenses/by/4.0/)에서 확인한다. 원저자의 서비스 후원·인증이나 K-ROAD 한국 현장 성능 검증을 뜻하지 않는다. 전체 ZIP의 무결성 검증과 부분 항목 검증을 구분한 기록은 검증 보고서에 있다.

시각 특징은 TorchVision의 ImageNet 사전학습 MobileNetV3 Small/Large를 사용한다. 도로 실험은 TorchVision의 COCO 사전학습 SSDLite에서 시작해 탐지 헤드와 일부 backbone을 학습했다. [TorchVision 코드·라이선스](https://github.com/pytorch/vision), [PyTorch 코드·라이선스](https://github.com/pytorch/pytorch)와 각 가중치의 원본 모델 카드를 참고한다. 학습한 분류 헤드는 K-ROAD 실험의 별도 결과다. Gemini를 재학습하거나 Gemini의 가중치를 다운로드한 것이 아니다.
