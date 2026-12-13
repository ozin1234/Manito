package kr.kroad;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import javax.imageio.ImageIO;
import javax.imageio.ImageReader;
import javax.imageio.stream.ImageInputStream;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
class ReportService {
    record Receipt(UUID receipt) {}
    record Tracking(Map<String, Object> report, List<Map<String, Object>> history) {}
    record Progress(Integer revision, String status, Long departmentId, String citizenMessage) {}

    private static final Map<String, String> NEXT = Map.of(
            "RECEIVED", "ASSIGNED", "ASSIGNED", "IN_PROGRESS", "IN_PROGRESS", "RESOLVED");
    private final ReportRepository repository;

    ReportService(ReportRepository repository) {
        this.repository = repository;
    }

    @Transactional
    public Receipt submit(String title, String category, boolean consent, byte[] photo, Double lat, Double lon) {
        if (!consent || title == null || title.isBlank() || title.strip().length() > 120 ||
                category == null || !Set.of("ROAD", "LIFE", "SAFETY").contains(category)) {
            throw bad("동의·제목·분야를 확인해 주세요.");
        }
        if ((lat == null) != (lon == null) || (lat != null &&
                (!Double.isFinite(lat) || !Double.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180))) {
            throw bad("유효한 위도와 경도를 함께 입력해 주세요.");
        }
        UUID receipt = UUID.randomUUID();
        repository.create(UUID.randomUUID(), receipt, category, title.strip(), normalizePhoto(photo), lat, lon);
        return new Receipt(receipt);
    }

    private byte[] normalizePhoto(byte[] photo) {
        try (ImageInputStream input = ImageIO.createImageInputStream(new ByteArrayInputStream(photo))) {
            if (input == null) throw bad("JPEG 또는 PNG 사진을 첨부해 주세요.");
            var readers = ImageIO.getImageReaders(input);
            if (!readers.hasNext()) throw bad("JPEG 또는 PNG 사진을 첨부해 주세요.");
            ImageReader reader = readers.next();
            try {
                reader.setInput(input, true, true);
                String format = reader.getFormatName();
                if (!(format.equalsIgnoreCase("JPEG") || format.equalsIgnoreCase("PNG")) ||
                        (long) reader.getWidth(0) * reader.getHeight(0) > 12_000_000) {
                    throw bad("1,200만 픽셀 이하 JPEG 또는 PNG 사진을 첨부해 주세요.");
                }
                // Re-encode only decoded pixels so EXIF and other source metadata are not stored.
                var output = new ByteArrayOutputStream();
                ImageIO.write(reader.read(0), "png", output);
                return output.toByteArray();
            } finally {
                reader.dispose();
            }
        } catch (IOException e) {
            throw bad("사진을 읽을 수 없습니다.");
        }
    }

    @Transactional(readOnly = true, isolation = org.springframework.transaction.annotation.Isolation.REPEATABLE_READ)
    public Tracking track(UUID receipt) {
        var report = first(repository.citizenReport(receipt));
        var timeline = repository.timeline((UUID) report.remove("ID"));
        return new Tracking(report, timeline);
    }

    @Transactional
    public void advance(UUID id, Progress request) {
        if (request.revision() == null || request.status() == null) throw bad("처리 상태와 버전이 필요합니다.");
        var current = first(repository.find(id));
        int revision = (Integer) current.get("REVISION");
        if (revision != request.revision()) throw conflict();
        if (!request.status().equals(NEXT.get(current.get("STATUS")))) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "허용되지 않은 상태 변경입니다.");
        }
        Long department = request.status().equals("ASSIGNED") ? request.departmentId() : (Long) current.get("DEPARTMENT_ID");
        if (department == null || !repository.hasDepartment(department)) throw bad("등록된 담당 부서를 선택해 주세요.");
        if (!request.status().equals("ASSIGNED") && request.departmentId() != null &&
                !request.departmentId().equals(department)) throw bad("배정 이후 담당 부서를 변경할 수 없습니다.");
        String message = request.citizenMessage() == null ? "" : request.citizenMessage().strip();
        if (message.length() > 500 || (request.status().equals("RESOLVED") && message.isEmpty())) {
            throw bad("처리 완료에는 500자 이하의 시민 안내가 필요합니다.");
        }
        if (!repository.update(id, revision, request.status(), department)) throw conflict();
        repository.addEvent(id, revision + 1, request.status(), message.isEmpty() ? null : message);
    }

    List<Map<String, Object>> incoming() { return repository.incoming(); }
    List<Map<String, Object>> departments() { return repository.departments(); }

    byte[] photo(UUID id) {
        byte[] photo = repository.photo(id);
        if (photo == null) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "사진을 찾을 수 없습니다.");
        return photo;
    }

    private static Map<String, Object> first(List<Map<String, Object>> rows) {
        if (rows.isEmpty()) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "제보를 찾을 수 없습니다.");
        return rows.get(0);
    }

    private static ResponseStatusException bad(String message) {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST, message);
    }

    private static ResponseStatusException conflict() {
        return new ResponseStatusException(HttpStatus.CONFLICT, "다른 변경이 반영됐습니다. 접수함을 새로고침해 주세요.");
    }
}
