package kr.kroad;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/api")
class ReportController {
    private final ReportService service;
    private final String adminKey;

    ReportController(ReportService service, @Value("${kroad.admin-key}") String adminKey) {
        this.service = service;
        this.adminKey = adminKey;
    }

    @PostMapping(value="/reports", consumes=MediaType.MULTIPART_FORM_DATA_VALUE)
    @ResponseStatus(HttpStatus.CREATED)
    ReportService.Receipt submit(@RequestParam String title, @RequestParam String category,
            @RequestParam boolean consent, @RequestParam MultipartFile photo,
            @RequestParam(required=false) Double lat, @RequestParam(required=false) Double lon) throws IOException {
        return service.submit(title, category, consent, photo.getBytes(), lat, lon);
    }

    record Lookup(UUID receipt) {}

    @PostMapping("/tracking")
    ReportService.Tracking track(@RequestBody Lookup request) {
        if (request.receipt() == null) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "접수증이 필요합니다.");
        return service.track(request.receipt());
    }

    @GetMapping("/admin/reports")
    List<Map<String, Object>> incoming(@RequestHeader(value="X-Admin-Key", defaultValue="") String key) {
        authorize(key);
        return service.incoming();
    }

    @GetMapping("/admin/departments")
    List<Map<String, Object>> departments(@RequestHeader(value="X-Admin-Key", defaultValue="") String key) {
        authorize(key);
        return service.departments();
    }

    @GetMapping(value="/admin/reports/{id}/photo", produces=MediaType.IMAGE_PNG_VALUE)
    byte[] photo(@RequestHeader(value="X-Admin-Key", defaultValue="") String key, @PathVariable UUID id) {
        authorize(key);
        return service.photo(id);
    }

    @PatchMapping("/admin/reports/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void update(@RequestHeader(value="X-Admin-Key", defaultValue="") String key,
            @PathVariable UUID id, @RequestBody ReportService.Progress request) {
        authorize(key);
        service.advance(id, request);
    }

    private void authorize(String key) {
        if (adminKey.isBlank() || !MessageDigest.isEqual(adminKey.getBytes(StandardCharsets.UTF_8),
                key.getBytes(StandardCharsets.UTF_8))) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "관리자 키를 확인해 주세요.");
        }
    }
}
