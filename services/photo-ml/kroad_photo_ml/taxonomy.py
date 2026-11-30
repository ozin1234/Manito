ISSUES = {
    "trash_scattered": ("living", "흩어진 쓰레기"),
    "trash_pile": ("living", "봉투·폐기물 더미"),
    "streetlight_fault": ("living", "가로등 파손"),
    "facility_damage": ("living", "생활 시설물 파손"),
    "pothole": ("road", "포트홀"),
    "road_damage": ("road", "노면·보도 파손"),
    "road_obstruction": ("road", "통행 장애물"),
    "vehicle_incident": ("road", "차량 사고·파손 정황"),
    "flooding": ("safety", "침수"),
    "ice_risk": ("safety", "결빙 의심"),
    "rockfall": ("safety", "낙석·토사"),
    "safety_facility": ("safety", "교통 안전 시설 이상"),
    "other_living": ("living", "기타 생활불편"),
    "other_road": ("road", "기타 도로 문제"),
    "other_safety": ("safety", "기타 안전 문제"),
    "none": (None, "문제 없음"),
    "unknown": (None, "판별 불가"),
}
PROTOCOL = "kroad-photo-classifier/v1"
EXTRACTOR = "mobilenet_v3_small.imagenet1k_v1.letterbox224.v1"
ABSTAIN_LABELS = {"unknown", "other_living", "other_road", "other_safety"}
