# 사진 ML 초기 자료 사용 기록

사용 자료는 저자가 직접 공개한 **Cracks and Potholes in Road Images Dataset**이다. 저자는 Bianka T. Passos, Mateus J. Cassaniga, Anita M. R. Fernandes, Katya B. Medeiros, Eros Comunello이며, 브라질 도로 조사 차량 사진에 포트홀·균열·차로 마스크를 수작업으로 표시했다.

- 원본 저장소: https://github.com/biankatpas/Cracks-and-Potholes-in-Road-Images-Dataset
- DOI: https://doi.org/10.17632/t576ydh9v8.4
- 고정 커밋: `1f200541d2e88596fb9dcd91f4262c1ac5f6202e`
- ZIP SHA-256: `5f930ceaef5e88fe856371419e1ea0a264eae250ada4ae0a841a099800c8d4ad`
- 확인한 라이선스: 저자 GitHub 저장소의 `LICENSE`, MIT, 2026-11-26 확인.

학습 자료는 소스 저장소에 복사하지 않는다. 준비 명령이 고정 버전 자료를 로컬 전용 디렉터리에 내려받고 라이선스를 함께 저장한다. GitHub에 있던 기존 Gemini 평가 사진과 K-ROAD 접수함 사진은 학습에 사용하지 않는다. 저자 마스크를 이용한 정답이며 모든 사진을 K-ROAD 팀원이 다시 검수했다는 뜻은 아니다.

포트홀 마스크가 하나라도 있으면 `pothole`, 포트홀 없이 균열 마스크가 있으면 `road_damage`다. 두 유형이 동시에 보이는 경우의 우선순위는 데이터 준비 규칙이며 행정 분류·실제 위험도는 아니다. 마스크가 비어 있는 사진은 정상 장면으로 단정하지 않고 제외한다. 전체 유형·한국 현장·정상 사진 성능은 이 자료로 검증하지 못한다.

동일 촬영 구간을 한 묶음으로 분리한다. 개발 시험군도 브라질 자료 내부이므로 운영 정확도에 일반화하지 않는다. 새로운 모델을 고르며 시험군을 반복 참조했다면 새 현장 자료로 독립 평가가 필요하다.

## 원본 MIT 고지

```text
MIT License

Copyright (c) 2020 Bianka Passos

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
